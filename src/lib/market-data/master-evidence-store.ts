import { db } from "@/lib/db";
import {
  MASTER_EVIDENCE_SETTING_KEY,
  MASTER_RULE_ID_BY_COLUMN,
  SCORE_EVIDENCE_MIN_ROWS,
  SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT,
  computeScoreEvidence,
  deriveMasterEvidenceStore,
  type MasterEvidenceStore,
  type ScoreEvidenceResult,
} from "@/lib/engine/score-ic-spreads";
import {
  MASTER_OVERLAP_MIN_CO_SCORED,
  calibrateConsensusPrior,
  masterEvidenceFactor,
  type ConsensusPriorInput,
  type ConsensusPriorPair,
  type MasterCorrelationInput,
} from "@/lib/engine/investor-rules";

import { pearsonCorrelation } from "@/lib/engine/bayesian-updates";

import { bootDeferNote, bootGraceRemainingMs, BOOT_STAGGER_MS } from "@/lib/boot-grace";
import { istDateKey } from "@/lib/market-data/market-indicators";

const DAY_MS = 86_400_000;
const MONTH_MS = 30.44 * DAY_MS;

const MASTER_EVIDENCE_READ_CAP = 2000;

const CLOSE_TOLERANCE_DAYS = 45;

const MASTER_COLUMNS: Array<{ key: string; label: string; ruleId: string }> = [
  { key: "lynchScore", label: "Peter Lynch", ruleId: MASTER_RULE_ID_BY_COLUMN.lynchScore },
  { key: "mukherjeaScore", label: "Saurabh Mukherjea", ruleId: MASTER_RULE_ID_BY_COLUMN.mukherjeaScore },
  { key: "greenblattScore", label: "Joel Greenblatt (Magic Formula)", ruleId: MASTER_RULE_ID_BY_COLUMN.greenblattScore },
];

const HORIZONS: Array<{ months: 6 | 12; label: string }> = [
  { months: 6, label: "6m" },
  { months: 12, label: "12m" },
];

interface SnapshotRow {
  ticker: string;
  dateKey: string;
  lynchScore: number | null;
  mukherjeaScore: number | null;
  greenblattScore: number | null;
  mastersConsensus: number | null;
}

const dateKeyOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

async function loadClosesByTicker(
  tickers: string[],
  earliestKey: string,
): Promise<Map<string, Array<{ dateKey: string; close: number }>>> {
  const closesByTicker = new Map<string, Array<{ dateKey: string; close: number }>>();
  for (const ticker of tickers) {
    try {
      const pts = await db.stockPricePoint.findMany({
        where: { ticker, dateKey: { gte: dateKeyOf(Date.parse(`${earliestKey}T00:00:00Z`) - CLOSE_TOLERANCE_DAYS * DAY_MS) } },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true },
      });
      closesByTicker.set(ticker, pts.map((p) => ({ dateKey: p.dateKey, close: p.close })));
    } catch {
      closesByTicker.set(ticker, []);
    }
  }
  return closesByTicker;
}

export function resolveForwardReturn(
  closes: Array<{ dateKey: string; close: number }>,
  dateKey: string,
  months: number,
): number | null {
  const baseMs = Date.parse(`${dateKey}T00:00:00Z`);
  const baseDeadline = baseMs - CLOSE_TOLERANCE_DAYS * DAY_MS;
  let base: number | null = null;
  for (const p of closes) {
    if (p.dateKey > dateKey) break;
    if (Date.parse(`${p.dateKey}T00:00:00Z`) < baseDeadline) continue;
    base = p.close;
  }
  if (base === null || base <= 0) return null;
  const targetKey = dateKeyOf(baseMs + months * MONTH_MS);
  const targetDeadline = dateKeyOf(baseMs + months * MONTH_MS + CLOSE_TOLERANCE_DAYS * DAY_MS);
  for (const p of closes) {
    if (p.dateKey < targetKey) continue;
    if (p.dateKey > targetDeadline) return null;
    return (p.close / base - 1) * 100;
  }
  return null;
}

