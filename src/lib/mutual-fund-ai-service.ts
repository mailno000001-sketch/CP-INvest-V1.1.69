import { db } from "@/lib/db";
import { istDateKey } from "@/lib/engine/order-tracking";
import {
  halanMfLegs,
  halanMfSignal,
  rankHalanMfCandidates,
  type HalanMfBoard,
  type HalanMfBoardRow,
  type HalanMfCellFit,
  type HalanMfFundInput,
  type HalanMfLeg,
  type HalanMfSignalRead,
} from "@/lib/engine/mutual-fund-halan-rules";
import type { MutualFundAiInput } from "@/lib/engine/mutual-fund-ai-engine";
import type { AutomatedSignalContext } from "@/lib/engine/ai-signal-confirmation";
import { median, type FundRecommendCandidate, type FundHalanFit } from "@/lib/engine/fund-recommend";

interface StoredAnalysis {
  investorScores?: { combinedScore?: number | null; rows?: Array<{ id: string; score: number | null }> } | null;
  riskMetrics?: {
    volPct?: number | null;
    sharpe?: number | null;
    sortino?: number | null;
    betaPct?: number | null;
    alphaPct?: number | null;
    trackingErrorPct?: number | null;
    maxDrawdownPct?: number | null;
    monthsUnderwater?: number | null;
  } | null;
  holdingsQuality?: { analysedCount?: number | null; weightedIi?: number | null; weightedCompounder?: number | null; weightedGrowth?: number | null } | null;
  pillars?: Array<{ label: string; score: number | null; max: number }> | null;
  prediction?: { label?: string | null } | null;
}

export interface DeepFundRow {
  id: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  aumCr: number | null;
  expenseRatioPct: number | null;
  portfolioTurnoverPct: number | null;
  return1yPct: number | null;
  return3yCagrPct: number | null;
  return5yCagrPct: number | null;
  returnSiP5yXirrPct: number | null;
  riskLevel: string | null;
  inceptionDateKey: string | null;
  exitLoadNote: string | null;
  benchmarkLabel: string | null;
  navDate: string | null;
  fundScore: number | null;
  analysis: StoredAnalysis | null;
  holdingsCount: number;
  holdings: Array<{ stockName: string; ticker: string | null; weightPct: number }>;
}

const SELECT = {
  id: true,
  schemeName: true,
  fundHouse: true,
  category: true,
  aumCr: true,
  expenseRatioPct: true,
  portfolioTurnoverPct: true,
  return1yPct: true,
  return3yCagrPct: true,
  return5yCagrPct: true,
  returnSiP5yXirrPct: true,
  riskLevel: true,
  inceptionDateKey: true,
  exitLoadNote: true,
  benchmarkLabel: true,
  navDate: true,
  fundScore: true,
  analysisJson: true,
  holdings: { select: { stockName: true, ticker: true, weightPct: true } },
} as const;

function parseAnalysis(json: string | null): StoredAnalysis | null {
  if (json == null) return null;
  try {
    return JSON.parse(json) as StoredAnalysis;
  } catch {
    return null;
  }
}

export async function loadDeepFundRows(): Promise<DeepFundRow[]> {
  const funds = await db.mutualFund.findMany({
    where: { tier: "deep" },
    select: SELECT,
    orderBy: { fundScore: "desc" },
    take: 400,
  });
  return funds.map((f) => ({
    id: f.id,
    schemeName: f.schemeName,
    fundHouse: f.fundHouse,
    category: f.category,
    aumCr: f.aumCr,
    expenseRatioPct: f.expenseRatioPct,
    portfolioTurnoverPct: f.portfolioTurnoverPct,
    return1yPct: f.return1yPct,
    return3yCagrPct: f.return3yCagrPct,
    return5yCagrPct: f.return5yCagrPct,
    returnSiP5yXirrPct: f.returnSiP5yXirrPct,
    riskLevel: f.riskLevel,
    inceptionDateKey: f.inceptionDateKey,
    exitLoadNote: f.exitLoadNote,
    benchmarkLabel: f.benchmarkLabel,
    navDate: f.navDate,
    fundScore: f.fundScore,
    analysis: parseAnalysis(f.analysisJson),
    holdingsCount: f.holdings.length,
    holdings: f.holdings,
  }));
}

