import { median } from "./math";
import { spearmanRank, FACTOR_CORR_MIN_OVERLAP } from "./factor-correlation";
import {
  resampleDailyToWeekly,
  weeklyConfluence,
  type DailyBarInput,
  type WeeklyBar,
  type WeeklyConfluenceVerdict,
  type WeeklyDirection,
} from "./weekly-resample";
import { volumeProfile, VOLUME_PROFILE_MIN_BARS } from "./volume-profile";
import { supertrend, type SupertrendResult } from "./supertrend";
import { swingRegimeGate, type SwingRegimeGateResult } from "./choppiness";
import { macdHistDivergence, type MacdHistDivergenceResult } from "./macd-hist-divergence";
import { rsLine, type RsLineResult } from "./rs-line";
import { gapFillStats, latestGapVerdict, type GapFillStatsResult, type LatestGapVerdict } from "./gap-fill";
import { measuredMove, type MeasuredMoveResult } from "./measured-move";
import { volumeFlow, type VolumeFlowResult } from "./volume-flow";
import type { ShortInterestLeg, SlbLeg } from "./bear-evidence";
import type { SwingSetupResult } from "./swing-setup";
import { parseStrictDateKeyMs } from "../date-key";

export const OD3_LIQUIDITY_FLOOR_CR = 5;

export const OD3_LIQUIDITY_WINDOW_BARS = 63;

const OD3_RUPEES_PER_CRORE = 1e7;

export interface Od3LiquidityPoint {
  close: number | null;
  volume: number | null;
}

export interface Od3LiquidityRead {

  medianTradedValueCr: number | null;

  samples: number;
}

export function medianDailyTradedValueCr(
  points: ReadonlyArray<Od3LiquidityPoint>,
): Od3LiquidityRead {
  const values: number[] = [];
  for (const p of points) {
    if (p == null) continue;
    const close = p.close;
    const volume = p.volume;
    if (close == null || !Number.isFinite(close) || close <= 0) continue;
    if (volume == null || !Number.isFinite(volume) || volume < 0) continue;
    const valueCr = (volume * close) / OD3_RUPEES_PER_CRORE;
    if (Number.isFinite(valueCr)) values.push(valueCr);
  }
  if (values.length === 0) return { medianTradedValueCr: null, samples: 0 };
  const window = values.length > OD3_LIQUIDITY_WINDOW_BARS ? values.slice(-OD3_LIQUIDITY_WINDOW_BARS) : values;
  return { medianTradedValueCr: median(window), samples: window.length };
}

export interface Od3Company {
  ticker: string;
  name: string;
}

export interface Od3UniverseResult {

  universe: Array<{ ticker: string; name: string; medianTradedValueCr: number }>;

  membershipTickers: number;

  companiesMatched: number;

  passedLiquidity: number;

  failedLiquidityFloor: number;

  noStoredVolume: number;

  notInCompanyTable: number;

  floorCr: number;

  note: string;
}