export function buildScoreEvidenceByHorizon(
  rows: ReadonlyArray<{ ticker: string; dateKey: string }>,
  forwardByHorizon: ReadonlyMap<string, ReadonlyMap<string, number | null>>,
  horizons: ReadonlyArray<{ label: string }>,
  scoreKey: string,
): Record<string, ScoreEvidenceResult | null> {
  const out: Record<string, ScoreEvidenceResult | null> = {};
  for (const h of horizons) {
    const forward = forwardByHorizon.get(h.label);
    const joined = rows.map((r) => {
      const cell = (r as unknown as Record<string, unknown>)[scoreKey];
      return {
        ticker: r.ticker,
        dateKey: r.dateKey,
        score: typeof cell === "number" ? cell : null,
        forwardReturnPct: (forward?.get(`${r.ticker}|${r.dateKey}`) ?? null) as number | null,
      };
    });
    out[h.label] = computeScoreEvidence(joined);
  }
  return out;
}

export interface MasterEvidenceStudy {
  perMaster: Array<{ master: string; label: string; ruleId: string | null; evidence: Record<string, ScoreEvidenceResult | null> }>;
  consensus: Record<string, ScoreEvidenceResult | null>;
  read: {
    rowsRead: number;
    matured12mRows: number;
    sixMonthTailRows: number;
    readCap: number;
    distinctTickers: number;
    capped: boolean;
    note: string;
  };
  caveats: string[];
}

async function computeMasterEvidenceStudy(nowMs: number = Date.now()): Promise<MasterEvidenceStudy> {

  const twelveCutoff = dateKeyOf(nowMs - (12 * MONTH_MS + CLOSE_TOLERANCE_DAYS * DAY_MS));
  const sixCutoff = dateKeyOf(nowMs - (6 * MONTH_MS + CLOSE_TOLERANCE_DAYS * DAY_MS));

  const matured12m = (await db.scoreSnapshotRow.findMany({
    where: { dateKey: { lte: twelveCutoff } },
    orderBy: [{ dateKey: "desc" }, { ticker: "asc" }],
    take: MASTER_EVIDENCE_READ_CAP,
  })) as SnapshotRow[];
  const sixTail = (await db.scoreSnapshotRow.findMany({
    where: { dateKey: { gt: twelveCutoff, lte: sixCutoff } },
    orderBy: [{ dateKey: "desc" }, { ticker: "asc" }],
    take: MASTER_EVIDENCE_READ_CAP,
  })) as SnapshotRow[];
  const rows: SnapshotRow[] = [...matured12m, ...sixTail];

  const tickers = [...new Set(rows.map((r) => r.ticker))];
  const earliestKey = rows.reduce((min, r) => (r.dateKey < min ? r.dateKey : min), "9999-12-31");
  const closesByTicker = await loadClosesByTicker(tickers, earliestKey);

  const forwardByHorizon = new Map<string, Map<string, number | null>>();
  for (const h of HORIZONS) {
    const perRow = new Map<string, number | null>();
    const horizonCutoffMs = nowMs - (h.months * MONTH_MS + CLOSE_TOLERANCE_DAYS * DAY_MS);
    for (const r of rows) {
      if (Date.parse(`${r.dateKey}T00:00:00Z`) > horizonCutoffMs) {
        perRow.set(`${r.ticker}|${r.dateKey}`, null);
        continue;
      }
      perRow.set(`${r.ticker}|${r.dateKey}`, resolveForwardReturn(closesByTicker.get(r.ticker) ?? [], r.dateKey, h.months));
    }
    forwardByHorizon.set(h.label, perRow);
  }

  const buildEvidence = (scoreKey: keyof SnapshotRow): Record<string, ScoreEvidenceResult | null> =>
    buildScoreEvidenceByHorizon(rows, forwardByHorizon, HORIZONS, scoreKey as string);

  const perMaster = MASTER_COLUMNS.map((m) => ({
    master: m.key,
    label: m.label,
    ruleId: m.ruleId,
    evidence: buildEvidence(m.key as keyof SnapshotRow),
  }));
  const consensus = buildEvidence("mastersConsensus");

  const capped = matured12m.length >= MASTER_EVIDENCE_READ_CAP || sixTail.length >= MASTER_EVIDENCE_READ_CAP;
  return {
    perMaster,
    consensus,
    read: {
      rowsRead: rows.length,
      matured12mRows: matured12m.length,
      sixMonthTailRows: sixTail.length,
      readCap: MASTER_EVIDENCE_READ_CAP,
      distinctTickers: tickers.length,
      capped,
      note: capped
        ? `Runaway guard: each maturity window stopped at its newest ${MASTER_EVIDENCE_READ_CAP} rows (guards, never truncations of stored rows) — the 12m-matured book and the 6m-matured tail are read SEPARATELY so a growing store never blinds the calibration.`
        : "Every stored score snapshot with a mature 6-month window was read (the 12m book and the 6m tail under separate guards) — pure local data, nothing fetched.",
    },
    caveats: [
      SCORE_EVIDENCE_SURVIVORSHIP_CAVEAT,
      "the forward returns use the nearest-close rule with a 45-day tolerance on both legs — a return whose close is missing inside the window is null, never guessed",
      `a column needs ≥ ${SCORE_EVIDENCE_MIN_ROWS} usable rows per horizon before any evidence exists (the engine's honesty floor)`,
    ],
  };
}

