import { getQuotes, getChartQuote, crumbCooldownLeftMs, type LiveQuote } from "./yahoo";
import { isCooldownState } from "./http";
import { tradingViewQuotes, tradingViewBestByTicker } from "./tradingview";
import { googleFinanceQuote } from "./google-finance";
import { isSourceCooling, markSourceCooling } from "./fetch-circle";

const GF_WAVE_SIZE = 12;

const WAVE_GAP_MS = 400;
const GF_CONSECUTIVE_MISS_CUTOFF = 36;
const GF_NETWORK_MEMO_MS = 60 * 60 * 1000;
const GF_GLOBAL = globalThis as typeof globalThis & { __ccGfNetworkMemoUntil?: number };

export function resetGfNetworkMemoForTests(): void {
  GF_GLOBAL.__ccGfNetworkMemoUntil = 0;
}

function hasPrice(q: LiveQuote | undefined): q is LiveQuote {
  return q != null && q.price != null && Number.isFinite(q.price) && (q.price as number) > 0;
}

const YF_GLOBAL = globalThis as typeof globalThis & { __ccYahooTier1DownLoggedAt?: number };
function noteTier1Down(count: number): void {
  const last = YF_GLOBAL.__ccYahooTier1DownLoggedAt ?? 0;
  if (Date.now() - last < 5 * 60_000) return;
  YF_GLOBAL.__ccYahooTier1DownLoggedAt = Date.now();
  console.warn(
    `[quote-fallback] Yahoo tier-1 returned no quotes for ${count} requested symbol(s) — Yahoo is unreachable/rate-limited from this machine; TradingView + Google tiers are covering (this note repeats at most every 5 min)`,
  );
}