export interface ShelfMedians {
  byCategory: Map<string, { median3y: number | null; median5y: number | null; count: number }>;
}

export function shelfMediansOf(rows: DeepFundRow[]): ShelfMedians {
  const byCat = new Map<string, DeepFundRow[]>();
  for (const r of rows) {
    const cat = (r.category ?? "").trim();
    if (!cat) continue;
    byCat.set(cat, [...(byCat.get(cat) ?? []), r]);
  }
  const byCategory = new Map<string, { median3y: number | null; median5y: number | null; count: number }>();
  for (const [cat, list] of byCat) {
    byCategory.set(cat, {
      median3y: median(list.map((r) => r.return3yCagrPct).filter((v): v is number => v != null && Number.isFinite(v))),
      median5y: median(list.map((r) => r.return5yCagrPct).filter((v): v is number => v != null && Number.isFinite(v))),
      count: list.length,
    });
  }
  return { byCategory };
}

export function halanInputOf(row: DeepFundRow, shelf: ShelfMedians): HalanMfFundInput {
  const med = row.category != null ? shelf.byCategory.get(row.category.trim()) : undefined;
  return {
    schemeName: row.schemeName,
    category: row.category,
    riskLevel: row.riskLevel,
    expenseRatioPct: row.expenseRatioPct,
    aumCr: row.aumCr,
    return1yPct: row.return1yPct,
    return3yCagrPct: row.return3yCagrPct,
    return5yCagrPct: row.return5yCagrPct,
    returnSiP5yXirrPct: row.returnSiP5yXirrPct,
    inceptionDateKey: row.inceptionDateKey,
    holdingsCount: row.holdingsCount,
    portfolioTurnoverPct: row.portfolioTurnoverPct,
    exitLoadNote: row.exitLoadNote,
    benchmarkLabel: row.benchmarkLabel,
    trackingErrorPct: row.analysis?.riskMetrics?.trackingErrorPct ?? null,
    categoryMedian3y: med?.median3y ?? null,
    categoryMedian5y: med?.median5y ?? null,
  };
}

export interface HalanFundRead {
  input: HalanMfFundInput;
  fit: ReturnType<typeof halanMfLegs>;
  signal: HalanMfSignalRead;
}

export function readHalanFund(row: DeepFundRow, shelf: ShelfMedians): HalanFundRead {
  const input = halanInputOf(row, shelf);
  const fit = halanMfLegs(input);
  const signal = halanMfSignal(fit);
  return { input, fit, signal };
}

const cellChip = (c: HalanMfCellFit): string => `${c.cell}:${c.fit}`;

function legLine(l: HalanMfLeg): string {
  const status = l.pass === true ? "PASS" : l.pass === false ? `FAIL${l.hard ? " (hard)" : ""}` : "abstain";
  return `${l.id} ${status} — ${l.actual}`;
}

export function halanDeterministicNotes(read: HalanFundRead, row: DeepFundRow): string[] {
  const notes: string[] = [];
  notes.push(`Halan fit legs: ${read.fit.passedLegs}/${read.fit.measurableLegs} measurable legs pass — ${read.fit.note}`);
  notes.push(`Money-box cell map: ${read.fit.cells.map(cellChip).join(" · ")}`);
  notes.push(`Halan fit verdict: ${read.signal.verdict}${read.signal.scorePct != null ? ` (score ${read.signal.scorePct}/100)` : ""} — ${read.signal.reason}`);
  const hygiene = row.analysis?.investorScores?.rows?.find((r) => r.id === "monika-halan")?.score ?? null;
  if (hygiene != null) {
    notes.push(`Halan fund-hygiene score (the 21 measured rule rows of the legacy slice): ${hygiene}/100`);
  }
  if (row.analysis?.investorScores?.combinedScore != null) {
    notes.push(`Fund-master consensus: ${row.analysis.investorScores.combinedScore}/100 (Monika Halan is the sole whitelisted Funds author).`);
  }
  notes.push(`Per-leg detail: ${read.fit.legs.map(legLine).join(" | ")}`);
  return notes;
}

