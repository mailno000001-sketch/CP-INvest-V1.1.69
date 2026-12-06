import { db } from "@/lib/db";
import { istDateKey } from "@/lib/engine/order-tracking";
import type { StockDetail } from "@/lib/engine/types";

async function getAllAnalyticsLazy() {
  const { getAllAnalytics } = await import("@/lib/analytics-service");
  return getAllAnalytics();
}
import type { LongTermAiInput, LongTermAiBestPickCandidate, LongTermAiBestPickInput } from "@/lib/engine/longterm-ai-engine";

function pct(x: number | null | undefined): string {
  return x == null || !Number.isFinite(x) ? "—" : `${Math.round(x)}/100`;
}

function n1(x: number | null | undefined): string {
  return x == null || !Number.isFinite(x) ? "—" : x.toFixed(1);
}

export function longTermDeterministicNotes(detail: StockDetail, profileMarketCapCr: number | null): string[] {
  const notes: string[] = [];
  const ly = detail.lynchRules;
  if (ly != null) {
    notes.push(
      `Lynch engine: ${ly.verdict} — ${ly.passed}/${ly.applicable} measurable checks pass (${ly.dataGap} data gaps); classified ${ly.category}${ly.score != null ? `; score ${ly.score}/100` : ""}.`,
    );
  }
  const mk = detail.mukherjeaRules;
  if (mk != null) {
    notes.push(
      `Mukherjea engine: ${mk.verdict} — ${mk.passed}/${mk.applicable} measurable checks pass${mk.score != null ? `; score ${mk.score}/100` : ""}${mk.coffeeCan != null ? `; twin filter ${mk.coffeeCan.status} (${mk.coffeeCan.yearsPassed}/${mk.coffeeCan.yearsTested} testable years)` : ""}.`,
    );
  } else if (detail.coffeeCan != null) {
    notes.push(`Mukherjea twin filter: ${detail.coffeeCan.status} (${detail.coffeeCan.yearsPassed}/${detail.coffeeCan.yearsTested} testable years).`);
  }
  const inv = detail.investorRules;
  if (inv != null) {
    notes.push(
      `Masters consensus: ${inv.combinedVerdict}${inv.combinedScore != null ? ` (${inv.combinedScore}/100)` : ""} over ${inv.investorsScored} scored master(s).`,
    );
  }
  const rk = detail.ranker;
  if (rk != null) {
    notes.push(
      `Long-Term Investment Score (the 7-pillar ranker): ${rk.longTermInvestmentScore != null ? `${rk.longTermInvestmentScore}/100` : "not computable"}${rk.gated ? " — GATED by hard gates (cannot qualify as a best candidate)" : ""}${rk.strictModesPassed.length > 0 ? `; strict modes: ${rk.strictModesPassed.join(", ")}` : ""}.`,
    );
  }
  if (detail.compounder != null) notes.push(`Compounder score: ${pct(detail.compounder.total)} (${detail.compounder.grade}).`);
  if (detail.intelligentInvestor != null) notes.push(`Defensive Strength score: ${pct(detail.intelligentInvestor.total)}.`);
  if (detail.redFlags != null) {
    notes.push(
      `Red flags: ${detail.redFlags.highCount} high / ${detail.redFlags.mediumCount} medium severity (${detail.redFlags.checkedRules} rules checked, ${detail.redFlags.insufficientCount} data-unavailable).`,
    );
  }
  if (detail.valuationStage != null) notes.push(`Valuation stage (8-method vote): ${detail.valuationStage.stage}.`);
  if (detail.marginOfSafety?.mosBasePct != null) notes.push(`Margin of safety (base DCF): ${n1(detail.marginOfSafety.mosBasePct)}%.`);
  if (detail.growthPotential != null && detail.growthPotential.max > 0) {
    notes.push(`Growth potential: ${detail.growthPotential.total}/${detail.growthPotential.max} (${detail.growthPotential.grade}).`);
  }
  const rs = detail.ruleReport?.summary;
  if (rs != null) {
    notes.push(
      `Rule report: compounder ${rs.compounderProfile} · financial strength ${rs.financialStrength} · earnings quality ${rs.earningsQuality} · management ${rs.management} · moat ${rs.competitiveAdvantage} · cash flow ${rs.cashFlow} · MoS ${rs.marginOfSafety} · risk ${rs.risk}.`,
    );
  }
  if (profileMarketCapCr != null) notes.push(`Market cap ₹${n1(profileMarketCapCr)} Cr.`);
  return notes;
}

