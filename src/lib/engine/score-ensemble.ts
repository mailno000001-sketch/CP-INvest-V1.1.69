import { roundTo } from "./math";

export const ENSEMBLE_MEMBERS = ["ii", "bq", "compounder", "ltis", "masters", "momentum", "sectorRel"] as const;
export type EnsembleMember = (typeof ENSEMBLE_MEMBERS)[number];

export type EnsembleScores = Partial<Record<EnsembleMember, number | null>>;

export interface EnsembleEvidence {
  member: EnsembleMember;
  ic: number | null;
  n: number;
}

export interface EnsembleWeightsRow {
  member: EnsembleMember;

  weight: number;

  rawWeight: number;
  ic: number | null;
  n: number;

  status: "earned" | "zero-negative-ic" | "no-evidence" | "equal-floor";
  note: string;
}

export interface EnsembleRow {
  ticker: string;

  ensembleScore: number | null;

  carried: Array<{ member: EnsembleMember; score: number; weight: number }>;
}

export interface EnsembleResult {
  usable: boolean;

  equalWeightFloor: boolean;
  totalEvidenceN: number;
  weights: EnsembleWeightsRow[];
  rows: EnsembleRow[];
  note: string;
}

export const ENSEMBLE_SHRINK_K = 10;

export const ENSEMBLE_WEIGHT_MIN = 0.5;
const ENSEMBLE_WEIGHT_MAX = 1.5;

export const ENSEMBLE_MIN_EVIDENCE_N = 30;

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function scoreEnsemble(input: {
  rows: ReadonlyArray<{ ticker: string; scores: EnsembleScores }>;
  evidence: ReadonlyArray<EnsembleEvidence>;
}): EnsembleResult {
  const rows = Array.isArray(input?.rows) ? input.rows.filter((r) => r != null && typeof r.ticker === "string") : [];
  const ev = Array.isArray(input?.evidence) ? input.evidence : [];
  const evMap = new Map<EnsembleMember, EnsembleEvidence>();
  for (const e of ev) {
    if (e != null && (ENSEMBLE_MEMBERS as readonly string[]).includes(e.member)) {
      evMap.set(e.member, { member: e.member, ic: isNum(e.ic) ? e.ic : null, n: Number.isFinite(e.n) && e.n > 0 ? Math.floor(e.n) : 0 });
    }
  }

  let totalEvidenceN = 0;
  const rawW = new Map<EnsembleMember, number>();
  const status = new Map<EnsembleMember, EnsembleWeightsRow["status"]>();
  const memberNotes = new Map<EnsembleMember, string>();
  for (const m of ENSEMBLE_MEMBERS) {
    const e = evMap.get(m);
    if (!e || e.n <= 0 || e.ic == null) {
      rawW.set(m, 1);
      status.set(m, "no-evidence");
      memberNotes.set(m, "no measured evidence yet — the equal share stands");
      continue;
    }
    totalEvidenceN += e.n;
    if (e.ic <= 0) {
      rawW.set(m, 0);
      status.set(m, "zero-negative-ic");
      memberNotes.set(m, `IC ${roundTo(e.ic, 3)} over ${e.n} rows — ranks flat or backwards; weight 0, named`);
      continue;
    }
    const shrunk = e.ic * (e.n / (e.n + ENSEMBLE_SHRINK_K));
    const clamped = Math.min(ENSEMBLE_WEIGHT_MAX, Math.max(ENSEMBLE_WEIGHT_MIN, 1 + shrunk * 2));
    rawW.set(m, clamped);
    status.set(m, "earned");
    memberNotes.set(m, `IC ${roundTo(e.ic, 3)} over ${e.n} rows → weight ${roundTo(clamped, 3)} (shrunk by n/(n+${ENSEMBLE_SHRINK_K}), railed [${ENSEMBLE_WEIGHT_MIN}, ${ENSEMBLE_WEIGHT_MAX}])`);
  }

  const equalWeightFloor = totalEvidenceN < ENSEMBLE_MIN_EVIDENCE_N;
  if (equalWeightFloor) {
    for (const m of ENSEMBLE_MEMBERS) {
      if (status.get(m) === "zero-negative-ic") {

        memberNotes.set(m, `${memberNotes.get(m) ?? ""} — the equal-weights floor does NOT rescue a negative-IC member (weight stays 0, named)`);
        continue;
      }
      if (status.get(m) === "earned") {
        rawW.set(m, 1);
        memberNotes.set(m, `${memberNotes.get(m) ?? ""} — pulled back to the equal share (total evidence ${totalEvidenceN} < ${ENSEMBLE_MIN_EVIDENCE_N})`);
      }
      if (rawW.get(m) !== 0) status.set(m, "equal-floor");
    }
  }

  const carrying = ENSEMBLE_MEMBERS.filter((m) => (rawW.get(m) ?? 1) > 0);
  const sumRaw = carrying.reduce((s, m) => s + (rawW.get(m) ?? 1), 0) || 1;

  const exactNormW = new Map<EnsembleMember, number>();
  for (const m of carrying) exactNormW.set(m, (rawW.get(m) ?? 1) / sumRaw);
  const weights: EnsembleWeightsRow[] = ENSEMBLE_MEMBERS.map((m) => {
    const raw = rawW.get(m) ?? 1;
    const w = exactNormW.get(m) ?? 0;
    return {
      member: m,
      weight: roundTo(w, 4) ?? 0,
      rawWeight: roundTo(raw, 4) ?? 0,
      ic: evMap.get(m)?.ic ?? null,
      n: evMap.get(m)?.n ?? 0,
      status: status.get(m) ?? "no-evidence",
      note: memberNotes.get(m) ?? "",
    };
  });

  const out: EnsembleRow[] = [];
  let rowsCarried = 0;
  for (const r of rows) {
    const carried: EnsembleRow["carried"] = [];
    for (const m of ENSEMBLE_MEMBERS) {
      const s = r.scores?.[m];
      if (isNum(s)) {
        const w = exactNormW.get(m) ?? 0;
        if (w > 0) carried.push({ member: m, score: s, weight: w });
      }
    }
    const wSum = carried.reduce((s, c) => s + c.weight, 0);
    const score = carried.length === 0 ? null : roundTo(carried.reduce((s, c) => s + c.score * c.weight, 0) / wSum, 1);
    if (carried.length > 0) rowsCarried++;
    out.push({ ticker: r.ticker, ensembleScore: score, carried });
  }

  const usable = rowsCarried > 0 && carrying.length > 0;
  return {
    usable,
    equalWeightFloor,
    totalEvidenceN,
    weights,
    rows: out,
    note: equalWeightFloor
      ? `the equal-weights floor is active (total measured evidence ${totalEvidenceN} rows < ${ENSEMBLE_MIN_EVIDENCE_N}) — every member carries the same weight until the ledger separates them`
      : usable
        ? `IC-weighted over ${totalEvidenceN} total evidence rows · ${rowsCarried}/${rows.length} row(s) carried`
        : "no row carried any family member — nothing to blend",
  };
}

