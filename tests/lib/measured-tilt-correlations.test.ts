import { beforeEach, describe, expect, mock, test } from "bun:test";
import { matches, type Row } from "../helpers/fake-prisma-db";

const rows: Row[] = [];

const fakeDb = {
  predictionSnapshot: {
    findMany: async (q?: { where?: Row; orderBy?: unknown; take?: number; select?: unknown }) => {
      let out = rows.filter((r) => matches(r, q?.where));
      const order = (q?.orderBy ?? []) as Array<Record<string, "asc" | "desc">>;
      for (const o of order.slice().reverse()) {
        const [field, dir] = Object.entries(o)[0] ?? [null, "asc"];
        if (field == null) continue;
        out = out.slice().sort((a, b) => {
          const av = a[field] as never;
          const bv = b[field] as never;
          const c = av < bv ? -1 : av > bv ? 1 : 0;
          return dir === "desc" ? -c : c;
        });
      }
      if (q?.take != null) out = out.slice(0, q.take);
      return out.map((r) => {
        if (!q?.select) return { ...r };
        const proj: Row = {};
        for (const k of Object.keys(q.select as Row)) proj[k] = r[k];
        return proj;
      });
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/prediction-inputs");
const SUT_FRESH = SUT_PATH + "?iso=measured-tilt-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { buildMeasuredTiltCorrelations, MEASURED_TILT_ECHO_DRIVERS } = (await import(
  SUT_FRESH
)) as typeof import("../../src/lib/prediction-inputs");

const DAY = 86_400_000;
const NOW = Date.now();

function seedEcho(ticker: string, echo: Record<string, unknown>): void {
  rows.push({
    ticker,
    dateKey: "2026-11-04",
    createdAt: new Date(NOW - 30 * DAY),
    basePct: 12,
    method: "forward-prediction",
    horizonMonths: 12,
    driversJson: JSON.stringify(echo),
  });
}

const v = (i: number, j: number): number => 50 + ((i * 7 + j * 13) % 41);

const RICH_KEYS = [
  "iiScore",
  "qualityScore",
  "scoreTrendPct",
  "technicalMomentumPct",
  "momentumScore",
  "investorConsensusScore",
];

function seedRichBook(extra?: (i: number) => Record<string, unknown>): void {
  for (let i = 0; i < 44; i++) {
    const echo: Record<string, unknown> = {};
    RICH_KEYS.forEach((k, j) => (echo[k] = v(i, j)));
    if (extra) Object.assign(echo, extra(i));
    seedEcho(`RICH${i}`, echo);
  }
}

const factorRowsOf = (pairs: Array<{ pair: [string, string] }>): Set<string> => {
  const s = new Set<string>();
  for (const p of pairs) {
    s.add(p.pair[0]);
    s.add(p.pair[1]);
  }
  return s;
};

describe("buildMeasuredTiltCorrelations — the B5-b plan-4.7 wiring", () => {
  beforeEach(() => {
    rows.length = 0;
  });

  test("a thin book (< 36 open names) abstains to null (priors stand)", async () => {
    for (let i = 0; i < 35; i++) {
      const echo: Record<string, unknown> = {};
      RICH_KEYS.forEach((k, j) => (echo[k] = v(i, j)));
      seedEcho(`THIN${i}`, echo);
    }
    expect(await buildMeasuredTiltCorrelations(NOW)).toBeNull();
  });

  test("matured or stale calls never enter the open book", async () => {

    for (let i = 0; i < 44; i++) {
      const echo: Record<string, unknown> = {};
      RICH_KEYS.forEach((k, j) => (echo[k] = v(i, j)));
      rows.push({
        ticker: `OLD${i}`,
        dateKey: "2025-10-01",
        createdAt: new Date(NOW - 400 * DAY),
        basePct: 10,
        method: "forward-prediction",
        horizonMonths: 12,
        driversJson: JSON.stringify(echo),
      });
    }
    expect(await buildMeasuredTiltCorrelations(NOW)).toBeNull();
  });

  test("a rich book returns pairs over real TILT factor-rows, ρ ∈ [−1, 1], no self-pairs", async () => {
    seedRichBook();
    const out = await buildMeasuredTiltCorrelations(NOW);
    expect(out).not.toBeNull();
    const pairs = out as Array<{ pair: [string, string]; rho: number }>;

    const documented = new Set(MEASURED_TILT_ECHO_DRIVERS.map((d) => d.factorRow));
    const seen = new Set<string>();
    for (const p of pairs) {
      expect(documented.has(p.pair[0])).toBe(true);
      expect(documented.has(p.pair[1])).toBe(true);
      expect(p.pair[0]).not.toBe(p.pair[1]);
      expect(p.rho).toBeGreaterThanOrEqual(-1);
      expect(p.rho).toBeLessThanOrEqual(1);
      const key = [p.pair[0], p.pair[1]].sort().join("|");
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }

    expect(pairs.length).toBe(15);
  });

  test("sparse columns drop sparsest-first; their factor-rows never appear in pairs", async () => {

    seedRichBook((i) =>
      i < 5
        ? { insiderNetPct: v(i, 9), surveillanceTiltPct: i < 2 ? v(i, 10) : undefined }
        : {},
    );
    const out = await buildMeasuredTiltCorrelations(NOW);
    expect(out).not.toBeNull();
    const named = factorRowsOf(out as Array<{ pair: [string, string] }>);
    expect(named.has("Insiders — promoter net buying")).toBe(false);
    expect(named.has("Exchange surveillance — ASM/GSM stage")).toBe(false);
    expect(named.has("Quality — Defensive Strength score")).toBe(true);
  });

  test("a constant column drops (its correlation is undefined), the rest still measure", async () => {
    seedRichBook(() => ({ regimeTiltPct: 0.5 }));
    const out = await buildMeasuredTiltCorrelations(NOW);
    expect(out).not.toBeNull();
    const named = factorRowsOf(out as Array<{ pair: [string, string] }>);
    expect(named.has("Market regime — FII/DII flows + 10Y G-sec")).toBe(false);
    expect(named.has("Momentum — 12-1 + relative strength + 52w-high + volume")).toBe(true);
  });

  test("a +1 sample correlation stays non-negative after the identity shrinkage", async () => {

    seedRichBook((i) => ({ revisionTiltPct: v(i, 1), sentimentScorePct: v(i, 1) }));
    const out = await buildMeasuredTiltCorrelations(NOW);
    expect(out).not.toBeNull();
    const pair = (out as Array<{ pair: [string, string]; rho: number }>).find(
      (p) =>
        (p.pair[0] === "Analyst revisions — estimate momentum" && p.pair[1] === "News — announcements & intelligence") ||
        (p.pair[0] === "News — announcements & intelligence" && p.pair[1] === "Analyst revisions — estimate momentum"),
    );
    expect(pair).toBeDefined();
    expect(pair!.rho).toBeGreaterThanOrEqual(0);
  });

  test("hollow driversJson rows never enter the panel (a room, not a market)", async () => {
    for (let i = 0; i < 44; i++) {
      rows.push({
        ticker: `HOLLOW${i}`,
        dateKey: "2026-11-04",
        createdAt: new Date(NOW - 30 * DAY),
        basePct: 8,
        method: "forward-prediction",
        horizonMonths: 12,
        driversJson: "not-json{{",
      });
    }
    expect(await buildMeasuredTiltCorrelations(NOW)).toBeNull();
  });
});