export function longTermFundamentalsNote(detail: StockDetail): string | null {
  const fys = detail.financials ?? [];
  if (fys.length === 0) return null;
  const latest = fys[fys.length - 1];
  if (latest == null) return null;
  const fmt = (x: number | null | undefined): string => (x == null ? "—" : x.toFixed(0));
  const years = fys.length;
  const revenue = latest.revenue ?? null;
  const pat = latest.pat ?? null;
  const parts = [
    `Latest stored FY ${latest.fiscalYear} of ${years}: revenue ₹${fmt(revenue)} Cr · EBITDA ₹${fmt(latest.ebitda)} Cr · PAT ₹${fmt(pat)} Cr · FCF ₹${fmt(latest.fcf)} Cr · total debt ₹${fmt(latest.totalDebt)} Cr · cash ₹${fmt(latest.cash)} Cr · promoter ${latest.promoterHolding != null ? `${latest.promoterHolding.toFixed(1)}%` : "—"} (pledge ${latest.promoterPledge != null ? `${latest.promoterPledge.toFixed(1)}%` : "—"})`,
  ];
  if (latest.histPe != null) parts.push(`historical P/E ${latest.histPe.toFixed(1)}x`);
  return parts.join(" · ");
}

export async function buildLongTermAiInputForTicker(
  tickerParam: string,
): Promise<
  | {
      input: LongTermAiInput;
      detail: StockDetail | null;
      company: { ticker: string; name: string };
    }
  | { error: string; status: number }
> {
  const ticker = tickerParam.trim().toUpperCase();
  const nowMs = Date.now();
  if (!/^[A-Z0-9&.-]{1,20}$/.test(ticker)) {
    return { error: "ticker query param invalid (letters/digits, max 20 chars)", status: 400 };
  }
  const company = await db.company.findFirst({
    where: { ticker },
    select: { ticker: true, name: true },
  });
  if (company == null) {
    return { error: `no stored company row for ticker ${ticker}`, status: 404 };
  }

  const all = await getAllAnalyticsLazy();
  const rec = all.find((r) => r.profile.ticker === ticker) ?? null;
  const detail = rec?.detail ?? null;

  let lastClose: number | null = null;
  let asOfKey: string | null = null;
  try {
    const priceRow = await db.stockPricePoint.findFirst({
      where: { ticker },
      orderBy: { dateKey: "desc" },
      select: { dateKey: true, close: true },
    });
    lastClose = priceRow?.close ?? null;
    asOfKey = priceRow?.dateKey ?? null;
  } catch {
    lastClose = null;
  }

  const deterministicNotes =
    detail != null ? longTermDeterministicNotes(detail, rec?.profile.marketCapCr ?? null) : [];
  const fundamentalsNote = detail != null ? longTermFundamentalsNote(detail) : null;

  const automatedSignal =
    detail != null && detail.ranker != null
      ? {
          signal:
            detail.ranker.longTermInvestmentScore != null
              ? `LONG-TERM SCORE ${detail.ranker.longTermInvestmentScore}/100${detail.ranker.gated ? " (GATED)" : ""}`
              : "LONG-TERM SCORE not computable",
          note: `Automated long-term engines: ${detail.ranker.longTermInvestmentScore != null ? `Long-Term Investment Score ${detail.ranker.longTermInvestmentScore}/100` : "score not computable"}${detail.investorRules?.combinedScore != null ? ` · masters consensus ${detail.investorRules.combinedScore}/100` : ""} · twin filter ${detail.coffeeCan?.status ?? "—"}${detail.ranker.gated ? " · HARD GATES FIRED" : ""}`,
          source: "long-term deterministic engines (7-pillar ranker + the three master engines + hard gates + red-flag scan)",
        }
      : null;

  const input: LongTermAiInput = {
    ticker,
    companyName: company.name,
    asOfKey: asOfKey ?? istDateKey(nowMs),
    lastClose,
    marketCapCr: rec?.profile.marketCapCr ?? null,
    deterministicNotes,
    fundamentalsNote,
    automatedSignal,
  };

  return { input, detail, company: { ticker: company.ticker, name: company.name } };
}