export function deriveOd3Universe(
  membershipTickers: ReadonlyArray<string>,
  companies: ReadonlyArray<Od3Company>,
  liquidityByTicker: ReadonlyMap<string, Od3LiquidityRead>,
  floorCr: number = OD3_LIQUIDITY_FLOOR_CR,
): Od3UniverseResult {
  const counts = {
    membershipTickers: 0,
    companiesMatched: 0,
    passedLiquidity: 0,
    failedLiquidityFloor: 0,
    noStoredVolume: 0,
    notInCompanyTable: 0,
  };
  const abstainNote = (why: string): Od3UniverseResult => ({
    universe: [],
    ...counts,
    floorCr,
    note: `OD3 universe ABSTAINS — ${why} No candidate is guessed into the universe.`,
  });
  if (!Number.isFinite(floorCr) || floorCr <= 0) {
    return abstainNote(`the liquidity floor ₹${floorCr}cr is not a positive finite number.`);
  }

  const members: string[] = [];
  const seen = new Set<string>();
  for (const t of membershipTickers) {
    if (typeof t !== "string" || t.trim() === "") continue;
    const key = t.trim().toUpperCase();
    if (seen.has(key)) continue;
    seen.add(key);
    members.push(key);
  }
  counts.membershipTickers = members.length;
  if (members.length === 0) {
    return abstainNote("no NIFTY 500 membership rows on record (the IndexMembershipRow sweep has not stored a snapshot).");
  }
  const companyByName = new Map<string, Od3Company>();
  for (const c of companies) {
    if (c == null || typeof c.ticker !== "string") continue;
    companyByName.set(c.ticker.trim().toUpperCase(), c);
  }
  const universe: Array<{ ticker: string; name: string; medianTradedValueCr: number }> = [];
  for (const ticker of members) {
    const co = companyByName.get(ticker);
    if (co == null) {
      counts.notInCompanyTable++;
      continue;
    }
    counts.companiesMatched++;
    const liq = liquidityByTicker.get(ticker);
    const medianCr = liq?.medianTradedValueCr ?? null;
    if (medianCr == null || !Number.isFinite(medianCr)) {
      counts.noStoredVolume++;
      continue;
    }
    if (medianCr < floorCr) {
      counts.failedLiquidityFloor++;
      continue;
    }
    counts.passedLiquidity++;
    universe.push({ ticker, name: co.name, medianTradedValueCr: medianCr });
  }

  universe.sort((a, b) => (b.medianTradedValueCr - a.medianTradedValueCr) || (a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0));
  const note =
    `OD3 dynamic universe (owner-approved): NIFTY 500 membership (IndexMembershipRow, the latest snapshot — the NSE constituent-list CSV sweep) ∩ the Company table, gated by the liquidity floor — median daily traded value ≥ ₹${floorCr.toFixed(2)}cr, each day's value = stored volume × stored close (StockPricePoint), the median over the most recent ${OD3_LIQUIDITY_WINDOW_BARS} volume-carrying bars: ` +
    `${counts.membershipTickers} member tickers · ${counts.companiesMatched} matched to the Company table (${counts.notInCompanyTable} unmatched, excluded) · ${counts.passedLiquidity} passed the floor · ${counts.failedLiquidityFloor} below it · ${counts.noStoredVolume} with no stored volume (the floor cannot be tested — excluded, never assumed liquid). ` +
    `Scan order: most-liquid first; the publish rank is the Minervini Trend Template (the v2 law, unchanged), top 8 publish.`;
  return { universe, ...counts, floorCr, note };
}

export interface WeeklyColumnBar {
  dateKey: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  volume: number | null;
}

export interface WeeklyConfluenceColumnResult {
  confluence: WeeklyConfluenceVerdict | null;
  weeklyDirection: WeeklyDirection | null;

  label: string;
  note: string;
}

const MS_PER_DAY_W = 86_400_000;

export function weeklyConfluenceColumn(
  dailyBars: ReadonlyArray<WeeklyColumnBar>,
  dailyTrend: "UP" | "DOWN" | "FLAT" | "UNKNOWN" | null,
  asOfKey: string | null,
): WeeklyConfluenceColumnResult {

  const dailyTrendWord: string | null =
    dailyTrend === "UP" ? "BULLISH" : dailyTrend === "DOWN" ? "BEARISH" : dailyTrend === "FLAT" ? "SIDEWAYS" : null;

  let synthesizedLegs = 0;
  const daily: DailyBarInput[] = [];
  for (const b of dailyBars) {
    if (b == null || !Number.isFinite(b.close) || b.close <= 0) continue;
    if (b.high == null || b.low == null || b.open == null) synthesizedLegs++;
    daily.push({
      date: b.dateKey,
      open: b.open ?? b.close,
      high: b.high ?? b.close,
      low: b.low ?? b.close,
      close: b.close,
      volume: b.volume != null && Number.isFinite(b.volume) ? b.volume : null,
    });
  }
  const resampled = resampleDailyToWeekly(daily);
  const weeks: WeeklyBar[] = [...resampled.weeks];

  const asOfMs = parseStrictDateKeyMs(asOfKey);
  let droppedFormingWeek = false;
  if (weeks.length > 0) {
    const lastWeekStartMs = parseStrictDateKeyMs(weeks[weeks.length - 1]!.weekStart);
    if (asOfMs != null && lastWeekStartMs != null) {
      if (asOfMs >= lastWeekStartMs && asOfMs < lastWeekStartMs + 7 * MS_PER_DAY_W) droppedFormingWeek = true;
    } else {
      droppedFormingWeek = true;
    }
    if (droppedFormingWeek) weeks.pop();
  }

  const read = weeklyConfluence(weeks, dailyTrendWord);

  const label =
    read.confluence == null
      ? "— weekly n/a"
      : read.confluence.split("_").join(" ");

  const caveats: string[] = [];
  if (droppedFormingWeek) caveats.push("the still-forming week (the ISO week containing the as-of date) was discarded before the read — a partial week would smear every weekly mean");
  if (resampled.skippedThinWeeks > 0) caveats.push(`${resampled.skippedThinWeeks} thin (<3 trading-day) holiday week(s) discarded and counted by the resampler`);
  if (synthesizedLegs > 0) caveats.push(`${synthesizedLegs}/${daily.length} daily bars carry no stored bhavcopy open/high/low — those legs are close-synthesized (the weekly reads are close-based; the resampled weekly ranges understate on synthesized highs/lows)`);

  const note =
    `WEEKLY CONFLUENCE COLUMN (weekly-resample, consumed): ${read.note}` +
    (caveats.length > 0 ? ` ${caveats.map((c) => `· ${c}`).join(" ")}` : "");
  return { confluence: read.confluence, weeklyDirection: read.weeklyDirection, label, note };
}

