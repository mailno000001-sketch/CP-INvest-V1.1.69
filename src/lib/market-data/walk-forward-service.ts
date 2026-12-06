import { db } from "@/lib/db";
import { predictForward } from "@/lib/engine/forward-prediction";
import {
  buildReconstructionInput,
  fyPublicationDateKey,
  planWalkForwardMonths,
  type ReconstructionCloseRow,
  type ReconstructionFyRow,
} from "@/lib/engine/walk-forward-backfill";

const PROGRESS_SETTING_KEY = "walk-forward-progress";
export const RECONSTRUCTED_METHOD = "reconstructed";

export const MIN_FYS = 2;

export const MIN_CLOSES = 100;

export const DEFAULT_MONTHS = 24;
export const MAX_MONTHS = 60;

export interface WalkForwardProgress {
  lastRunAt: string;
  monthsDone: string[];
  rowsWritten: number;
  skipped: number;
}

export const CAVEATS = [
  "restated fundamentals — today's FY store may include restated figures, so a past call is rebuilt on what we know now, not exactly what was published then",
  "publication lag — a fiscal year's figures count at a month-end only once the 45-day SEBI annual-results filing window has closed after its March-31 year-end (the April-30 month-end reads the previous year's figures); a filing delayed beyond 45 days can still pre-date the next month-end — a bounded, once-a-year, fundamentals-only approximation",
  "survivorship — only companies whose fundamentals the terminal already fetched are reconstructable; the FY-backed universe is small today and fills as the owner sweeps (status, not a defect)",
  "the as-of sector median P/E is approximated from the terminal's own as-of eligible universe (coverage-limited, never the full sector's)",
];

export async function loadProgress(): Promise<WalkForwardProgress | null> {
  try {
    const row = await db.appSetting.findUnique({ where: { key: PROGRESS_SETTING_KEY } });
    if (!row) return null;
    const parsed = JSON.parse(row.value) as WalkForwardProgress | null;
    if (parsed === null || typeof parsed !== "object" || !Array.isArray(parsed.monthsDone)) return null;
    return {
      lastRunAt: typeof parsed.lastRunAt === "string" ? parsed.lastRunAt : "",
      monthsDone: parsed.monthsDone.filter((m): m is string => typeof m === "string"),
      rowsWritten: typeof parsed.rowsWritten === "number" && Number.isFinite(parsed.rowsWritten) ? parsed.rowsWritten : 0,
      skipped: typeof parsed.skipped === "number" && Number.isFinite(parsed.skipped) ? parsed.skipped : 0,
    };
  } catch {
    return null;
  }
}

async function saveProgress(progress: WalkForwardProgress): Promise<void> {
  await db.appSetting.upsert({
    where: { key: PROGRESS_SETTING_KEY },
    create: { key: PROGRESS_SETTING_KEY, value: JSON.stringify(progress) },
    update: { value: JSON.stringify(progress) },
  });
}

