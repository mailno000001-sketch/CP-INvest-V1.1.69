import { roundTo } from "./math";

export interface ScoreRiskRow {
  ticker: string;
  sector: string | null;
  marketCapCr: number | null;

  volPct: number | null;

  beta: number | null;

  headlineScore: number | null;
}

export interface SectorShareInput {

  listSectorCounts: Readonly<Record<string, number>>;

  universeSectorCounts: Readonly<Record<string, number>>;
}

export interface ScoreRiskResultRow {
  ticker: string;
  sizeTier: "LARGE" | "MID" | "SMALL" | "UNKNOWN";

  sectorOverweightX: number | null;
  flags: Array<{
    kind: "CROWDED_SECTOR" | "HIGH_VOLATILITY" | "HIGH_BETA";
    reading: string;
    penaltyPct: number;
  }>;

  overlayScore: number | null;
  headlineScore: number | null;
  note: string;
}

export interface ScoreRiskResult {
  usable: boolean;
  rowsRead: number;
  rowsFlagged: number;
  legsAbstained: { volatility: number; beta: number; crowding: number; size: number };
  rows: ScoreRiskResultRow[];
  note: string;
}

export const LARGE_CAP_CUTOFF_CR = 100_000;
export const MID_CAP_CUTOFF_CR = 25_000;

export const SECTOR_CROWDING_X = 2;

export const HIGH_VOL_PCT = 45;

export const HIGH_BETA = 1.4;

export const FLAG_PENALTY_PCT = 5;

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

function sizeTierOf(mcapCr: number | null): "LARGE" | "MID" | "SMALL" | "UNKNOWN" {
  if (!isNum(mcapCr) || mcapCr <= 0) return "UNKNOWN";
  if (mcapCr >= LARGE_CAP_CUTOFF_CR) return "LARGE";
  if (mcapCr >= MID_CAP_CUTOFF_CR) return "MID";
  return "SMALL";
}