export interface LongTermCandidatesBoard {
  asOfKey: string | null;
  scanned: number;
  candidates: LongTermAiBestPickCandidate[];
  automatedSource: string;
}

export async function buildLongTermAiCandidatesBoard(limit = 6): Promise<LongTermCandidatesBoard> {
  const all = await getAllAnalyticsLazy();
  const scored = all
    .map(({ profile, detail }) => ({ profile, detail }))
    .filter((r) => r.detail.ranker != null && r.detail.ranker.longTermInvestmentScore != null);
  scored.sort((a, b) => (b.detail.ranker?.longTermInvestmentScore ?? 0) - (a.detail.ranker?.longTermInvestmentScore ?? 0));
  const ungated = scored.filter((r) => !(r.detail.ranker?.gated ?? false));
  const pool = (ungated.length > 0 ? ungated : scored).slice(0, Math.max(1, Math.min(10, limit)));

  let asOfKey: string | null = null;
  try {
    const priceRow = await db.stockPricePoint.findFirst({
      orderBy: { dateKey: "desc" },
      select: { dateKey: true },
    });
    asOfKey = priceRow?.dateKey ?? null;
  } catch {
    asOfKey = null;
  }

  const candidates: LongTermAiBestPickCandidate[] = pool.map((r, idx) => {
    const d = r.detail;
    const masterRow = (id: string): number | null => d.investorRules?.rows.find((row) => row.id === id)?.score ?? null;
    return {
      ticker: r.profile.ticker,
      companyName: r.profile.name,
      listName: "BEST LONG-TERM INVESTMENT SCORES",
      rank: idx + 1,
      longTermScore: d.ranker?.longTermInvestmentScore ?? null,
      mastersCombinedScore: d.investorRules?.combinedScore ?? null,
      lynchScore: masterRow("peter-lynch"),
      mukherjeaScore: masterRow("coffee-can"),
      greenblattScore: masterRow("greenblatt-magic"),
      coffeeCanStatus: d.coffeeCan?.status ?? "—",
      compounderScore: d.compounder?.total ?? null,
      defensiveScore: d.intelligentInvestor?.total ?? null,
      gated: d.ranker?.gated ?? false,
      strictModesPassed: d.ranker?.strictModesPassed ?? [],
      redFlagCount: d.redFlags?.highCount ?? 0,
      valuationStage: d.valuationStage?.stage ?? null,
      factsNote: [...longTermDeterministicNotes(d, r.profile.marketCapCr ?? null), longTermFundamentalsNote(d) ?? ""]
        .filter((s) => s.length > 0)
        .join(" | "),
    };
  });

  return {
    asOfKey,
    scanned: scored.length,
    candidates,
    automatedSource: "the automated best-stocks chain (Long-Term Investment Score ranker + investor-rules consensus + compounder + defensive strength + hard gates + red-flag scan)",
  };
}

export function bestPickInputOf(board: LongTermCandidatesBoard): LongTermAiBestPickInput {
  return {
    asOfKey: board.asOfKey,
    automatedSource: board.automatedSource,
    candidates: board.candidates,
  };
}