export async function loadUniverse(): Promise<Array<{ ticker: string; name: string; sector: string | null; fyRows: ReconstructionFyRow[] }>> {
  const companies = await db.company.findMany({
    select: {
      ticker: true,
      name: true,
      sector: true,
      financials: {
        orderBy: { year: "asc" },
        select: { fiscalYear: true, year: true, revenue: true, pat: true, ebit: true, equity: true, totalDebt: true, cash: true, eps: true },
      },
    },
  });
  return companies.map((c) => ({
    ticker: c.ticker,
    name: c.name,
    sector: c.sector ?? null,
    fyRows: c.financials as ReconstructionFyRow[],
  }));
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

export type WalkForwardReconstructBody =
  | {
      ran: true;
      monthEnds: string[];
      rowsWritten: 0;
      skipped: 0;
      skipReasons: { belowFyFloor: number; belowClosesFloor: number; refused: number };
      progress: WalkForwardProgress | null;
      honestReason: string;
      caveats: string[];
    }
  | {
      ran: true;
      months: number;
      monthEnds: string[];
      rowsWritten: number;
      skipped: number;
      skipReasons: { belowFyFloor: number; belowClosesFloor: number; refused: number };
      progress: WalkForwardProgress;
      caveats: string[];
      note: string;
      progressLine: string;
    };

export interface WalkForwardReconstructOutcome {
  ok: true;
  status: 200;
  body: WalkForwardReconstructBody;
}

export async function runWalkForwardReconstruct(months: number, opts?: { today?: Date }): Promise<WalkForwardReconstructOutcome> {

  const monthEnds = planWalkForwardMonths({ today: opts?.today ?? new Date(), months });
  const universe = await loadUniverse();
  const candidates = universe.filter((c) => c.fyRows.length >= MIN_FYS);

  const belowFyFloorCompanies = universe.length - candidates.length;
  if (candidates.length === 0) {
    return {
      ok: true,
      status: 200,
      body: {
        ran: true,
        monthEnds,
        rowsWritten: 0,
        skipped: 0,
        skipReasons: { belowFyFloor: belowFyFloorCompanies * monthEnds.length, belowClosesFloor: 0, refused: 0 },
        progress: await loadProgress(),
        honestReason: "no company has ≥ 2 stored fiscal years yet — nothing to reconstruct until fundamentals are swept (status, not a defect)",
        caveats: CAVEATS,
      },
    };
  }

  const closesByTicker = new Map<string, ReconstructionCloseRow[]>();
  for (const c of candidates) {
    try {
      const pts = await db.stockPricePoint.findMany({
        where: { ticker: c.ticker },
        orderBy: { dateKey: "asc" },
        select: { dateKey: true, close: true, volume: true },
      });
      closesByTicker.set(
        c.ticker,
        pts.map((p) => ({ dateKey: p.dateKey, close: p.close, volume: p.volume == null ? null : Number(p.volume) })),
      );
    } catch {
      closesByTicker.set(c.ticker, []);
    }
  }

  let benchmarkRows: ReconstructionCloseRow[] = [];
  try {
    const bench = await db.marketIndicatorPoint.findMany({
      where: { name: "NIFTY_50" },
      orderBy: { dateKey: "asc" },
      select: { dateKey: true, value: true },
    });
    benchmarkRows = bench.map((b) => ({ dateKey: b.dateKey, close: b.value }));
  } catch {
    benchmarkRows = [];
  }

  let rowsWritten = 0;
  let skipped = 0;
  const skipReasons = { belowFyFloor: belowFyFloorCompanies * monthEnds.length, belowClosesFloor: 0, refused: 0 };

  for (const monthEnd of monthEnds) {

    const eligible: Array<{ ticker: string; name: string; sector: string | null; fyRows: ReconstructionFyRow[]; closes: ReconstructionCloseRow[]; price: number }> = [];
    for (const c of candidates) {

      const asOfFyRows = c.fyRows.filter((f) => fyPublicationDateKey(f.year) <= monthEnd);
      if (asOfFyRows.length < MIN_FYS) {
        skipReasons.belowFyFloor += 1;
        continue;
      }
      const closes = (closesByTicker.get(c.ticker) ?? []).filter((p) => p.dateKey <= monthEnd && Number.isFinite(p.close) && p.close > 0);
      if (closes.length < MIN_CLOSES) {
        skipReasons.belowClosesFloor += 1;
        continue;
      }
      const price = closes[closes.length - 1].close;
      eligible.push({ ...c, fyRows: asOfFyRows, closes, price });
    }
    if (eligible.length === 0) continue;

    const peBySector = new Map<string, number[]>();
    for (const c of eligible) {
      if (c.price <= 0) continue;

      let pe: number | null = null;
      for (let i = c.fyRows.length - 1; i >= 0; i--) {
        const eps = c.fyRows[i].eps;
        if (typeof eps === "number" && Number.isFinite(eps)) {
          pe = eps > 0 ? c.price / eps : null;
          break;
        }
      }
      if (pe !== null && pe > 0 && Number.isFinite(pe)) {
        const sector = c.sector ?? "Unknown";
        if (!peBySector.has(sector)) peBySector.set(sector, []);
        peBySector.get(sector)!.push(pe);
      }
    }
    const medianOfMap = (m: Map<string, number[]>): number | null => median([...m.values()].flat());

    for (const c of eligible) {
      const sectorMedianPe = c.sector != null ? (median(peBySector.get(c.sector) ?? []) ?? medianOfMap(peBySector)) : medianOfMap(peBySector);
      const plan = buildReconstructionInput({
        asOfDate: monthEnd,
        ticker: c.ticker,
        name: c.name,
        fyRows: c.fyRows,
        priceCloses: c.closes,
        benchmarkCloses: benchmarkRows,
        sectorMedianPe: sectorMedianPe ?? null,
        exitPeContext: sectorMedianPe ?? null,
      });
      const prediction = predictForward(plan.input);
      if (!prediction.usable || prediction.months.length < 12) {
        skipped += 1;
        skipReasons.refused += 1;
        continue;
      }
      const m12 = prediction.months[11];

      const createdAt = new Date(`${monthEnd}T00:00:00Z`);
      const driversJson = JSON.stringify({
        earningsCagrPct: plan.input.earningsCagrPct ?? null,
        revenueCagrPct: plan.input.revenueCagrPct ?? null,
        rocePct: plan.input.rocePct ?? null,
        pe: plan.input.pe ?? null,
        sectorMedianPe: plan.input.sectorMedianPe ?? null,
        technicalMomentumPct: plan.input.technicalMomentumPct ?? null,
        momentumScore: plan.input.momentumScore ?? null,
        asOfDate: monthEnd,
        reconstructionNote: plan.note,
        driversAvailable: plan.driversAvailable,
        driversTotal: plan.driversTotal,
        fyRowsUsed: plan.fyRowsUsed,
        closesUsed: plan.closesUsed,
      });
      try {
        await db.predictionSnapshot.upsert({
          where: { ticker_dateKey_method: { ticker: c.ticker, dateKey: monthEnd, method: RECONSTRUCTED_METHOD } },
          create: {
            ticker: c.ticker,
            dateKey: monthEnd,
            createdAt,
            priceAtPrediction: plan.input.price ?? null,
            horizonMonths: 12,
            basePct: m12.basePct ?? null,
            bearPct: m12.bearPct ?? null,
            bullPct: m12.bullPct ?? null,
            confidence: prediction.confidence,
            method: RECONSTRUCTED_METHOD,
            driversJson,
          },
          update: {
            createdAt,
            priceAtPrediction: plan.input.price ?? null,
            horizonMonths: 12,
            basePct: m12.basePct ?? null,
            bearPct: m12.bearPct ?? null,
            bullPct: m12.bullPct ?? null,
            confidence: prediction.confidence,
            driversJson,
          },
        });
        rowsWritten += 1;
      } catch (persistErr) {
        console.error("[api/walk-forward] snapshot persist failed (skipped honestly):", persistErr);
        skipped += 1;
      }
    }
  }

  const prev = await loadProgress();
  const monthsDone = [...new Set([...(prev?.monthsDone ?? []), ...monthEnds])].sort();
  const progress: WalkForwardProgress = {
    lastRunAt: new Date().toISOString(),
    monthsDone,
    rowsWritten,
    skipped,
  };
  try {
    await saveProgress(progress);
  } catch (persistErr) {
    console.error("[api/walk-forward] progress persist failed (the snapshots stand):", persistErr);
  }

  return {
    ok: true,
    status: 200,
    body: {
      ran: true,
      months,
      monthEnds,
      rowsWritten,
      skipped,
      skipReasons,
      progress,
      caveats: CAVEATS,
      note: `${rowsWritten} reconstruction snapshot(s) written over ${monthEnds.length} month-end(s) — idempotent per (ticker, month-end, method); the accuracy ledger grades them exactly like calls made those days (createdAt rides the as-of date)`,
      progressLine: `${monthsDone.length} month-end(s) reconstructed so far · ${rowsWritten} snapshot(s) this pass · ${skipped} skipped (thin data or honest refusals, counted never forced)`,
    },
  };
}
