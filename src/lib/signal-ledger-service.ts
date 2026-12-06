import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { istDateKey } from "@/lib/market-data/market-indicators";
import { tripleBarrierLabels } from "@/lib/engine/triple-barrier";
import { mulberry32 } from "@/lib/engine/monte-carlo-bands";
import type { AiSignalConfirmation } from "@/lib/engine/ai-signal-confirmation";

export type SignalKind = "EXIT" | "SWING" | "PAIR" | "INVEST" | "SHORT_TERM" | "MUTUAL_FUND" | "AI_CONFIRM";

export interface ExitSignalLedgerItem {
  ticker: string;
  verdict: string;
  conviction: string;
  horizonMonths: number | null;
  reasons: string[];
  source: "HOLDING" | "WATCH";
}

export interface SwingLedgerItem {
  ticker: string;
  setup: string;
  quality: string;
  entryLow: number | null;
  entryHigh: number | null;
  stop: number | null;
  target: number | null;
  notes: string[];
  conviction?: "HIGH" | "MEDIUM" | "LOW" | null;
  signal?: "BUY" | "WATCH" | "NONE" | null;
  riskRewardRatio?: number | null;
  trend?: "UP" | "DOWN" | "FLAT" | "UNKNOWN" | null;
  rsi14?: number | null;
  stopPct?: number | null;
  targetPct?: number | null;
  atr?: number | null;
  reasons?: string[] | null;
  volumeConfirm?: { verdict: string; upVolDownVolRatio?: number | null; barsUsed?: number | null; note?: string } | null;
  earningsCollision?: { dateKey: string; daysAway: number; confirmed: boolean; note?: string } | null;
}

export interface PairLedgerItem {
  leaderTicker: string;
  laggingTicker: string;
  sector: string;
  hedgeRatio: number | null;
  spreadZ: number | null;
  halfLifeDays: number | null;
  entryNote: string;
}

export interface ShortTermLedgerItem {
  ticker: string;
  aiSignal: "BUY" | "WATCH" | "NONE";
  aiConviction: "HIGH" | "MEDIUM" | "LOW" | null;
  scorePct: number | null;
  situationClassification: string | null;
  deterministicSignal: string;
  situationCount: number;
  flagKinds: string[];
  marginOfSafetyRead: string | null;
  insiderRead: string | null;
  summary: string;
  riskFlags: string[];
  confirmation?: AiSignalConfirmation | null;
}

export interface MutualFundLedgerItem {
  fundId: string;
  schemeName: string;
  aiSignal: "BUY" | "WATCH" | "NONE";
  aiConviction: "HIGH" | "MEDIUM" | "LOW" | null;
  scorePct: number | null;
  cellFitRead: string | null;
  deterministicVerdict: string;
  hardFails: string[];
  summary: string;
  riskFlags: string[];
  confirmation?: AiSignalConfirmation | null;
}

export interface LongTermLedgerItem {
  ticker: string;
  aiSignal: "BUY" | "WATCH" | "NONE";
  aiConviction: "HIGH" | "MEDIUM" | "LOW" | null;
  scorePct: number | null;
  lynchCategoryRead: string | null;
  mukherjeaFilterRead: string | null;
  automatedSignal: string;
  summary: string;
  riskFlags: string[];
  confirmation?: AiSignalConfirmation | null;
}

export async function persistLongTermReads(now: Date, items: LongTermLedgerItem[]): Promise<{ written: number; skipped: number }> {
  let written = 0;
  let skipped = 0;
  for (const it of items) {
    if (it.aiSignal === "NONE") {
      skipped++;
      continue;
    }
    try {
      const w = await persistOne(now, {
        kind: "INVEST",
        strategy: "longterm-ai-rulebook:lynch-mukherjea",
        ticker: it.ticker,
        verdict: `${it.aiSignal}${it.aiConviction != null ? ` (conviction ${it.aiConviction})` : ""}${it.scorePct != null ? ` · rulebook score ${it.scorePct}/100` : ""} · automated ${it.automatedSignal}${it.confirmation != null ? ` · AI ${it.confirmation.action} → ${it.confirmation.finalSignal}` : ""}`,
        confidence: it.aiConviction ?? null,
        evidence: {
          aiSignal: it.aiSignal,
          aiConviction: it.aiConviction,
          scorePct: it.scorePct,
          lynchCategoryRead: it.lynchCategoryRead,
          mukherjeaFilterRead: it.mukherjeaFilterRead,
          automatedSignal: it.automatedSignal,
          riskFlags: it.riskFlags,
          summary: it.summary.slice(0, 800),
          confirmation: it.confirmation ?? null,
          note: "The Lynch + Mukherjea long-term AI rulebook deep read over the deterministic engines (34 Lynch checks + the twin filter + 15 Mukherjea checks + the ranker) — graded vs the NIFTY 50 TRI proxy at 3/6/12 months like every other ledger kind",
        },
      });
      if (w) written++;
      else skipped++;
    } catch (e) {
      console.error(`[signal-ledger] long-term persist failed for ${it.ticker}:`, e instanceof Error ? e.message.slice(0, 120) : e);
      skipped++;
    }
  }
  return { written, skipped };
}