export interface MasterEvidenceStoredBlock {
  store: MasterEvidenceStore;
  updatedAt: string | null;

  factors: Array<{ ruleId: string; hitRate: number; n: number; factor: number }>;
  note: string;
}

export async function readMasterEvidenceStore(): Promise<MasterEvidenceStoredBlock> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: MASTER_EVIDENCE_SETTING_KEY } });
    if (!row?.value) {
      return { store: {}, updatedAt: null, factors: [], note: "the master-evidence store is empty — the consensus weights ride the rule counts alone (factor 1 for every master)" };
    }
    const parsed = JSON.parse(row.value) as MasterEvidenceStore;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { store: {}, updatedAt: null, factors: [], note: "the master-evidence store was unreadable — treated as empty, never a guess" };
    }
    const store: MasterEvidenceStore = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v === "object" && typeof v.hitRate === "number" && Number.isFinite(v.hitRate) && typeof v.n === "number" && Number.isFinite(v.n)) {
        store[k] = {
          hitRate: v.hitRate,
          n: v.n,
          rankIc: typeof v.rankIc === "number" && Number.isFinite(v.rankIc) ? v.rankIc : 0,
          decileSpreadPct: typeof v.decileSpreadPct === "number" && Number.isFinite(v.decileSpreadPct) ? v.decileSpreadPct : 0,
          horizonMonths: v.horizonMonths === 6 ? 6 : 12,
        };
      }
    }
    return {
      store,
      updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : String(row.updatedAt ?? "") || null,
      factors: Object.entries(store).map(([ruleId, e]) => ({
        ruleId,
        hitRate: e.hitRate,
        n: e.n,
        factor: masterEvidenceFactor({ hitRate: e.hitRate, n: e.n }),
      })),
      note: `the store the consensus weights actually read (${Object.keys(store).length} masters with measured evidence)`,
    };
  } catch {
    return { store: {}, updatedAt: null, factors: [], note: "the master-evidence store was unreadable — treated as empty, never a guess" };
  }
}

export interface MasterEvidenceWriteResult {
  written: boolean;
  reason?: string;
  mastersWritten: number;
  store: MasterEvidenceStore;
  updatedAt: string | null;

  factors: Array<{ ruleId: string; hitRate: number; n: number; rankIc: number | null; factor: number }>;
  study: MasterEvidenceStudy;
}