export function scoreRiskOverlay(input: {
  rows: ReadonlyArray<ScoreRiskRow>;
  sectorShares?: SectorShareInput | null;
}): ScoreRiskResult {
  const rows = Array.isArray(input?.rows) ? input.rows.filter((r) => r != null && typeof r.ticker === "string") : [];
  const listCounts = input?.sectorShares?.listSectorCounts ?? null;
  const uniCounts = input?.sectorShares?.universeSectorCounts ?? null;
  const listTotal = listCounts ? Object.values(listCounts).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0) : 0;
  const uniTotal = uniCounts ? Object.values(uniCounts).reduce((s, v) => s + (Number.isFinite(v) ? v : 0), 0) : 0;

  const abstained = { volatility: 0, beta: 0, crowding: 0, size: 0 };
  const out: ScoreRiskResultRow[] = [];
  let rowsFlagged = 0;

  for (const r of rows) {
    const flags: ScoreRiskResultRow["flags"] = [];
    const notes: string[] = [];

    const tier = sizeTierOf(r.marketCapCr ?? null);
    if (tier === "UNKNOWN") {
      abstained.size++;
      notes.push("size unknown (no market cap stored)");
    } else {
      notes.push(`${tier.toLowerCase()}-cap`);
    }

    let overweight: number | null = null;
    if (listCounts && uniCounts && listTotal > 0 && uniTotal > 0 && r.sector && r.sector.trim()) {
      const key = r.sector.trim();
      const lc = Number(listCounts[key] ?? 0);
      const uc = Number(uniCounts[key] ?? 0);
      if (uc > 0) {
        const ow = roundTo((lc / listTotal) / (uc / uniTotal), 2);
        overweight = ow;
        if (ow != null && ow >= SECTOR_CROWDING_X) {
          flags.push({
            kind: "CROWDED_SECTOR",
            reading: `${key} is ${ow}× its universe share inside this list (${lc}/${listTotal} vs ${uc}/${uniTotal})`,
            penaltyPct: FLAG_PENALTY_PCT,
          });
        }
      } else {
        abstained.crowding++;
      }
    } else {
      abstained.crowding++;
    }

    if (isNum(r.volPct)) {
      if (r.volPct > HIGH_VOL_PCT) {
        flags.push({
          kind: "HIGH_VOLATILITY",
          reading: `annualized volatility ${r.volPct}% > ${HIGH_VOL_PCT}%`,
          penaltyPct: FLAG_PENALTY_PCT,
        });
      }
    } else {
      abstained.volatility++;
    }

    if (isNum(r.beta)) {
      if (r.beta > HIGH_BETA) {
        flags.push({
          kind: "HIGH_BETA",
          reading: `beta ${r.beta} vs NIFTY > ${HIGH_BETA}`,
          penaltyPct: FLAG_PENALTY_PCT,
        });
      }
    } else {
      abstained.beta++;
    }

    const penalty = flags.reduce((s, f) => s + f.penaltyPct, 0);
    const headline = isNum(r.headlineScore) ? r.headlineScore : null;
    const overlay = headline == null ? null : roundTo(Math.max(0, headline - penalty), 1);
    if (flags.length > 0) rowsFlagged++;
    if (flags.length > 0) notes.push(`${flags.length} risk flag(s) −${penalty}`);
    out.push({
      ticker: r.ticker,
      sizeTier: tier,
      sectorOverweightX: overweight,
      flags,
      overlayScore: overlay,
      headlineScore: headline,
      note: notes.join(" · ") + (flags.length ? ` — overlay ${overlay ?? "—"}` : ""),
    });
  }

  const usable = out.length > 0;
  return {
    usable,
    rowsRead: rows.length,
    rowsFlagged,
    legsAbstained: abstained,
    rows: out,
    note: usable
      ? `${out.length} row(s) read · ${rowsFlagged} flagged · each flag −${FLAG_PENALTY_PCT} (disclosed arithmetic; the overlay sits BESIDE the headline score, never replaces it)` +
        (abstained.volatility + abstained.beta + abstained.crowding + abstained.size > 0
          ? ` · abstained legs: vol ${abstained.volatility}, beta ${abstained.beta}, crowding ${abstained.crowding}, size ${abstained.size} (named, never guessed)`
          : "")
      : "no rows supplied — nothing to overlay",
  };
}

export function scoreRiskSelfTest(): { allPass: boolean; passed: number; failed: number } {
  const r = scoreRiskOverlay({
    rows: [
      { ticker: "A", sector: "FMCG", marketCapCr: 200_000, volPct: 20, beta: 1.0, headlineScore: 80 },
      { ticker: "B", sector: "Banking", marketCapCr: 5_000, volPct: 60, beta: 1.8, headlineScore: 80 },
    ],
    sectorShares: {
      listSectorCounts: { FMCG: 1, Banking: 5 },
      universeSectorCounts: { Banking: 100, FMCG: 400 },
    },
  });
  const a = r.rows[0]!;
  const b = r.rows[1]!;
  const checks: Array<[string, boolean]> = [
    ["the clean largecap carries no flags and the same overlay", a.flags.length === 0 && a.overlayScore === 80],
    ["the risky smallcap loses the disclosed 15 (3 flags × 5)", b.flags.length === 3 && b.overlayScore === 65],
    ["the crowded sector is named with its overweight reading", b.flags.some((f) => f.kind === "CROWDED_SECTOR" && f.reading.includes("×"))],
    ["null inputs abstain per leg", scoreRiskOverlay({ rows: [{ ticker: "X", sector: null, marketCapCr: null, volPct: null, beta: null, headlineScore: null }] }).rows[0]!.flags.length === 0],
  ];
  const passed = checks.filter(([, ok]) => ok).length;
  return { allPass: passed === checks.length, passed, failed: checks.length - passed };
}