export async function persistShortTermReads(now: Date, items: ShortTermLedgerItem[]): Promise<{ written: number; skipped: number }> {
  let written = 0;
  let skipped = 0;
  for (const it of items) {
    if (it.aiSignal === "NONE") {
      skipped++;
      continue;
    }
    try {
      const w = await persistOne(now, {
        kind: "SHORT_TERM",
        strategy: "greenblatt-special-situations",
        ticker: it.ticker,
        verdict: `${it.aiSignal}${it.situationClassification != null ? ` · ${it.situationClassification}` : ""}${it.aiConviction != null ? ` (conviction ${it.aiConviction})` : ""} · deterministic ${it.deterministicSignal} with ${it.situationCount} stored flag(s)${it.confirmation != null ? ` · AI ${it.confirmation.action} → ${it.confirmation.finalSignal}` : ""}`,
        confidence: it.aiConviction ?? null,
        evidence: {
          aiSignal: it.aiSignal,
          aiConviction: it.aiConviction,
          scorePct: it.scorePct,
          situationClassification: it.situationClassification,
          deterministicSignal: it.deterministicSignal,
          situationCount: it.situationCount,
          flagKinds: it.flagKinds,
          marginOfSafetyRead: it.marginOfSafetyRead,
          insiderRead: it.insiderRead,
          riskFlags: it.riskFlags,
          summary: it.summary.slice(0, 800),
          confirmation: it.confirmation ?? null,
          note: "The Greenblatt special-situations deep read (deterministic value legs + event flags + the three-book AI rulebook) — graded vs the NIFTY 50 TRI proxy at 3/6/12 months like every other ledger kind",
        },
      });
      if (w) written++;
      else skipped++;
    } catch (e) {
      console.error(`[signal-ledger] short-term persist failed for ${it.ticker}:`, e instanceof Error ? e.message.slice(0, 120) : e);
      skipped++;
    }
  }
  return { written, skipped };
}

export interface SignalLedgerStats {
  totals: {
    records: number;
    byKind: Record<string, number>;
    gradedOutcomes: number;
    firstRecordKey: string | null;
    lastRecordKey: string | null;
  };
  performance: Array<{
    strategy: string;
    n: number;
    basisWindow: "12m" | "6m" | "3m" | "none";
    winRatePct: number | null;
    avgRealizedPct: number | null;
    avgExcessPct: number | null;
    avgMfePct: number | null;
    avgMaePct: number | null;
    coinNoisePct: number | null;
  }>;

  contract: {
    graded: number;
    targetRatePct: number | null;
    stopRatePct: number | null;
    timeoutRatePct: number | null;
    avgRMultiple: number | null;
    expectancyR: number | null;

    effectiveN: number;
    clusterExpectancyR: number | null;
    clusterNoiseR: number | null;
    bootstrapLowR: number | null;
    bootstrapHighR: number | null;
    note: string | null;
  };
  byRegime: Array<{ regime: string; n: number; winRatePct: number | null }>;
  confidence: Array<{ bucket: string; n: number; hitRatePct: number | null }>;
  recent: Array<{
    id: string;
    kind: string;
    strategy: string;
    ticker: string;
    generatedAtKey: string;
    verdict: string;
    entryP: number | null;
    stopP: number | null;
    targetP: number | null;
    confidence: string | null;
    regimeLabel: string | null;
    contractResult: string | null;
    contractRMultiple: number | null;
    outcomes: Array<{ windowKey: number; mfePct: number | null; maePct: number | null; realizedPct: number | null; excessVsTriPct: number | null; note: string | null }>;
  }>;
}