export async function writeMasterEvidenceStore(nowMs: number = Date.now()): Promise<MasterEvidenceWriteResult> {
  const study = await computeMasterEvidenceStudy(nowMs);
  const store = deriveMasterEvidenceStore(study.perMaster);

  if (Object.keys(store).length === 0) {
    return {
      written: false,
      reason: `no master cleared the ≥ ${SCORE_EVIDENCE_MIN_ROWS}-row honesty floor on either horizon yet — nothing was written (the consensus keeps factor 1 for every master, honestly)`,
      mastersWritten: 0,
      store,
      updatedAt: null,
      factors: [],
      study,
    };
  }

  const value = JSON.stringify(store);
  await db.appSetting.upsert({
    where: { key: MASTER_EVIDENCE_SETTING_KEY },
    create: { key: MASTER_EVIDENCE_SETTING_KEY, value },
    update: { value },
  });

  const factors = Object.entries(store).map(([ruleId, e]) => ({
    ruleId,
    hitRate: e.hitRate,
    n: e.n,
    rankIc: e.rankIc ?? null,
    factor: masterEvidenceFactor({ hitRate: e.hitRate, n: e.n }),
  }));
  const stored = await readMasterEvidenceStore();
  return {
    written: true,
    mastersWritten: Object.keys(store).length,
    store,
    updatedAt: stored.updatedAt,
    factors,
    study,
  };
}

const CONSENSUS_PRIOR_CALIBRATION_SETTING = "consensus-prior-calibration";

const CONSENSUS_BENCHMARK_TICKER = "NIFTYBEES";

interface ConsensusPriorCalibrationStored {
  calibrated: { priorScore: number; priorStrength: number; nUsed: number } | null;
  maturedPairs: number;

  computedOn: string;
}

function parsePriorCache(value: string | null | undefined): ConsensusPriorCalibrationStored | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as ConsensusPriorCalibrationStored;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (typeof parsed.computedOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(parsed.computedOn)) return null;
    const m = typeof parsed.maturedPairs === "number" && Number.isFinite(parsed.maturedPairs)
      ? Math.max(0, Math.floor(parsed.maturedPairs))
      : 0;
    let calibrated: ConsensusPriorCalibrationStored["calibrated"] = null;
    const c = parsed.calibrated;
    if (
      c && typeof c === "object" &&
      typeof c.priorScore === "number" && Number.isFinite(c.priorScore) &&
      typeof c.priorStrength === "number" && Number.isFinite(c.priorStrength) &&
      typeof c.nUsed === "number" && Number.isFinite(c.nUsed)
    ) {
      calibrated = { priorScore: c.priorScore, priorStrength: c.priorStrength, nUsed: c.nUsed };
    }
    return { calibrated, maturedPairs: m, computedOn: parsed.computedOn };
  } catch {
    return null;
  }
}

async function computeConsensusPriorPairs(nowMs: number): Promise<ConsensusPriorPair[]> {
  const twelveCutoff = dateKeyOf(nowMs - (12 * MONTH_MS + CLOSE_TOLERANCE_DAYS * DAY_MS));
  const rows = (await db.scoreSnapshotRow.findMany({
    where: { dateKey: { lte: twelveCutoff } },
    orderBy: [{ dateKey: "desc" }, { ticker: "asc" }],
    take: MASTER_EVIDENCE_READ_CAP,
  })) as SnapshotRow[];
  if (rows.length === 0) return [];

  const tickers = [...new Set(rows.map((r) => r.ticker))];
  const earliestKey = rows.reduce((min, r) => (r.dateKey < min ? r.dateKey : min), "9999-12-31");
  const closesByTicker = await loadClosesByTicker(tickers, earliestKey);

  let benchCloses: Array<{ dateKey: string; close: number }> = [];
  try {
    const pts = await db.stockPricePoint.findMany({
      where: { ticker: CONSENSUS_BENCHMARK_TICKER },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, close: true },
    });
    benchCloses = pts.map((p) => ({ dateKey: p.dateKey, close: p.close }));
  } catch {
    benchCloses = [];
  }

  const pairs: ConsensusPriorPair[] = [];
  for (const r of rows) {
    if (typeof r.mastersConsensus !== "number" || !Number.isFinite(r.mastersConsensus)) continue;
    const stockRet = resolveForwardReturn(closesByTicker.get(r.ticker) ?? [], r.dateKey, 12);
    const benchRet = resolveForwardReturn(benchCloses, r.dateKey, 12);
    if (stockRet === null || benchRet === null) continue;

    const mastersScored = MASTER_COLUMNS.reduce(
      (count, m) => count + (typeof r[m.key as keyof SnapshotRow] === "number" ? 1 : 0),
      0,
    );
    pairs.push({
      consensus: r.mastersConsensus,
      realizedOutcome: stockRet > benchRet ? 100 : stockRet < benchRet ? 0 : 50,
      mastersScored,
    });
  }
  return pairs;
}