export interface SwingBoardBar {
  dateKey: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  volume: number | null;
}

export type SwingBoardChipKey =
  | "volume-profile"
  | "supertrend"
  | "adx-chop"
  | "macd-hist-divergence"
  | "rs-line"
  | "gap-fill"
  | "measured-move"
  | "volume-flow";

export interface SwingBoardChip {
  key: SwingBoardChipKey;

  fired: boolean;

  label: string;

  note: string;

  engines: string[];
}

export interface SwingBoardChipsInput {
  bars: ReadonlyArray<SwingBoardBar>;

  indexCloses?: ReadonlyArray<{ date: string; close: number }>;
}

export interface SwingBoardChipsResult {
  chips: SwingBoardChip[];

  line: string;
}

function rs2(x: number | null | undefined): string {
  return x != null && Number.isFinite(x) ? `₹${x.toFixed(2)}` : "—";
}

function pct1(x: number | null | undefined): string {
  return x != null && Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${x.toFixed(1)}%` : "—";
}

export function swingBoardChips(input: SwingBoardChipsInput): SwingBoardChipsResult {
  const bars = (input?.bars ?? []).filter((b) => b != null && Number.isFinite(b.close) && b.close > 0);
  const chips: SwingBoardChip[] = [];

  const realRangeBars = bars.filter((b) => b.high != null && Number.isFinite(b.high) && b.high > 0 && b.low != null && Number.isFinite(b.low) && b.low > 0);
  const barsWithRealOpen = bars.filter((b) => b.open != null && Number.isFinite(b.open) && b.open > 0);
  const synthNote =
    realRangeBars.length < bars.length
      ? `${bars.length - realRangeBars.length}/${bars.length} bars carry no stored highs/lows (close-synthesized — ranges understate)`
      : "";

  const mixed = bars.map((b) => ({ dateKey: b.dateKey, open: b.open ?? b.close, high: b.high ?? b.close, low: b.low ?? b.close, close: b.close, volume: b.volume }));

  {
    const usable = realRangeBars.filter((b) => b.volume != null && Number.isFinite(b.volume) && b.volume > 0);
    if (usable.length < VOLUME_PROFILE_MIN_BARS) {
      chips.push({
        key: "volume-profile",
        fired: false,
        label: `Vol-Profile ABSTAIN (only ${usable.length} real-range volume-carrying bars — ${VOLUME_PROFILE_MIN_BARS} needed; a profile from fewer would be a guess)`,
        note: "the volume-profile chip abstains: the volume-at-price profile only ever sees bars that carry BOTH a stored bhavcopy high/low and a stored positive volume (a synthesized high=low=close bar would pile its whole volume into one price bin — not a measurement).",
        engines: ["volume-profile"],
      });
    } else {
      const r = volumeProfile(usable.map((b) => ({ date: b.dateKey, high: b.high as number, low: b.low as number, close: b.close, volume: b.volume })));
      chips.push({
        key: "volume-profile",
        fired: r.pocPrice != null,
        label:
          r.pocPrice != null
            ? `Vol-Profile POC ${rs2(r.pocPrice)} · close ${r.closePosition ?? "n/a"} of the 70% VA ${rs2(r.valueAreaLow)}–${rs2(r.valueAreaHigh)} (${r.barsUsed} bars)`
            : `Vol-Profile ABSTAIN (${r.note})`,
        note: r.note,
        engines: ["volume-profile"],
      });
    }
  }

  {
    const MIN_REAL = 2 * 10;
    if (realRangeBars.length < MIN_REAL) {
      chips.push({
        key: "supertrend",
        fired: false,
        label: `Supertrend ABSTAIN (only ${realRangeBars.length} real-range bars — ${MIN_REAL} needed; a close-only band is not a measurement)`,
        note: "the supertrend chip abstains: the ATR trailing band reads true intraday range, and only the NSE bhavcopy archive stores highs/lows — a fully close-synthesized series would understate every band.",
        engines: ["supertrend"],
      });
    } else {
      const r: SupertrendResult = supertrend(mixed.map((b) => ({ date: b.dateKey, high: b.high, low: b.low, close: b.close })));
      chips.push({
        key: "supertrend",
        fired: r.trend != null,
        label:
          r.trend != null
            ? `Supertrend ${r.trend === 1 ? "+1 up" : "-1 down"} (ADVISORY, never a stop order) · active band ${rs2(r.activeBand)}${r.barsSinceFlip != null ? ` · flip ${r.barsSinceFlip} bars ago` : ""}`
            : `Supertrend ABSTAIN (${r.note})`,
        note: r.note + (synthNote ? ` Chip caveat: ${synthNote}.` : ""),
        engines: ["supertrend"],
      });
    }
  }

  {
    const MIN_REAL = 2 * 14;
    if (realRangeBars.length < MIN_REAL) {
      chips.push({
        key: "adx-chop",
        fired: false,
        label: `ADX/CHOP ABSTAIN (only ${realRangeBars.length} real-range bars — ${MIN_REAL} needed for the ADX warmup)`,
        note: "the swing-regime gate chip abstains: CHOP reads the true-range sum against the window's high/low envelope — synthesized bars would read choppier than the tape actually is.",
        engines: ["choppiness"],
      });
    } else {
      const r: SwingRegimeGateResult = swingRegimeGate(mixed.map((b) => ({ date: b.dateKey, high: b.high, low: b.low, close: b.close })));
      chips.push({
        key: "adx-chop",
        fired: r.verdict != null,
        label:
          r.verdict != null
            ? `ADX/CHOP ${r.verdict} (CHOP ${r.chop != null ? r.chop.toFixed(1) : "—"} · ADX ${r.adx != null ? r.adx.toFixed(1) : "—"})`
            : `ADX/CHOP ABSTAIN (${r.note})`,
        note: r.note + (synthNote ? ` Chip caveat: ${synthNote}.` : ""),
        engines: ["choppiness"],
      });
    }
  }

  {
    const r: MacdHistDivergenceResult = macdHistDivergence(mixed.map((b) => ({ high: b.high, low: b.low, close: b.close })));
    chips.push({
      key: "macd-hist-divergence",
      fired: r.verdict != null,
      label:
        r.verdict != null
          ? `MACD-hist ${r.verdict}${r.barsSinceSignal != null ? ` (${r.barsSinceSignal} bars since the signal)` : ""}`
          : `MACD-hist ABSTAIN (${r.note})`,
      note: r.note + (synthNote ? ` Chip caveat: pivots read the stored highs/lows where present; ${synthNote}.` : ""),
      engines: ["macd-hist-divergence"],
    });
  }

  {
    const indexCloses = input?.indexCloses ?? [];
    if (indexCloses.length === 0) {
      chips.push({
        key: "rs-line",
        fired: false,
        label: "RS vs NIFTY ABSTAIN (no stored benchmark series — the rs-line chip needs the NIFTY 50 closes)",
        note: "the rs-line chip abstains: no benchmark closes were supplied. The RS line is a ratio against the index — without the index there is no line, never a guessed one.",
        engines: ["rs-line"],
      });
    } else {
      const r: RsLineResult = rsLine(
        bars.map((b) => ({ date: b.dateKey, close: b.close })),
        indexCloses.map((p) => ({ date: p.date, close: p.close })),
      );
      chips.push({
        key: "rs-line",
        fired: r.verdict != null,
        label:
          r.verdict != null
            ? `RS vs NIFTY ${r.verdict} (${r.rsPctOfHigh != null ? `${r.rsPctOfHigh.toFixed(1)}% of its 252-bar high` : "—"} · ${r.alignedBars} aligned bars)`
            : `RS vs NIFTY ABSTAIN (${r.note})`,
        note: r.note,
        engines: ["rs-line"],
      });
    }
  }

  {
    if (barsWithRealOpen.length < bars.length || bars.length < 2) {
      chips.push({
        key: "gap-fill",
        fired: false,
        label: `Gap-fill ABSTAIN (${barsWithRealOpen.length}/${bars.length} bars carry a stored session open — a gap is an OPEN event, never synthesized from closes)`,
        note: "the gap-fill chip abstains: the NSE bhavcopy archive has not stored this name's session opens for every bar in the window. Synthesizing open = close would relabel every close-to-close move a 'gap' — a fabricated event, never a measurement.",
        engines: ["gap-fill"],
      });
    } else {
      const stats: GapFillStatsResult = gapFillStats(mixed.map((b) => ({ date: b.dateKey, open: b.open, high: b.high, low: b.low, close: b.close })));
      if (stats.minGapPct == null) {
        chips.push({ key: "gap-fill", fired: false, label: `Gap-fill ABSTAIN (${stats.note})`, note: stats.note, engines: ["gap-fill"] });
      } else if (stats.totalGaps === 0) {
        chips.push({
          key: "gap-fill",
          fired: true,
          label: `Gap-fill: no gap ≥ ${stats.minGapPct}% on record (${stats.barCount} bars — an empty table is not a 0% fill rate)`,
          note: stats.note,
          engines: ["gap-fill"],
        });
      } else {
        const v: LatestGapVerdict | null = latestGapVerdict(mixed.map((b) => ({ date: b.dateKey, open: b.open, high: b.high, low: b.low, close: b.close })));
        chips.push({
          key: "gap-fill",
          fired: v != null,
          label:
            v != null
              ? `Gap ${pct1(v.gapPct)} ${v.direction} ${v.bucket} on ${v.date} · bucket fill ${v.baseRate.fillRate != null ? `${(v.baseRate.fillRate * 100).toFixed(0)}%` : "withheld (SAMPLE<10)"} (${v.baseRate.fills}/${v.baseRate.samples})`
              : `Gap-fill ABSTAIN (the latest verdict could not be assembled — never fabricated)`,
          note: v?.note ?? stats.note,
          engines: ["gap-fill"],
        });
      }
    }
  }

  {
    const r: MeasuredMoveResult = measuredMove(mixed.map((b) => ({ date: b.dateKey, high: b.high, low: b.low, close: b.close })));
    chips.push({
      key: "measured-move",
      fired: r.legDirection != null,
      label:
        r.legDirection != null
          ? `Measured-move ${r.legDirection} leg · T1 ${rs2(r.target1)} · T2 ${rs2(r.target2)}${r.nearestConfluence === "CONFLUENCE_NEAR_TARGET" ? " · T1 at confluence" : ""}`
          : `Measured-move no active leg (${r.note})`,
      note: r.note + (synthNote ? ` Chip caveat: ${synthNote}.` : ""),
      engines: ["measured-move"],
    });
  }

  {
    const barsWithVolume = bars.filter((b) => b.volume != null && Number.isFinite(b.volume) && b.volume >= 0);
    if (barsWithVolume.length === 0) {
      chips.push({
        key: "volume-flow",
        fired: false,
        label: "Volume-flow ABSTAIN (no stored volume — the price source serves no volume for this name)",
        note: "the volume-flow chip abstains: OBV and the Chaikin Money Flow both read the stored volume; with none stored there is no flow to read, never a zero-filled one.",
        engines: ["volume-flow"],
      });
    } else {
      const r: VolumeFlowResult = volumeFlow(mixed.map((b) => ({ date: b.dateKey, high: b.high, low: b.low, close: b.close, volume: b.volume })));
      const anyReading = r.obvTrendPct != null || r.obvDivergence != null || r.cmf != null || r.volumeConfirmation != null;
      chips.push({
        key: "volume-flow",
        fired: anyReading,
        label: anyReading
          ? `Volume-flow OBV ${pct1(r.obvTrendPct)}${r.obvDivergence != null ? ` · ${r.obvDivergence}` : ""} · CMF ${r.cmf != null ? r.cmf.toFixed(2) : "—"} ${r.cmfVerdict ?? ""}`.trim()
          : `Volume-flow ABSTAIN (${r.note})`,
        note: r.note,
        engines: ["volume-flow"],
      });
    }
  }

  const line = `TECHNICAL CHIPS (engines consumed, named): ${chips.map((c) => c.label).join(" · ")}`;
  return { chips, line };
}

export function bearChipLine(short: ShortInterestLeg, slb: SlbLeg): string {
  const shortPart =
    short.reading === "ABSTAIN"
      ? `short interest ABSTAIN (${short.latestShortQty != null ? "no ~30-day comparison pair on record" : "no stored short-interest rows (the NSE short-selling disclosure sweep has not stored this name)"})`
      : `short interest ${short.reading} ${short.risingPct != null ? pct1(short.risingPct) : ""}${short.pctOfEquity != null ? ` · the exchange's own ${short.pctOfEquity.toFixed(2)}% of equity` : ""}`.trim();
  const slbPart =
    slb.reading === "ABSTAIN"
      ? `SLB utilization ABSTAIN (${slb.asOfKey != null ? "no lendable/borrowed pair on the stored session rows" : "no stored SLB session rows (the daily SLB leg has not stored this name)"})`
      : `SLB utilization ${slb.reading} ${slb.utilizationPct != null ? `${slb.utilizationPct.toFixed(1)}%` : ""}${slb.lendingFeePct != null ? ` · lending fee ${slb.lendingFeePct.toFixed(2)}%` : ""}`.trim();
  return `BEAR CHIP (the bear-evidence engine's own reads, reused — SHOWN, NOT SCORED): ${shortPart} · ${slbPart}`;
}

const SECTOR_STRIP_1M_BARS = 21;

const SECTOR_STRIP_3M_BARS = 63;

export interface SectorStripSeriesPoint {
  dateKey: string;
  close: number;
}

export interface SectorStripRow {
  indexKey: string;
  indexName: string;
  dateKey: string;
  close: number;
}

export interface SectorRsRead {
  indexKey: string;

  label: string;

  rs1m: number | null;

  rs3m: number | null;
}

export interface SectorStripAbstain {
  indexKey: string;
  label: string;
  why: string;
}

export interface SectorRotationStripResult {

  asOfKey: string | null;

  reads: SectorRsRead[];

  top3: SectorRsRead[];

  bottom3: SectorRsRead[];

  abstained: SectorStripAbstain[];

  niftyReturn1mPct: number | null;
  niftyReturn3mPct: number | null;

  note: string;
}

interface SortedSeries {
  dates: string[];
  closes: number[];
}

function toSortedSeries(points: ReadonlyArray<{ dateKey: string; close: number }>): SortedSeries {
  const byDate = new Map<string, number>();
  for (const p of points) {
    if (p == null || typeof p.dateKey !== "string") continue;
    if (!Number.isFinite(p.close) || p.close <= 0) continue;
    byDate.set(p.dateKey, p.close);
  }
  const dates = [...byDate.keys()].sort();
  return { dates, closes: dates.map((d) => byDate.get(d) as number) };
}

function growthOver(series: SortedSeries, window: number): number | null {
  if (series.closes.length < window + 1) return null;
  const base = series.closes[series.closes.length - 1 - window]!;
  const last = series.closes[series.closes.length - 1]!;
  if (!(base > 0) || !(last > 0) || !Number.isFinite(base) || !Number.isFinite(last)) return null;
  const g = last / base;
  return Number.isFinite(g) && g > 0 ? g : null;
}

export function sectorRotationStrip(
  niftyCloses: ReadonlyArray<SectorStripSeriesPoint>,
  sectorRows: ReadonlyArray<SectorStripRow>,
  opts?: { window1mBars?: number; window3mBars?: number },
): SectorRotationStripResult {
  const w1 = Number.isFinite(opts?.window1mBars) && (opts?.window1mBars as number) >= 1 ? Math.floor(opts!.window1mBars as number) : SECTOR_STRIP_1M_BARS;
  const w3 = Number.isFinite(opts?.window3mBars) && (opts?.window3mBars as number) >= 1 ? Math.floor(opts!.window3mBars as number) : SECTOR_STRIP_3M_BARS;

  const nifty = toSortedSeries(niftyCloses ?? []);
  const niftyG1 = growthOver(nifty, w1);
  const niftyG3 = growthOver(nifty, w3);
  const asOfKey = nifty.dates.length > 0 ? nifty.dates[nifty.dates.length - 1]! : null;
  const niftyReturn1mPct = niftyG1 != null ? (niftyG1 - 1) * 100 : null;
  const niftyReturn3mPct = niftyG3 != null ? (niftyG3 - 1) * 100 : null;

  const byKey = new Map<string, { label: string; points: Array<{ dateKey: string; close: number }> }>();
  for (const r of sectorRows ?? []) {
    if (r == null || typeof r.indexKey !== "string" || r.indexKey.trim() === "") continue;
    const key = r.indexKey.trim();
    const entry = byKey.get(key) ?? { label: typeof r.indexName === "string" && r.indexName.trim() !== "" ? r.indexName : key, points: [] };
    if (typeof r.indexName === "string" && r.indexName.trim() !== "") entry.label = r.indexName;
    if (Number.isFinite(r.close) && r.close > 0 && typeof r.dateKey === "string") entry.points.push({ dateKey: r.dateKey, close: r.close });
    byKey.set(key, entry);
  }

  const reads: SectorRsRead[] = [];
  const abstained: SectorStripAbstain[] = [];
  const keys = [...byKey.keys()].sort();
  for (const key of keys) {
    const entry = byKey.get(key)!;
    const series = toSortedSeries(entry.points);
    const rsOf = (growth: number | null, niftyG: number | null): number | null => {
      if (growth == null || niftyG == null) return null;
      const ratio = growth / niftyG;
      return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
    };
    const g1 = growthOver(series, w1);
    const g3 = growthOver(series, w3);
    const rs1m = rsOf(g1, niftyG1);
    const rs3m = rsOf(g3, niftyG3);
    if (rs3m == null) {
      const why =
        series.closes.length === 0
          ? "no stored rows for this index"
          : niftyG3 == null
            ? `the NIFTY 50 benchmark itself has only ${nifty.closes.length} stored closes (< ${w3 + 1} needed for the ${w3}-bar window)`
            : `only ${series.closes.length} stored closes (< ${w3 + 1} needed for the ${w3}-bar window)`;
      abstained.push({ indexKey: key, label: entry.label, why });
      continue;
    }
    reads.push({ indexKey: key, label: entry.label, rs1m, rs3m });
  }

  reads.sort((a, b) => (b.rs3m as number) - (a.rs3m as number) || (a.indexKey < b.indexKey ? -1 : a.indexKey > b.indexKey ? 1 : 0));
  const top3 = reads.slice(0, 3);
  const bottom3 = reads.slice(-3).reverse();

  const keyList = keys.length > 0 ? keys.join(", ") : "none supplied";
  const note =
    `Sector rotation vs the NIFTY 50 — the growth RATIO (sector ÷ market) over each series' own last ${w1}/${w3} stored closes; >1 = the sector outperformed the window. ` +
    `Indices read (the SECTOR_INDEX_ALLOWLIST's curated sector family from the ind_close_all CSV — the broad ladder and India VIX are excluded, they ARE the market): ${keyList}. ` +
    `Benchmark as-of ${asOfKey ?? "—"} · NIFTY ${niftyReturn1mPct != null ? pct1(niftyReturn1mPct) : "—"}/1m, ${niftyReturn3mPct != null ? pct1(niftyReturn3mPct) : "—"}/3m · ${reads.length} sector(s) ranked, ${abstained.length} abstained (each named). ` +
    `HONESTY NOTE: this data arrives via the desktop FETCH leg's sector-index sweep (SectorIndexPoint) — the sandbox/datacenter build cannot reach NSE, so rows may be absent; an empty strip is the honest state, never a guessed ratio.`;
  return { asOfKey, reads, top3, bottom3, abstained, niftyReturn1mPct, niftyReturn3mPct, note };
}

export type SwingBoardRow = SwingSetupResult & {
  weeklyConfluence?: WeeklyConfluenceColumnResult | null;
  lastBarDateKey?: string | null;
  daysStaleVsAsOf?: number | null;
  minerviniStage?: { stage: 1 | 2 | 3 | 4 | null; label: string | null; buyable: boolean | null };
  minerviniProximity?: { tier: string | null; pctBelow52wHigh: number | null };
};

export const SWING_PORTFOLIO_HEAT_CAP_PCT = 6;

export interface SwingHeatCandidate {
  ticker: string;
  returns: number[];
}

export interface SwingPortfolioHeat {

  candidatesCount: number;

  publishedCount: number;

  naiveHeatPct: number | null;

  avgPairwiseRho: number | null;

  effectiveHeatPct: number | null;

  capPct: number;

  trimmed: boolean;
  note: string;
}

export function swingPortfolioHeat(
  candidates: readonly SwingHeatCandidate[],
  riskPerTradePct: number,
  capPct: number = SWING_PORTFOLIO_HEAT_CAP_PCT,
): SwingPortfolioHeat {
  const usable = candidates.filter(
    (c) =>
      c != null &&
      typeof c.ticker === "string" &&
      Array.isArray(c.returns) &&
      c.returns.length >= FACTOR_CORR_MIN_OVERLAP &&
      c.returns.every((r) => typeof r === "number" && Number.isFinite(r)),
  );
  if (usable.length === 0) {
    return {
      candidatesCount: candidates.length,
      publishedCount: 0,
      naiveHeatPct: null,
      avgPairwiseRho: null,
      effectiveHeatPct: null,
      capPct,
      trimmed: false,
      note: "no candidates carry a usable return series — the heat cap abstains (no heat priced, never a guess)",
    };
  }

  let rhoSum = 0;
  let rhoPairs = 0;
  for (let a = 0; a < usable.length; a++) {
    for (let b = a + 1; b < usable.length; b++) {
      const rho = spearmanRank(usable[a]!.returns, usable[b]!.returns);
      if (rho != null && Number.isFinite(rho)) {
        rhoSum += rho;
        rhoPairs++;
      }
    }
  }
  const avgRho = rhoPairs > 0 ? rhoSum / rhoPairs : null;

  const heatAt = (k: number): number => {
    const rho = avgRho ?? 0;
    return riskPerTradePct * Math.sqrt(k * (1 + (k - 1) * Math.max(0, rho)));
  };
  let k = usable.length;
  let trimmed = false;
  while (k > 1 && (heatAt(k) > capPct || usable.length > 0 && k * riskPerTradePct > capPct)) {
    k--;
    trimmed = true;
  }
  const naiveHeat = usable.length * riskPerTradePct;
  const effective = heatAt(k);
  return {
    candidatesCount: candidates.length,
    publishedCount: k,
    naiveHeatPct: Math.round(naiveHeat * 100) / 100,
    avgPairwiseRho: avgRho == null ? null : Math.round(avgRho * 1000) / 1000,
    effectiveHeatPct: Math.round(effective * 100) / 100,
    capPct,
    trimmed,
    note:
      `heat: ${k} of ${usable.length} candidate(s) fit the ${capPct}% concurrent-risk budget (app-owner cap: the σ-model effective heat AND the literal k×${riskPerTradePct}% open-risk sum both held ≤ ${capPct}%) — ` +
      (avgRho != null
        ? `measured pairwise ρ̄ ${avgRho.toFixed(2)} over the candidates' own returns, effective heat ${effective.toFixed(2)}% (naive ${naiveHeat.toFixed(2)}%)`
        : `no measurable pairwise correlation (thin overlap) — judged at the independent-portfolio face value`) +
      (trimmed ? " — the cap TRIMMED the publish list (rank order preserved); the per-trade 1% risk is never touched" : ""),
  };
}