export function addMonthsKey(dateKey: string, months: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  if (!y || !m || !d) return dateKey;
  const total = (y * 12 + (m - 1)) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(d, lastDay);
  return `${ny}-${String(nm).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

export function evidenceHash(fields: Record<string, unknown>): string {
  return createHash("sha1").update(JSON.stringify(fields)).digest("hex").slice(0, 20);
}

export function regimeLabelFromReturns(series: number[]): string | null {
  if (series.length < 200) return null;
  const trailing = series.slice(-252);
  const first = trailing[0];
  const last = trailing[trailing.length - 1];
  if (!first || first <= 0) return null;
  const total = (last / first - 1) * 100;
  if (total > 15) return "BULL";
  if (total < -15) return "BEAR";
  return "SIDEWAYS";
}

export interface ExcursionRead {
  mfePct: number | null;
  maePct: number | null;
  realizedPct: number | null;
  entryP: number | null;
  note: string | null;
}

export function excursionsFromSeries(series: Array<{ dateKey: string; price: number }>): ExcursionRead {
  if (series.length === 0) {
    return { mfePct: null, maePct: null, realizedPct: null, entryP: null, note: "no stored price inside the window — ungradable, never guessed" };
  }
  const entry = series[0].price;
  if (!(entry > 0)) {
    return { mfePct: null, maePct: null, realizedPct: null, entryP: null, note: "entry reference price not positive — ungradable" };
  }
  let mfe = 0;
  let mae = 0;
  for (const p of series) {
    const chg = (p.price / entry - 1) * 100;
    if (chg > mfe) mfe = chg;
    if (chg < mae) mae = chg;
  }
  const realized = (series[series.length - 1].price / entry - 1) * 100;
  return { mfePct: mfe, maePct: mae, realizedPct: realized, entryP: entry, note: null };
}

export function windowReturnPct(first: number | null, last: number | null): number | null {
  if (first == null || last == null || !(first > 0)) return null;
  return (last / first - 1) * 100;
}

export const SWING_CONTRACT_MAX_BARS = 8;

export interface SwingContractRead {

  result: "TARGET" | "STOP" | "TIMEOUT" | null;

  bars: number | null;

  rMultiple: number | null;
  note: string;
}

export function swingContractFromSeries(
  entryP: number | null,
  stopP: number | null,
  targetP: number | null,
  postEntryCloses: number[],
): SwingContractRead {
  const refuse = (note: string): SwingContractRead => ({ result: null, bars: null, rMultiple: null, note });
  if (entryP == null || stopP == null || targetP == null) {
    return refuse("signal carried no entry/stop/target levels — the contract is ungradeable (levels-absent is permanent, never guessed)");
  }
  if (!(entryP > 0) || !Number.isFinite(entryP) || !Number.isFinite(stopP) || !Number.isFinite(targetP)) {
    return refuse("entry/stop/target not finite/positive — ungradeable");
  }
  if (!(stopP < entryP && entryP < targetP)) {
    return refuse(`levels not ordered stop < entry < target (stop ${stopP}, entry ${entryP}, target ${targetP}) — the geometry itself is broken, ungradeable`);
  }
  if (postEntryCloses.length < 2) {
    return refuse(`only ${postEntryCloses.length} post-entry close(s) stored — not yet resolvable (honest wait)`);
  }
  const upperPct = (targetP / entryP - 1) * 100;
  const lowerPct = (1 - stopP / entryP) * 100;
  if (!(upperPct > 0) || !(lowerPct > 0)) {
    return refuse("barrier percentages not positive — ungradeable");
  }
  const labels = tripleBarrierLabels([entryP, ...postEntryCloses], {
    upperPct,
    lowerPct,
    horizonBars: SWING_CONTRACT_MAX_BARS,
  });
  const entryLabel = labels[0];
  if (entryLabel == null || entryLabel.label === null) {
    return refuse(`fewer than ${SWING_CONTRACT_MAX_BARS} post-entry closes stored and no barrier closed through — not yet resolvable (honest wait)`);
  }
  const kind = entryLabel.exitKind;
  if (kind === "upper") {
    return { result: "TARGET", bars: entryLabel.barsHeld ?? null, rMultiple: (entryLabel.retPct ?? 0) / lowerPct, note: `target closed through after ${entryLabel.barsHeld ?? "?"} session(s) — the contract's +2R geometry honoured` };
  }
  if (kind === "lower") {
    return { result: "STOP", bars: entryLabel.barsHeld ?? null, rMultiple: (entryLabel.retPct ?? 0) / lowerPct, note: `stop closed through after ${entryLabel.barsHeld ?? "?"} session(s) — the −1R loss the sizing rule priced` };
  }

  return {
    result: "TIMEOUT",
    bars: entryLabel.barsHeld ?? null,
    rMultiple: entryLabel.retPct != null ? entryLabel.retPct / lowerPct : null,
    note: `neither barrier closed through within ${SWING_CONTRACT_MAX_BARS} sessions — the card's own review line (the residual R is the honest mark)`,
  };
}

export interface ContractStatRow {
  ticker: string;
  generatedAtKey: string;
  contractResult: string | null;
  contractRMultiple: number | null;
}

const CONTRACT_CLUSTER_GAP_DAYS = 10;