export async function getCalibratedConsensusPrior(nowMs: number = Date.now()): Promise<ConsensusPriorInput | null> {
  try {
    const todayKey = istDateKey(new Date(nowMs));
    const row = await db.appSetting.findUnique({ where: { key: CONSENSUS_PRIOR_CALIBRATION_SETTING } });
    const cached = parsePriorCache(row?.value ?? null);
    if (cached !== null && cached.computedOn === todayKey) {
      return { calibrated: cached.calibrated, maturedPairs: cached.maturedPairs };
    }
    const pairs = await computeConsensusPriorPairs(nowMs);
    const calibrated = calibrateConsensusPrior(pairs);
    const stored: ConsensusPriorCalibrationStored = {
      calibrated,
      maturedPairs: pairs.length,
      computedOn: todayKey,
    };
    await db.appSetting.upsert({
      where: { key: CONSENSUS_PRIOR_CALIBRATION_SETTING },
      create: { key: CONSENSUS_PRIOR_CALIBRATION_SETTING, value: JSON.stringify(stored) },
      update: { value: JSON.stringify(stored) },
    });
    return { calibrated, maturedPairs: pairs.length };
  } catch {
    return null;
  }
}

const MASTER_OVERLAP_CORRELATION_SETTING = "master-overlap-correlation";

const MASTER_OVERLAP_READ_CAP = 20000;

interface MasterOverlapCorrelationStored {
  order: string[];
  matrix: number[][];
  measuredPairs: number;
  minCoScoredCompanies: number;
  companies: number;
  computedOn: string;
}

function parseOverlapCache(value: string | null | undefined): MasterOverlapCorrelationStored | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as MasterOverlapCorrelationStored;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (typeof parsed.computedOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(parsed.computedOn)) return null;
    if (!Array.isArray(parsed.order) || !parsed.order.every((x) => typeof x === "string")) return null;
    const n = parsed.order.length;
    if (!Array.isArray(parsed.matrix) || parsed.matrix.length !== n) return null;
    for (const row of parsed.matrix) {
      if (!Array.isArray(row) || row.length !== n || !row.every((x) => typeof x === "number" && Number.isFinite(x))) return null;
    }
    if (typeof parsed.measuredPairs !== "number" || !Number.isFinite(parsed.measuredPairs)) return null;
    if (typeof parsed.minCoScoredCompanies !== "number" || !Number.isFinite(parsed.minCoScoredCompanies)) return null;
    return {
      order: parsed.order,
      matrix: parsed.matrix,
      measuredPairs: Math.max(0, Math.floor(parsed.measuredPairs)),
      minCoScoredCompanies: parsed.minCoScoredCompanies,
      companies: typeof parsed.companies === "number" && Number.isFinite(parsed.companies) ? parsed.companies : 0,
      computedOn: parsed.computedOn,
    };
  } catch {
    return null;
  }
}