export async function buildHalanMfBoard(nowMs: number): Promise<HalanMfBoard & { asOfKey: string; deepFunds: number }> {
  const rows = await loadDeepFundRows();
  const shelf = shelfMediansOf(rows);
  const boardRows: HalanMfBoardRow[] = rows.map((row) => {
    const read = readHalanFund(row, shelf);
    return {
      fundId: row.id,
      schemeName: row.schemeName,
      category: row.category,
      verdict: read.signal.verdict,
      scorePct: read.signal.scorePct,
      cells: read.fit.cells,
      legSummary: `${read.fit.passedLegs}/${read.fit.measurableLegs} legs · hard fails: ${read.fit.hardFails.length > 0 ? read.fit.hardFails.join(", ") : "none"}`,
    };
  });
  const board = rankHalanMfCandidates(boardRows);
  return { ...board, asOfKey: istDateKey(nowMs), deepFunds: rows.length };
}

function fundFactsNoteOf(row: DeepFundRow): string {
  const bits: string[] = [];
  bits.push(`scheme "${row.schemeName}"`);
  if (row.fundHouse != null) bits.push(`house ${row.fundHouse}`);
  bits.push(`category ${row.category ?? "not stored"}`);
  if (row.aumCr != null) bits.push(`AUM ₹${Math.round(row.aumCr).toLocaleString("en-IN")} Cr`);
  if (row.expenseRatioPct != null) bits.push(`expense ratio ${row.expenseRatioPct.toFixed(2)}%`);
  if (row.riskLevel != null) bits.push(`Risk-o-Meter "${row.riskLevel}"`);
  bits.push(`returns: 1Y ${row.return1yPct?.toFixed(1) ?? "—"}% · 3Y CAGR ${row.return3yCagrPct?.toFixed(1) ?? "—"}% · 5Y CAGR ${row.return5yCagrPct?.toFixed(1) ?? "—"}% · 5Y SIP XIRR ${row.returnSiP5yXirrPct?.toFixed(1) ?? "—"}%`);
  bits.push(`inception ${row.inceptionDateKey ?? "not stored"} (${row.inceptionDateKey != null ? "age on file" : "age unknown"})`);
  bits.push(`${row.holdingsCount} disclosed holdings`);
  if (row.portfolioTurnoverPct != null) bits.push(`portfolio turnover ${row.portfolioTurnoverPct.toFixed(0)}% p.a.`);
  if (row.exitLoadNote != null) bits.push(`exit-load note: "${row.exitLoadNote.slice(0, 120)}"`);
  if (row.benchmarkLabel != null) bits.push(`benchmark "${row.benchmarkLabel.slice(0, 80)}"`);
  if (row.navDate != null) bits.push(`NAV date ${row.navDate}`);
  return bits.join(" · ");
}

function holdingsNoteOf(row: DeepFundRow): string | null {
  if (row.holdings.length === 0) return null;
  const top = [...row.holdings]
    .sort((a, b) => b.weightPct - a.weightPct)
    .slice(0, 10)
    .map((h) => `${h.stockName} ${h.weightPct.toFixed(1)}%${h.ticker != null ? ` [${h.ticker}]` : ""}`);
  const hq = row.analysis?.holdingsQuality;
  const quality =
    hq?.weightedIi != null
      ? ` · holdings quality: ${hq.analysedCount ?? 0} analysed, weighted II ${Math.round(hq.weightedIi)}/100${hq.weightedCompounder != null ? `, compounder ${Math.round(hq.weightedCompounder)}/100` : ""}`
      : "";
  return `top ${top.length} of ${row.holdings.length} disclosed holdings: ${top.join("; ")}${quality}`;
}

function riskMetricsNoteOf(row: DeepFundRow): string | null {
  const rm = row.analysis?.riskMetrics;
  if (rm == null) return null;
  const bits: string[] = [];
  if (rm.volPct != null) bits.push(`volatility ${rm.volPct.toFixed(1)}% p.a.`);
  if (rm.sharpe != null) bits.push(`Sharpe ${rm.sharpe.toFixed(2)}`);
  if (rm.sortino != null) bits.push(`Sortino ${rm.sortino.toFixed(2)}`);
  if (rm.betaPct != null) bits.push(`beta ${rm.betaPct.toFixed(0)}`);
  if (rm.alphaPct != null) bits.push(`alpha ${rm.alphaPct.toFixed(1)}%`);
  if (rm.trackingErrorPct != null) bits.push(`tracking error ${rm.trackingErrorPct.toFixed(3)}%`);
  if (rm.maxDrawdownPct != null) bits.push(`max drawdown ${rm.maxDrawdownPct.toFixed(1)}%`);
  if (rm.monthsUnderwater != null) bits.push(`months underwater ${rm.monthsUnderwater}`);
  return bits.length > 0 ? bits.join(" · ") : null;
}