function daysBetweenKeys(aKey: string, bKey: string): number {
  const a = Date.parse(`${aKey}T00:00:00Z`);
  const b = Date.parse(`${bKey}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return Number.POSITIVE_INFINITY;
  return Math.abs(b - a) / 86_400_000;
}

export function contractClusterStats(rows: ContractStatRow[]): {
  graded: number;
  unresolved: number;
  targetRatePct: number | null;
  stopRatePct: number | null;
  timeoutRatePct: number | null;
  avgRMultiple: number | null;
  expectancyR: number | null;
  effectiveN: number;
  clusterExpectancyR: number | null;
  clusterNoiseR: number | null;
  bootstrapLowR: number | null;
  bootstrapHighR: number | null;
  note: string | null;
} {
  const gradedRows = rows.filter((r) => r.contractResult === "TARGET" || r.contractResult === "STOP" || r.contractResult === "TIMEOUT");
  const unresolvedCount = rows.filter((r) => r.contractResult === "UNRESOLVED").length;
  const n = gradedRows.length;
  if (n === 0) {
    return {
      graded: 0, unresolved: unresolvedCount, targetRatePct: null, stopRatePct: null, timeoutRatePct: null,
      avgRMultiple: null, expectancyR: null, effectiveN: 0, clusterExpectancyR: null,
      clusterNoiseR: null, bootstrapLowR: null, bootstrapHighR: null,
      note: "no resolved contracts yet — the block grades as signals mature",
    };
  }
  const pct = (predicate: (r: ContractStatRow) => boolean): number => (gradedRows.filter(predicate).length / n) * 100;
  const rs = gradedRows.map((r) => r.contractRMultiple).filter((x): x is number => x != null && Number.isFinite(x));
  const mean = (xs: number[]): number | null => (xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length);

  const byTicker = new Map<string, ContractStatRow[]>();
  for (const r of gradedRows) {
    if (!byTicker.has(r.ticker)) byTicker.set(r.ticker, []);
    byTicker.get(r.ticker)!.push(r);
  }
  const clusterMeans: number[] = [];
  for (const [, list] of byTicker) {
    const sorted = [...list].sort((a, b) => (a.generatedAtKey < b.generatedAtKey ? -1 : a.generatedAtKey > b.generatedAtKey ? 1 : 0));
    let current: number[] = [];
    let prevKey: string | null = null;
    const flush = (): void => {
      if (current.length > 0) {
        const m = mean(current);
        if (m != null) clusterMeans.push(m);
        current = [];
      }
    };
    for (const r of sorted) {
      if (prevKey != null && daysBetweenKeys(prevKey, r.generatedAtKey) > CONTRACT_CLUSTER_GAP_DAYS) flush();
      if (r.contractRMultiple != null && Number.isFinite(r.contractRMultiple)) current.push(r.contractRMultiple);
      prevKey = r.generatedAtKey;
    }
    flush();
  }
  const effN = clusterMeans.length;
  const clusterExpectancy = mean(clusterMeans);
  const clusterNoise =
    effN >= 2 && clusterMeans.length === effN
      ? (() => {
          const m = clusterExpectancy ?? 0;
          const varr = clusterMeans.reduce((a, x) => a + (x - m) ** 2, 0) / (effN - 1);
          return 1.96 * Math.sqrt(varr / effN);
        })()
      : null;

  let low: number | null = null;
  let high: number | null = null;
  if (effN >= 2) {
    const rng = mulberry32(20261107);
    const means: number[] = [];
    for (let b = 0; b < 500; b++) {
      let sum = 0;
      for (let i = 0; i < effN; i++) {
        sum += clusterMeans[Math.floor(rng() * effN) % effN];
      }
      means.push(sum / effN);
    }
    means.sort((a, b) => a - b);
    low = means[Math.floor(0.05 * means.length)] ?? null;
    high = means[Math.ceil(0.95 * means.length) - 1] ?? null;
  }

  return {
    graded: n,
    unresolved: unresolvedCount,
    targetRatePct: pct((r) => r.contractResult === "TARGET"),
    stopRatePct: pct((r) => r.contractResult === "STOP"),
    timeoutRatePct: pct((r) => r.contractResult === "TIMEOUT"),
    avgRMultiple: mean(rs),
    expectancyR: mean(rs),
    effectiveN: effN,
    clusterExpectancyR: clusterExpectancy,
    clusterNoiseR: clusterNoise,
    bootstrapLowR: low,
    bootstrapHighR: high,
    note:
      effN < n
        ? `${n} graded signal(s) collapse into ${effN} independent episode(s) (same-ticker entries within ${CONTRACT_CLUSTER_GAP_DAYS} days count ONCE) — the honest statistics sit at the effective n`
        : null,
  };
}

let regimeMemo: { at: number; label: string | null } | null = null;

async function currentRegimeLabel(): Promise<string | null> {
  if (regimeMemo && Date.now() - regimeMemo.at < 3_600_000) return regimeMemo.label;
  let label: string | null = null;
  try {

    const tri = (
      await db.benchmarkRow.findMany({
        where: { symbol: "NIFTY_50_TRI" },
        orderBy: { dateKey: "desc" },
        take: 800,
        select: { close: true },
      })
    ).reverse();
    label = regimeLabelFromReturns(tri.map((r) => r.close));
    if (label == null) {
      const bees = (
        await db.stockPricePoint.findMany({
          where: { ticker: "NIFTYBEES" },
          orderBy: { dateKey: "desc" },
          take: 800,
          select: { adjustedClose: true, close: true },
        })
      ).reverse();
      label = regimeLabelFromReturns(bees.map((r) => (r.adjustedClose ?? r.close)));
    }
  } catch {
    label = null;
  }
  regimeMemo = { at: Date.now(), label };
  return label;
}

interface PersistCore {
  kind: SignalKind;
  strategy: string;
  ticker: string;
  verdict: string;
  entryP?: number | null;
  stopP?: number | null;
  targetP?: number | null;
  confidence?: string | null;
  evidence: Record<string, unknown>;
}

async function persistOne(now: Date, core: PersistCore): Promise<boolean> {
  const dateKey = istDateKey(now);
  const hash = evidenceHash({
    kind: core.kind,
    strategy: core.strategy,
    ticker: core.ticker,
    verdict: core.verdict,
    entry: core.entryP ?? null,
    stop: core.stopP ?? null,
    target: core.targetP ?? null,
    confidence: core.confidence ?? null,
    evidence: core.evidence,
  });

  const existing = await db.signalRecord.findFirst({
    where: { kind: core.kind, ticker: core.ticker, generatedAtKey: dateKey, evidenceHash: hash },
    select: { id: true },
  });
  if (existing) return false;
  const regime = await currentRegimeLabel();
  try {
    await db.signalRecord.create({
      data: {
        kind: core.kind,
        strategy: core.strategy,
        ticker: core.ticker,
        generatedAtKey: dateKey,
        evidenceHash: hash,
        verdict: core.verdict,
        entryP: core.entryP ?? null,
        stopP: core.stopP ?? null,
        targetP: core.targetP ?? null,
        confidence: core.confidence ?? null,
        regimeLabel: regime,
        evidenceJson: JSON.stringify({ ...core.evidence, regimeAtGeneration: regime }),
      },
    });
  } catch (e) {
    if (
      e != null &&
      typeof e === "object" &&
      "code" in e &&
      (e as { code?: string }).code === "P2002"
    ) {
      return false;
    }
    throw e;
  }
  return true;
}

export async function persistExitSignalReads(now: Date, items: ExitSignalLedgerItem[]): Promise<{ written: number; skipped: number }> {
  let written = 0;
  let skipped = 0;
  for (const it of items) {
    try {
      const w = await persistOne(now, {
        kind: "EXIT",
        strategy: `exit-signals:${it.source.toLowerCase()}`,
        ticker: it.ticker,
        verdict: it.verdict,
        confidence: it.conviction,
        evidence: { conviction: it.conviction, horizonMonths: it.horizonMonths, reasons: it.reasons, source: it.source },
      });
      if (w) written++;
      else skipped++;
    } catch (e) {
      console.error(`[signal-ledger] exit persist failed for ${it.ticker}:`, e instanceof Error ? e.message.slice(0, 120) : e);
      skipped++;
    }
  }
  return { written, skipped };
}

export interface AiConfirmationLedgerItem {
  ticker: string;
  module: "SWING" | "SHORT_TERM" | "MUTUAL_FUND" | "LONG_TERM";
  confirmation: AiSignalConfirmation;
  aiScorePct: number | null;
  summary: string;
}

export async function persistMutualFundReads(now: Date, items: MutualFundLedgerItem[]): Promise<{ written: number; skipped: number }> {
  let written = 0;
  let skipped = 0;
  for (const it of items) {
    if (it.aiSignal === "NONE") {
      skipped++;
      continue;
    }
    try {
      const w = await persistOne(now, {
        kind: "MUTUAL_FUND",
        strategy: "halan-money-box",
        ticker: it.schemeName.slice(0, 120),
        verdict: `${it.aiSignal}${it.cellFitRead != null ? ` · ${it.cellFitRead.slice(0, 120)}` : ""}${it.aiConviction != null ? ` (conviction ${it.aiConviction})` : ""} · deterministic ${it.deterministicVerdict}${it.hardFails.length > 0 ? ` (hard fails: ${it.hardFails.join(",")})` : ""}${it.confirmation != null ? ` · AI ${it.confirmation.action} → ${it.confirmation.finalSignal}` : ""}`,
        confidence: it.aiConviction ?? null,
        evidence: {
          module: "MUTUAL_FUND",
          fundId: it.fundId,
          schemeName: it.schemeName,
          aiSignal: it.aiSignal,
          aiConviction: it.aiConviction,
          scorePct: it.scorePct,
          cellFitRead: it.cellFitRead,
          deterministicVerdict: it.deterministicVerdict,
          hardFails: it.hardFails,
          riskFlags: it.riskFlags,
          summary: it.summary.slice(0, 800),
          confirmation: it.confirmation ?? null,
          note: "The Halan two-book money-box deep read (deterministic fit legs + cell map + the 485-item AI rulebook) — graded vs the NIFTY 50 TRI proxy at 3/6/12 months like every other ledger kind",
        },
      });
      if (w) written++;
      else skipped++;
    } catch (e) {
      console.error(`[signal-ledger] mutual-fund persist failed for ${it.schemeName.slice(0, 60)}:`, e instanceof Error ? e.message.slice(0, 120) : e);
      skipped++;
    }
  }
  return { written, skipped };
}

export async function persistAiConfirmations(now: Date, items: AiConfirmationLedgerItem[]): Promise<{ written: number; skipped: number }> {
  let written = 0;
  let skipped = 0;
  for (const it of items) {
    if (it.confirmation.action === "ABSTAIN") {
      skipped++;
      continue;
    }
    try {
      const w = await persistOne(now, {
        kind: "AI_CONFIRM",
        strategy:
          it.module === "SWING"
            ? "swing-ai-confirmation:minervini"
            : it.module === "SHORT_TERM"
              ? "shortterm-ai-confirmation:greenblatt"
              : it.module === "LONG_TERM"
                ? "longterm-ai-confirmation:lynch-mukherjea"
                : "mutualfund-ai-confirmation:halan",
        ticker: it.ticker,
        verdict: `AI ${it.confirmation.action} over the automated ${it.confirmation.automatedSignal} → ${it.confirmation.finalSignal}`,
        confidence: it.confirmation.conviction ?? null,
        evidence: {
          module: it.module,
          action: it.confirmation.action,
          automatedSignal: it.confirmation.automatedSignal,
          aiSignal: it.confirmation.aiSignal,
          finalSignal: it.confirmation.finalSignal,
          ruleIds: it.confirmation.ruleIds,
          aiScorePct: it.aiScorePct,
          reason: it.confirmation.reason,
          summary: it.summary.slice(0, 800),
          note: "The AI confirmation layer — the rulebook engine re-reads every automated buy/sell/stoploss signal and confirms or updates it with its reasons (graded vs the NIFTY 50 TRI proxy at 3/6/12 months like every other ledger kind)",
        },
      });
      if (w) written++;
      else skipped++;
    } catch (e) {
      console.error(`[signal-ledger] ai-confirmation persist failed for ${it.ticker}:`, e instanceof Error ? e.message.slice(0, 120) : e);
      skipped++;
    }
  }
  return { written, skipped };
}

export async function persistSwingBoardReads(now: Date, board: SwingLedgerItem[]): Promise<{ written: number; skipped: number }> {
  let written = 0;
  let skipped = 0;
  for (const s of board) {
    try {
      const w = await persistOne(now, {
        kind: "SWING",
        strategy: "swing-setup",
        ticker: s.ticker,
        verdict: `${s.setup} (quality ${s.quality}${s.conviction ? `, conviction ${s.conviction}` : ""}${s.signal ? `, ${s.signal}` : ""})`,
        entryP: s.entryLow != null && s.entryHigh != null ? (s.entryLow + s.entryHigh) / 2 : (s.entryLow ?? s.entryHigh ?? null),
        stopP: s.stop,
        targetP: s.target,
        confidence: s.conviction ?? null,
        evidence: {
          setup: s.setup,
          quality: s.quality,
          entryLow: s.entryLow,
          entryHigh: s.entryHigh,
          stop: s.stop,
          target: s.target,
          notes: s.notes,
          conviction: s.conviction ?? null,
          signal: s.signal ?? null,
          riskRewardRatio: s.riskRewardRatio ?? null,
          trend: s.trend ?? null,
          rsi14: s.rsi14 ?? null,
          stopPct: s.stopPct ?? null,
          targetPct: s.targetPct ?? null,
          atr: s.atr ?? null,
          reasons: s.reasons ?? null,
          volumeConfirm: s.volumeConfirm ?? null,
          earningsCollision: s.earningsCollision ?? null,
        },
      });
      if (w) written++;
      else skipped++;
    } catch (e) {
      console.error(`[signal-ledger] swing persist failed for ${s.ticker}:`, e instanceof Error ? e.message.slice(0, 120) : e);
      skipped++;
    }
  }
  return { written, skipped };
}

export async function persistPairsReads(now: Date, top: PairLedgerItem[]): Promise<{ written: number; skipped: number }> {
  let written = 0;
  let skipped = 0;
  for (const p of top) {
    try {
      const w = await persistOne(now, {
        kind: "PAIR",
        strategy: "pairs",
        ticker: p.laggingTicker,
        verdict: `LAGGING vs ${p.leaderTicker} (z ${p.spreadZ != null ? p.spreadZ.toFixed(2) : "?"})`,
        confidence: p.spreadZ != null && Math.abs(p.spreadZ) >= 2 ? "HIGH" : "MEDIUM",
        evidence: { leader: p.leaderTicker, lagging: p.laggingTicker, sector: p.sector, hedgeRatio: p.hedgeRatio, spreadZ: p.spreadZ, halfLifeDays: p.halfLifeDays, entryNote: p.entryNote },
      });
      if (w) written++;
      else skipped++;
    } catch (e) {
      console.error(`[signal-ledger] pairs persist failed for ${p.laggingTicker}:`, e instanceof Error ? e.message.slice(0, 120) : e);
      skipped++;
    }
  }
  return { written, skipped };
}

const OUTCOME_WINDOWS = [3, 6, 12] as const;

export interface InvestLedgerItem {
  ticker: string;
  listName: string;
  rank: number;
  score: number | null;
  strictModesPassed: string[];
  gated: boolean;
  listReason: string;
}

export async function persistInvestReads(now: Date, items: InvestLedgerItem[]): Promise<{ written: number; skipped: number }> {
  let written = 0;
  let skipped = 0;
  for (const it of items) {
    try {
      const w = await persistOne(now, {
        kind: "INVEST",
        strategy: `best-stocks:${it.listName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`,
        ticker: it.ticker,
        verdict: `rank #${it.rank} on ${it.listName}${it.score != null ? ` (score ${it.score})` : ""}${it.gated ? " · GATED" : ""}${it.strictModesPassed.length ? ` · modes: ${it.strictModesPassed.join(", ")}` : ""}`,
        confidence: it.gated ? "LOW" : it.rank <= 3 ? "HIGH" : "MEDIUM",
        evidence: {
          listName: it.listName,
          rank: it.rank,
          score: it.score,
          strictModesPassed: it.strictModesPassed,
          gated: it.gated,
          listReason: it.listReason,
          note: "Long-term list membership — graded vs the NIFTY 50 TRI proxy at 3/6/12 months like every other ledger kind (an investing-signal blind spot closed with the Part-1 audit)",
        },
      });
      if (w) written++;
      else skipped++;
    } catch (e) {
      console.error(`[signal-ledger] invest persist failed for ${it.ticker}:`, e instanceof Error ? e.message.slice(0, 120) : e);
      skipped++;
    }
  }
  return { written, skipped };
}