async function computeMasterOverlapMatrix(): Promise<{
  matrix: number[][];
  measuredPairs: number;
  companies: number;
}> {
  const rows = (await db.scoreSnapshotRow.findMany({
    orderBy: [{ dateKey: "desc" }, { ticker: "asc" }],
    take: MASTER_OVERLAP_READ_CAP,
  })) as SnapshotRow[];

  const latestByTicker = new Map<string, SnapshotRow>();
  for (const r of rows) {
    if (!latestByTicker.has(r.ticker)) latestByTicker.set(r.ticker, r);
  }
  const cross = [...latestByTicker.entries()].map(([ticker, r]) => ({ ticker, r })).sort((a, b) => (a.ticker < b.ticker ? -1 : 1));

  const n = MASTER_COLUMNS.length;
  const matrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  for (let i = 0; i < n; i++) matrix[i][i] = 1;
  let measuredPairs = 0;

  const colKeys = MASTER_COLUMNS.map((m) => m.key as keyof SnapshotRow);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const xs: Array<number | null> = [];
      const ys: Array<number | null> = [];
      let coScored = 0;
      for (const { r } of cross) {
        const x = typeof r[colKeys[i]] === "number" ? (r[colKeys[i]] as number) : null;
        const y = typeof r[colKeys[j]] === "number" ? (r[colKeys[j]] as number) : null;
        xs.push(x);
        ys.push(y);
        if (x !== null && y !== null) coScored += 1;
      }
      if (coScored < MASTER_OVERLAP_MIN_CO_SCORED) continue;
      const rho = pearsonCorrelation(xs, ys);
      if (rho === null) continue;
      measuredPairs += 1;
      matrix[i][j] = rho;
      matrix[j][i] = rho;
    }
  }
  return { matrix, measuredPairs, companies: cross.length };
}

export async function getMasterOverlapCorrelation(nowMs: number = Date.now()): Promise<MasterCorrelationInput | null> {
  try {
    const todayKey = istDateKey(new Date(nowMs));
    const row = await db.appSetting.findUnique({ where: { key: MASTER_OVERLAP_CORRELATION_SETTING } });
    const cached = parseOverlapCache(row?.value ?? null);
    if (cached !== null && cached.computedOn === todayKey && cached.minCoScoredCompanies === MASTER_OVERLAP_MIN_CO_SCORED) {
      return {
        order: cached.order,
        matrix: cached.matrix,
        measuredPairs: cached.measuredPairs,
        minCoScoredCompanies: cached.minCoScoredCompanies,
      };
    }
    const { matrix, measuredPairs, companies } = await computeMasterOverlapMatrix();
    const stored: MasterOverlapCorrelationStored = {
      order: MASTER_COLUMNS.map((m) => MASTER_RULE_ID_BY_COLUMN[m.key]),
      matrix,
      measuredPairs,
      minCoScoredCompanies: MASTER_OVERLAP_MIN_CO_SCORED,
      companies,
      computedOn: todayKey,
    };
    await db.appSetting.upsert({
      where: { key: MASTER_OVERLAP_CORRELATION_SETTING },
      create: { key: MASTER_OVERLAP_CORRELATION_SETTING, value: JSON.stringify(stored) },
      update: { value: JSON.stringify(stored) },
    });
    return {
      order: stored.order,
      matrix,
      measuredPairs,
      minCoScoredCompanies: MASTER_OVERLAP_MIN_CO_SCORED,
    };
  } catch {
    return null;
  }
}

const SCHED_TICK_MS = 30 * 60_000;
const FIRST_TICK_DELAY_MS = 2 * 60_000;
const IST_OFFSET_MS = 5.5 * 3600_000;

const DAILY_DUE_MINUTES = 22 * 60;

const MASTER_EVIDENCE_COMPLETED_DATE_SETTING = "masterEvidence.completedDate";

interface MasterEvidenceSchedState {
  running: boolean;
  inFlight: Promise<MasterEvidenceWriteResult> | null;
  timerArmed: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  nextRunAt: number | null;

  bootDeferLogged?: boolean;
}