export function shelfContextNoteOf(row: DeepFundRow, shelf: ShelfMedians, podium?: { rank: number; compositeScore: number | null }): string | null {
  const bits: string[] = [];
  if (row.fundScore != null) bits.push(`terminal four-pillar fund score ${row.fundScore}/100 (performance, holdings quality, costs & scale, risk discipline)`);
  const med = row.category != null ? shelf.byCategory.get(row.category.trim()) : undefined;
  if (med != null) {
    bits.push(
      `category "${row.category}" has ${med.count} stored deep scheme(s); category medians — 3Y ${med.median3y?.toFixed(1) ?? "not measurable"}%, 5Y ${med.median5y?.toFixed(1) ?? "not measurable"}%`,
    );
  }
  if (podium != null) {
    bits.push(`the automated best-funds composite engine places this scheme at overall podium #${podium.rank}${podium.compositeScore != null ? ` (composite ${podium.compositeScore}/100)` : ""}`);
  }
  if (row.analysis?.prediction?.label != null) bits.push(`the terminal's own holdings-based outlook reads ${row.analysis.prediction.label}`);
  return bits.length > 0 ? bits.join(" · ") : null;
}

export interface MutualFundDeepBundle {
  row: DeepFundRow;
  input: MutualFundAiInput;
  deterministic: HalanFundRead;
}

export async function buildMutualFundAiInputForFund(
  fundId: string,
  podium?: { rank: number; compositeScore: number | null },
): Promise<MutualFundDeepBundle | { error: string; status: number }> {
  const trimmed = fundId.trim();
  if (trimmed === "") {
    return { error: "id query param required (the stored mutual fund id)", status: 400 };
  }
  const row = await db.mutualFund.findFirst({
    where: { OR: [{ id: trimmed }, { schemeName: trimmed }] },
    select: SELECT,
  });
  if (row == null) {
    return { error: `no stored mutual fund row for id "${trimmed.slice(0, 80)}"`, status: 404 };
  }
  const deep: DeepFundRow = {
    id: row.id,
    schemeName: row.schemeName,
    fundHouse: row.fundHouse,
    category: row.category,
    aumCr: row.aumCr,
    expenseRatioPct: row.expenseRatioPct,
    portfolioTurnoverPct: row.portfolioTurnoverPct,
    return1yPct: row.return1yPct,
    return3yCagrPct: row.return3yCagrPct,
    return5yCagrPct: row.return5yCagrPct,
    returnSiP5yXirrPct: row.returnSiP5yXirrPct,
    riskLevel: row.riskLevel,
    inceptionDateKey: row.inceptionDateKey,
    exitLoadNote: row.exitLoadNote,
    benchmarkLabel: row.benchmarkLabel,
    navDate: row.navDate,
    fundScore: row.fundScore,
    analysis: parseAnalysis(row.analysisJson),
    holdingsCount: row.holdings.length,
    holdings: row.holdings,
  };
  const shelfRows = await loadDeepFundRows();
  const shelf = shelfMediansOf(shelfRows);
  const read = readHalanFund(deep, shelf);

  const automatedSignal: AutomatedSignalContext | null =
    podium != null
      ? {
          signal: `BEST PICK #${podium.rank}`,
          note: `The automated best-funds composite engine picked this scheme as overall #${podium.rank}${podium.compositeScore != null ? ` (composite ${podium.compositeScore}/100)` : ""} — fund score ${deep.fundScore ?? "—"}, Halan hygiene ${deep.analysis?.investorScores?.rows?.find((r) => r.id === "monika-halan")?.score ?? "—"}, direct+growth bonus applied; confirm or update this pick under the full rulebook.`,
          source: "the terminal best-funds composite engine (four-pillar fund score + Halan hygiene + risk-adjusted legs + costs)",
        }
      : {
          signal: read.signal.verdict,
          note: `Halan rulebook engine: ${read.signal.verdict}${read.signal.scorePct != null ? ` (score ${read.signal.scorePct}/100)` : ""} — ${read.signal.reason} · legs ${read.fit.passedLegs}/${read.fit.measurableLegs} · cells ${read.fit.cells.map(cellChip).join(", ")}`,
          source: "the deterministic Halan money-box engine (buy-form + costs + index funnel + debt risk band + cells)",
        };

  const input: MutualFundAiInput = {
    fundId: deep.id,
    schemeName: deep.schemeName,
    fundHouse: deep.fundHouse,
    category: deep.category,
    asOfKey: deep.navDate ?? istDateKey(Date.now()),
    fundFactsNote: fundFactsNoteOf(deep),
    shelfContextNote: shelfContextNoteOf(deep, shelf, podium),
    deterministicNotes: halanDeterministicNotes(read, deep),
    holdingsNote: holdingsNoteOf(deep),
    riskMetricsNote: riskMetricsNoteOf(deep),
    automatedSignal,
  };
  return { row: deep, input, deterministic: read };
}