async function adjSeriesBetween(ticker: string, fromKey: string, toKey: string): Promise<Array<{ dateKey: string; price: number }>> {
  const rows = await db.stockPricePoint.findMany({
    where: { ticker, dateKey: { gte: fromKey, lte: toKey } },
    orderBy: { dateKey: "asc" },
    select: { dateKey: true, close: true, adjustedClose: true },
  });
  return rows
    .map((r) => ({ dateKey: r.dateKey, price: r.adjustedClose ?? r.close }))
    .filter((p) => Number.isFinite(p.price) && p.price > 0);
}

export async function gradeDueSignalOutcomes(now: Date): Promise<{ graded: number; pending: number; signalsSeen: number; contractsGraded: number }> {
  const todayKey = istDateKey(now);
  const records = await db.signalRecord.findMany({
    where: { outcomes: { none: {} } },
    take: 500,
    orderBy: { createdAt: "asc" },
    include: { outcomes: { select: { windowKey: true } } },
  });
  let graded = 0;
  let pending = 0;
  let seen = 0;
  for (const rec of records) {

    seen++;
    const have = new Set(rec.outcomes.map((o) => o.windowKey));
    for (const w of OUTCOME_WINDOWS) {
      if (have.has(w)) continue;
      const endKey = addMonthsKey(rec.generatedAtKey, w);
      if (todayKey < endKey) {
        pending++;
        continue;
      }
      try {
        const series = await adjSeriesBetween(rec.ticker, rec.generatedAtKey, endKey);
        const ex = excursionsFromSeries(series);

        let excess: number | null = null;
        const tri = await db.benchmarkRow.findMany({
          where: { symbol: "NIFTY_50_TRI", dateKey: { gte: rec.generatedAtKey, lte: endKey } },
          orderBy: { dateKey: "asc" },
          select: { close: true },
        });
        const triRet = tri.length >= 2 ? windowReturnPct(tri[0].close, tri[tri.length - 1].close) : null;
        if (ex.realizedPct != null && triRet != null) excess = ex.realizedPct - triRet;
        await db.signalOutcome.create({
          data: {
            signalId: rec.id,
            windowKey: w,
            mfePct: ex.mfePct,
            maePct: ex.maePct,
            realizedPct: ex.realizedPct,
            excessVsTriPct: excess,
            gradedAtKey: todayKey,
            note: ex.note ?? (tri.length < 2 && ex.realizedPct != null ? "excess null — no stored TRI rows in the window (proxy gap, named)" : null),
          },
        });
        graded++;
      } catch (e) {
        console.error(`[signal-ledger] grade failed for ${rec.ticker} ${rec.strategy} +${w}m:`, e instanceof Error ? e.message.slice(0, 120) : e);
        pending++;
      }
    }
  }

  const partialSeenIds = new Set<string>();
  for (const w of OUTCOME_WINDOWS) {
    const partial = await db.signalRecord.findMany({
      where: { outcomes: { none: { windowKey: w } } },
      take: 500,
      orderBy: { createdAt: "asc" },
      include: { outcomes: { select: { windowKey: true } } },
    });
    for (const rec of partial) {
      partialSeenIds.add(rec.id);
      const have = new Set(rec.outcomes.map((o) => o.windowKey));
      if (have.has(w)) continue;
      const endKey = addMonthsKey(rec.generatedAtKey, w);
      if (todayKey < endKey) {
        pending++;
        continue;
      }
      try {
        const series = await adjSeriesBetween(rec.ticker, rec.generatedAtKey, endKey);
        const ex = excursionsFromSeries(series);
        let excess: number | null = null;
        const tri = await db.benchmarkRow.findMany({
          where: { symbol: "NIFTY_50_TRI", dateKey: { gte: rec.generatedAtKey, lte: endKey } },
          orderBy: { dateKey: "asc" },
          select: { close: true },
        });
        const triRet = tri.length >= 2 ? windowReturnPct(tri[0].close, tri[tri.length - 1].close) : null;
        if (ex.realizedPct != null && triRet != null) excess = ex.realizedPct - triRet;
        await db.signalOutcome.create({
          data: {
            signalId: rec.id,
            windowKey: w,
            mfePct: ex.mfePct,
            maePct: ex.maePct,
            realizedPct: ex.realizedPct,
            excessVsTriPct: excess,
            gradedAtKey: todayKey,
            note: ex.note ?? (tri.length < 2 && ex.realizedPct != null ? "excess null — no stored TRI rows in the window (proxy gap, named)" : null),
          },
        });
        graded++;
      } catch {
        pending++;
      }
    }
  }

  const contractsGraded = await gradeDueSignalContracts(now);
  return { graded, pending, signalsSeen: seen + partialSeenIds.size, contractsGraded };
}