export function ensembleSelfTest(): { allPass: boolean; passed: number; failed: number } {
  const r = scoreEnsemble({
    rows: [
      { ticker: "A", scores: { ii: 80, bq: 60 } },
      { ticker: "B", scores: { ii: 40, bq: 90 } },
    ],
    evidence: [
      { member: "ii", ic: 0.3, n: 100 },
      { member: "bq", ic: -0.1, n: 100 },
    ],
  });
  const iiW = r.weights.find((w) => w.member === "ii")!;
  const bqW = r.weights.find((w) => w.member === "bq")!;
  const noEv = r.weights.find((w) => w.member === "ltis")!;
  const checks: Array<[string, boolean]> = [
    ["a negative-IC member gets weight 0 and is named", bqW.weight === 0 && bqW.status === "zero-negative-ic"],
    ["the earned member outweighs every no-evidence member", iiW.weight > noEv.weight],
    ["row A blends only the carried members (BQ weighted out → II only)", r.rows[0]!.ensembleScore === 80],
    ["the equal floor fires on thin evidence", scoreEnsemble({ rows: [], evidence: [{ member: "ii", ic: 0.5, n: 5 }] }).equalWeightFloor],
    [
      "the equal floor does NOT rescue a negative-IC member (weight stays 0, label stays honest)",
      (() => {
        const thin = scoreEnsemble({
          rows: [{ ticker: "A", scores: { ii: 50, bq: 50 } }],
          evidence: [
            { member: "ii", ic: 0.5, n: 5 },
            { member: "bq", ic: -0.2, n: 5 },
          ],
        });
        const bq = thin.weights.find((w) => w.member === "bq")!;
        return bq.weight === 0 && bq.status === "zero-negative-ic";
      })(),
    ],
    [
      "the blend uses the exact unrounded weights (no rounding leak)",
      (() => {
        const a = scoreEnsemble({
          rows: [{ ticker: "X", scores: { ii: 70, momentum: 30 } }],
          evidence: [
            { member: "ii", ic: 0.31, n: 1000 },
            { member: "momentum", ic: 0.000001, n: 1000 },
          ],
        });
        return a.rows[0]!.ensembleScore != null && Math.abs((a.rows[0]!.ensembleScore ?? 0) - 54) < 0.01;
      })(),
    ],
  ];
  const passed = checks.filter(([, ok]) => ok).length;
  return { allPass: passed === checks.length, passed, failed: checks.length - passed };
}