const g = globalThis as unknown as { __masterEvidence?: MasterEvidenceSchedState };
const state: MasterEvidenceSchedState = (g.__masterEvidence ??= {
  running: false,
  inFlight: null,
  timerArmed: false,
  timer: null,
  nextRunAt: null,
});

export function istMinutesSinceMidnightIST(now: Date = new Date()): number {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function isMasterEvidenceDue(now: Date = new Date()): boolean {
  return istMinutesSinceMidnightIST(now) >= DAILY_DUE_MINUTES;
}

async function getMasterEvidenceCompletedDate(): Promise<string | null> {
  const row = await db.appSetting.findUnique({ where: { key: MASTER_EVIDENCE_COMPLETED_DATE_SETTING } });
  return row?.value ?? null;
}

async function setCompletedDate(dateKey: string): Promise<void> {
  await db.appSetting.upsert({
    where: { key: MASTER_EVIDENCE_COMPLETED_DATE_SETTING },
    create: { key: MASTER_EVIDENCE_COMPLETED_DATE_SETTING, value: dateKey },
    update: { value: dateKey },
  });
}

function runMasterEvidencePass(): Promise<MasterEvidenceWriteResult> {
  if (state.inFlight) return state.inFlight;
  state.running = true;
  state.inFlight = (async (): Promise<MasterEvidenceWriteResult> => {
    try {
      return await writeMasterEvidenceStore();
    } catch (err: unknown) {
      console.error("[master-evidence] scheduled pass failed:", (err as Error)?.message ?? err);
      throw err;
    } finally {
      state.running = false;
      state.inFlight = null;
    }
  })();
  return state.inFlight;
}

async function masterEvidenceSchedTick(now: Date = new Date()): Promise<void> {
  try {

    const graceLeft = bootGraceRemainingMs(BOOT_STAGGER_MS.engineRefresh);
    if (graceLeft > 0) {
      if (!state.bootDeferLogged) {
        state.bootDeferLogged = true;
        bootDeferNote("master-evidence daily pass", graceLeft);
      }
      state.nextRunAt = Date.now() + graceLeft;
      return;
    }
    const key = istDateKey(now);
    const completed = await getMasterEvidenceCompletedDate();
    if (completed !== key && isMasterEvidenceDue(now)) {
      const result = await runMasterEvidencePass();

      await setCompletedDate(key);
      if (result.written) {
        console.log(
          `[master-evidence] auto evidence loop (${key}): ${result.mastersWritten} master${result.mastersWritten === 1 ? "" : "s"} with measured evidence persisted to the store the consensus weights read`,
        );
      } else {
        console.log(`[master-evidence] auto evidence loop (${key}): ${result.reason ?? "no master cleared the honesty floor"} — nothing written, the consensus keeps factor 1 for every master, honestly`);
      }
    }
  } catch (err: unknown) {
    console.error("[master-evidence] scheduler tick error:", (err as Error)?.message ?? err);
  } finally {

    if (state.timerArmed) armTimer(SCHED_TICK_MS);
  }
}

function armTimer(delayMs: number): void {
  if (state.timer) clearTimeout(state.timer);
  state.nextRunAt = Date.now() + delayMs;
  state.timer = setTimeout(() => void masterEvidenceSchedTick(), delayMs);
  state.timerArmed = true;
}

const DAILY_DUE_LABEL = `${Math.floor(DAILY_DUE_MINUTES / 60)}:${String(DAILY_DUE_MINUTES % 60).padStart(2, "0")}`;

export function ensureMasterEvidenceScheduler(): void {
  if (state.timerArmed) return;
  console.log(
    `[master-evidence] auto evidence loop scheduler armed (${DAILY_DUE_LABEL} IST + catch-up heartbeats every ${SCHED_TICK_MS / 60_000} min · local compute, not fetch-gated)`,
  );
  setTimeout(() => void masterEvidenceSchedTick(), FIRST_TICK_DELAY_MS);
  state.timerArmed = true;
}