async function gradeDueSignalContracts(now: Date): Promise<number> {
  const todayKey = istDateKey(now);
  const candidates = await db.signalRecord.findMany({
    where: { contractResult: null, entryP: { not: null }, stopP: { not: null }, targetP: { not: null } },
    take: 500,
    orderBy: { createdAt: "asc" },
    select: { id: true, ticker: true, generatedAtKey: true, entryP: true, stopP: true, targetP: true },
  });
  let contracts = 0;
  for (const rec of candidates) {
    try {
      const endMs = Date.parse(`${rec.generatedAtKey}T00:00:00Z`) + 30 * 86_400_000;
      const endKey = new Date(endMs).toISOString().slice(0, 10);
      const series = await adjSeriesBetween(rec.ticker, rec.generatedAtKey, endKey);
      const postCloses = series.slice(1).map((p) => p.price);
      const read = swingContractFromSeries(rec.entryP, rec.stopP, rec.targetP, postCloses);
      if (read.result == null) {
        const windowClosedWithGrace = now.getTime() - endMs > 14 * 86_400_000;
        if (windowClosedWithGrace) {
          await db.signalRecord.update({
            where: { id: rec.id },
            data: {
              contractResult: "UNRESOLVED",
              contractBars: null,
              contractRMultiple: null,
              contractGradedAtKey: todayKey,
            },
          });
          contracts++;
        }
        continue;
      }
      await db.signalRecord.update({
        where: { id: rec.id },
        data: {
          contractResult: read.result,
          contractBars: read.bars,
          contractRMultiple: read.rMultiple,
          contractGradedAtKey: todayKey,
        },
      });
      contracts++;
    } catch (e) {
      console.error(`[signal-ledger] contract grade failed for ${rec.ticker}:`, e instanceof Error ? e.message.slice(0, 120) : e);
    }
  }
  return contracts;
}