export function bestFundCandidateOf(row: DeepFundRow): FundRecommendCandidate {
  return {
    id: row.id,
    schemeName: row.schemeName,
    fundHouse: row.fundHouse,
    category: row.category,
    aumCr: row.aumCr,
    expenseRatioPct: row.expenseRatioPct,
    return1yPct: row.return1yPct,
    return3yCagrPct: row.return3yCagrPct,
    return5yCagrPct: row.return5yCagrPct,
    riskLevel: row.riskLevel,
    inceptionDateKey: row.inceptionDateKey,
    fundScore: row.fundScore,
    masterConsensus: row.analysis?.investorScores?.combinedScore ?? null,
    halanScore: row.analysis?.investorScores?.rows?.find((r) => r.id === "monika-halan")?.score ?? null,
    riskMetrics: row.analysis?.riskMetrics
      ? {
          volPct: row.analysis.riskMetrics.volPct ?? null,
          sharpe: row.analysis.riskMetrics.sharpe ?? null,
          sortino: row.analysis.riskMetrics.sortino ?? null,
          betaPct: row.analysis.riskMetrics.betaPct ?? null,
          alphaPct: row.analysis.riskMetrics.alphaPct ?? null,
          maxDrawdownPct: row.analysis.riskMetrics.maxDrawdownPct ?? null,
          monthsUnderwater: row.analysis.riskMetrics.monthsUnderwater ?? null,
        }
      : null,
    holdingsCount: row.holdingsCount,
    pillars: row.analysis?.pillars ?? null,
    holdingsQuality: row.analysis?.holdingsQuality ?? null,
    outlookLabel: row.analysis?.prediction?.label ?? null,
    sipXirr5yPct: row.returnSiP5yXirrPct ?? null,
  };
}

export async function loadBestFundRows(): Promise<{ rows: DeepFundRow[]; candidates: FundRecommendCandidate[]; shelf: ShelfMedians }> {
  const rows = await loadDeepFundRows();
  return { rows, candidates: rows.map(bestFundCandidateOf), shelf: shelfMediansOf(rows) };
}

export async function loadBestFundCandidates(): Promise<{ rows: DeepFundRow[]; candidates: FundRecommendCandidate[]; shelf: ShelfMedians }> {
  return loadBestFundRows();
}

export function halanFitForRows(rows: DeepFundRow[], shelf: ShelfMedians): FundHalanFit[] {
  return rows.map((row) => {
    const read = readHalanFund(row, shelf);
    return {
      verdict: read.signal.verdict,
      scorePct: read.signal.scorePct,
      cells: read.fit.cells.filter((c) => c.fit === "STRONG" || c.fit === "FIT").map((c) => `${c.cell}`),
      hardFails: read.fit.hardFails,
      cite: "the two-book Halan rulebook engine (MH-163 · MH-182 · MH-208 · MH-209 · MH-272)",
    } satisfies FundHalanFit;
  });
}