export async function getQuotesReliable(symbols: string[]): Promise<LiveQuote[]> {
  const want = [...new Set(symbols.filter(Boolean))];
  if (!want.length) return [];

  const crumbCoolingLeft = crumbCooldownLeftMs();
  let tier1: LiveQuote[] = [];
  if (crumbCoolingLeft > 0) {
    console.warn(
      `[quote-fallback] Yahoo tier skipped instantly — crumb cooling down (~${Math.ceil(crumbCoolingLeft / 60_000)} min left); the quote circle continues on TradingView + Google Finance`,
    );
  } else {
    try {
      tier1 = await getQuotes(want);
    } catch (e) {
      console.warn("[quote-fallback] Yahoo tier failed entirely:", (e as Error).message);
      if (isCooldownState(e) && !isSourceCooling("yahoo-crumb")) markSourceCooling("yahoo-crumb", 60_000, "quote tier cooldown state");
    }
  }
  const bySymbol = new Map<string, LiveQuote>();
  for (const q of tier1) bySymbol.set(q.symbol, q);
  const missing = want.filter((s) => !hasPrice(bySymbol.get(s)));
  if (!tier1.length && want.length) noteTier1Down(want.length);

  if (!missing.length) return [...bySymbol.values()];

  try {
    const tvTickers = missing.map((s) => s.replace(/\.(NS|BO)$/i, ""));
    const tv = await tradingViewQuotes(tvTickers);
    const best = tradingViewBestByTicker(tv);
    const stillMissing: string[] = [];
    for (const sym of missing) {
      const t = sym.replace(/\.(NS|BO)$/i, "");
      const q = best.get(t);
      if (hasPrice(q)) {

        bySymbol.set(sym, { ...q, symbol: sym, sourceTier: "tradingview" });
      } else {
        stillMissing.push(sym);
      }
    }
    if (tv.length) console.log(`[quote-fallback] TradingView tier filled ${missing.length - stillMissing.length}/${missing.length} Yahoo gaps`);
    missing.length = 0;
    missing.push(...stillMissing);
  } catch (e) {
    console.warn("[quote-fallback] TradingView tier failed:", (e as Error).message);
  }

  if (!missing.length) return [...bySymbol.values()];

  const CHART_WAVE_SIZE = 12;
  let chartFilled = 0;
  for (let start = 0; start < missing.length; start += CHART_WAVE_SIZE) {
    const wave = missing.slice(start, start + CHART_WAVE_SIZE);
    const results = await Promise.allSettled(wave.map((s) => getChartQuote(s)));
    results.forEach((r, i) => {
      if (r.status !== "fulfilled" || !r.value || !hasPrice(r.value)) return;
      const q = r.value;
      const sym = wave[i];
      bySymbol.set(sym, { ...q, symbol: sym, sourceTier: "yahoo" });
      chartFilled++;
    });

    if (start + CHART_WAVE_SIZE < missing.length) await new Promise((r) => setTimeout(r, WAVE_GAP_MS));
  }
  if (chartFilled) console.log(`[quote-fallback] Yahoo chart tier filled ${chartFilled} more (crumb-free leg)`);
  const stillAfterChart = missing.filter((s) => !hasPrice(bySymbol.get(s)));
  if (!stillAfterChart.length) return [...bySymbol.values()];
  missing.length = 0;
  missing.push(...stillAfterChart);

  let gfFilled = 0;
  let gfProbed = 0;
  let gfMissStreak = 0;
  let gfAborted = false;
  const gfMemoActive = Date.now() < (GF_GLOBAL.__ccGfNetworkMemoUntil ?? 0);
  if (gfMemoActive) {
    console.warn(
      `[quote-fallback] Google tier skipped for this pass (network memo: this network served no price marker; the memo expires within the hour and any live hit clears it)`,
    );
  } else {
    outer: for (let start = 0; start < missing.length; start += GF_WAVE_SIZE) {
      const wave = missing.slice(start, start + GF_WAVE_SIZE);
      const results = await Promise.allSettled(
        wave.map((s) => googleFinanceQuote(s.replace(/\.(NS|BO)$/i, ""), /\.BO$/i.test(s) ? "BSE" : "NSE")),
      );
      results.forEach((r, i) => {
        gfProbed++;

        if (r.status !== "fulfilled" || !r.value || r.value.price == null) {
          gfMissStreak++;
          return;
        }
        if (!Number.isFinite(r.value.price) || r.value.price <= 0) {
          gfMissStreak++;
          return;
        }
        gfMissStreak = 0;
        const sym = wave[i];
        bySymbol.set(sym, {
          symbol: sym,
          ticker: r.value.ticker,
          exchange: r.value.exchange,
          name: r.value.ticker,
          price: r.value.price,
          prevClose: r.value.prevClose,
          change: null,
          changePct: null,
          dayHigh: null,
          dayLow: null,
          volume: null,
          marketCapCr: null,
          trailingPE: null,
          dividendYieldPct: null,
          week52High: r.value.week52High,
          week52Low: r.value.week52Low,
          currency: "INR",
          marketState: null,
          lastUpdated: r.value.fetchedAt,
          sourceTier: "google-finance",
        });
        gfFilled++;
      });

      if (gfMissStreak >= GF_CONSECUTIVE_MISS_CUTOFF) {
        gfAborted = true;
        console.warn(
          `[quote-fallback] Google tier aborted after ${gfMissStreak} consecutive misses (no price marker from this network) — ${missing.length - gfFilled} symbol(s) left honestly-missing this pass`,
        );
        break outer;
      }

      if (start + GF_WAVE_SIZE < missing.length) await new Promise((r) => setTimeout(r, WAVE_GAP_MS));
    }

    if (gfProbed > 0 && gfFilled === 0) {
      GF_GLOBAL.__ccGfNetworkMemoUntil = Date.now() + GF_NETWORK_MEMO_MS;
      console.warn(
        `[quote-fallback] Google tier recorded a zero-hit pass over ${gfProbed} probe(s) — network memo set for 1h (no price marker served from this network; re-probing hourly is waste, not resilience)`,
      );
    }
  }
  if (gfFilled) console.log(`[quote-fallback] Google Finance tier filled ${gfFilled} more`);
  const gfSkippedNote = gfAborted || gfMemoActive;
  if (missing.length - gfFilled > 0) {
    console.warn(
      `[quote-fallback] ${missing.length - gfFilled} symbol(s) still without a quote after all 4 tiers — honest absence${gfSkippedNote ? " (tier-3 guarded this pass)" : ""}`,
    );
  }

  return [...bySymbol.values()];
}