function avg(xs: number[]): number | null {
  if (xs.length === 0) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export async function signalLedgerStats(limit = 50): Promise<SignalLedgerStats> {
  const empty: SignalLedgerStats = {
    totals: { records: 0, byKind: {}, gradedOutcomes: 0, firstRecordKey: null, lastRecordKey: null },
    performance: [],
    contract: {
      graded: 0, targetRatePct: null, stopRatePct: null, timeoutRatePct: null, avgRMultiple: null,
      expectancyR: null, effectiveN: 0, clusterExpectancyR: null, clusterNoiseR: null,
      bootstrapLowR: null, bootstrapHighR: null,
      note: "no resolved contracts yet — the block grades as signals mature",
    },
    byRegime: [],
    confidence: [],
    recent: [],
  };
  try {
    const records = await db.signalRecord.findMany({
      orderBy: { createdAt: "desc" },
      take: 1000,
      include: { outcomes: true },
    });
    if (records.length === 0) return empty;
    const byKind: Record<string, number> = {};
    for (const r of records) byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
    const sortedKeys = [...records].map((r) => r.generatedAtKey).sort();

    const strategies = [...new Set(records.map((r) => r.strategy))];
    const performance: SignalLedgerStats["performance"] = [];
    for (const strat of strategies) {
      const rows = records.filter((r) => r.strategy === strat);
      const bestWindow = (w: 12 | 6 | 3): { n: number; win: number[]; real: number[]; exc: number[]; mfe: number[]; mae: number[] } => {
        const win: number[] = [];
        const real: number[] = [];
        const exc: number[] = [];
        const mfe: number[] = [];
        const mae: number[] = [];
        for (const r of rows) {
          const o = r.outcomes.find((x) => x.windowKey === w);
          if (o == null || o.realizedPct == null) continue;
          real.push(o.realizedPct);
          if (o.realizedPct > 0) win.push(1);
          if (o.excessVsTriPct != null) exc.push(o.excessVsTriPct);
          if (o.mfePct != null) mfe.push(o.mfePct);
          if (o.maePct != null) mae.push(o.maePct);
        }
        return { n: real.length, win: win.map(Number), real, exc, mfe, mae };
      };
      let b = bestWindow(12);
      let basis: "12m" | "6m" | "3m" = "12m";
      if (b.n === 0) {
        b = bestWindow(6);
        basis = "6m";
      }
      if (b.n === 0) {
        b = bestWindow(3);
        basis = "3m";
      }
      if (b.n === 0) {
        performance.push({ strategy: strat, n: 0, basisWindow: "none", winRatePct: null, avgRealizedPct: null, avgExcessPct: null, avgMfePct: null, avgMaePct: null, coinNoisePct: null });
        continue;
      }
      performance.push({
        strategy: strat,
        n: b.n,
        basisWindow: basis,
        winRatePct: (b.win.length / b.n) * 100,
        avgRealizedPct: avg(b.real),
        avgExcessPct: avg(b.exc),
        avgMfePct: avg(b.mfe),
        avgMaePct: avg(b.mae),
        coinNoisePct: 1.96 * Math.sqrt(0.25 / b.n) * 100,
      });
    }

    const regimes = [...new Set(records.map((r) => r.regimeLabel).filter((x): x is string => x != null))];
    const byRegime: SignalLedgerStats["byRegime"] = regimes.map((reg) => {
      const rows = records.filter((r) => r.regimeLabel === reg);
      let real: number[] = [];
      for (const w of [12, 6, 3] as const) {
        real = rows
          .map((r) => r.outcomes.find((o) => o.windowKey === w)?.realizedPct ?? null)
          .filter((x): x is number => x != null);
        if (real.length > 0) break;
      }
      return { regime: reg, n: real.length, winRatePct: real.length > 0 ? (real.filter((x) => x > 0).length / real.length) * 100 : null };
    });

    const buckets = [...new Set(records.map((r) => r.confidence).filter((x): x is string => x != null))];
    const confidence: SignalLedgerStats["confidence"] = buckets.map((bucket) => {
      const rows = records.filter((r) => r.confidence === bucket);
      let real: number[] = [];
      for (const w of [12, 6, 3] as const) {
        real = rows
          .map((r) => r.outcomes.find((o) => o.windowKey === w)?.realizedPct ?? null)
          .filter((x): x is number => x != null);
        if (real.length > 0) break;
      }
      return { bucket, n: real.length, hitRatePct: real.length > 0 ? (real.filter((x) => x > 0).length / real.length) * 100 : null };
    });

    let gradedOutcomes = 0;
    for (const r of records) gradedOutcomes += r.outcomes.length;

    const contract = contractClusterStats(
      records.map((r) => ({
        ticker: r.ticker,
        generatedAtKey: r.generatedAtKey,
        contractResult: r.contractResult,
        contractRMultiple: r.contractRMultiple,
      })),
    );

    const recent = records.slice(0, limit).map((r) => ({
      id: r.id,
      kind: r.kind,
      strategy: r.strategy,
      ticker: r.ticker,
      generatedAtKey: r.generatedAtKey,
      verdict: r.verdict,
      entryP: r.entryP,
      stopP: r.stopP,
      targetP: r.targetP,
      confidence: r.confidence,
      regimeLabel: r.regimeLabel,
      contractResult: r.contractResult,
      contractRMultiple: r.contractRMultiple,
      outcomes: r.outcomes
        .slice()
        .sort((a, b) => a.windowKey - b.windowKey)
        .map((o) => ({ windowKey: o.windowKey, mfePct: o.mfePct, maePct: o.maePct, realizedPct: o.realizedPct, excessVsTriPct: o.excessVsTriPct, note: o.note })),
    }));

    return {
      totals: {
        records: records.length,
        byKind,
        gradedOutcomes,
        firstRecordKey: sortedKeys[0] ?? null,
        lastRecordKey: sortedKeys[sortedKeys.length - 1] ?? null,
      },
      performance,
      contract,
      byRegime,
      confidence,
      recent,
    };
  } catch (e) {
    console.error("[signal-ledger] stats failed:", e instanceof Error ? e.message.slice(0, 160) : e);
    return empty;
  }
}
