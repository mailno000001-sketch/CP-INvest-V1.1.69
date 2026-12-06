import { beforeEach, describe, expect, mock, test } from "bun:test";

interface GoalProfileFixture {
  id: string;
  isActive: boolean;
  label: string;
  startCapital: number;
  startYearKey: string | null;
  monthlySip: number;
  stepUpPct: number;
  horizonYears: number;
  targetCorpus: number;
  assumedCagrPct: number;
  volPct: number;
  sleeveCorePct: number;
  sleeveSatellitePct: number;
  constitutionJson: string;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface GoalProfileLogFixture {
  id: string;
  profileId: string;
  field: string;
  oldValue: string | null;
  newValue: string;
  reason: string | null;
  createdAt: Date;
}

interface GoalSnapshotFixture {
  id: string;
  asOfKey: string;
  corpus: number | null;
  requiredPacePct: number;
  phase: string;
  alertFlagsJson: string;
}

let goalProfileRows: GoalProfileFixture[] = [];
let goalProfileLogRows: GoalProfileLogFixture[] = [];
let goalSnapshotRows: GoalSnapshotFixture[] = [];
let holdingRows: Array<{ quantity: number | null; purchasePrice: number; purchaseDate: string | null; companyId: string }> = [];
let companyRows: Array<{ id: string; ticker: string; price: number | null }> = [];

let benchmarkRowRows: Array<{ symbol: string; dateKey: string; close: number; isTri: boolean; source: string }> = [];

let scoreSnapshotRows: Array<{ ticker: string; dateKey: string; iiScore: number | null; qualityScore: number | null; compounderScore: number | null; ltis: number | null; mastersConsensus: number | null }> = [];
let stockPricePointRows: Array<{ ticker: string; dateKey: string; close: number }> = [];

const db = {
  goalProfile: {
    findFirst: async () => goalProfileRows[0] ?? null,
    create: async (args: { data: Record<string, unknown> }) => {
      const row: GoalProfileFixture = {
        id: `gp${goalProfileRows.length}`,
        isActive: true,
        label: "Sankalp",
        startCapital: 100000,
        startYearKey: null,
        monthlySip: 10000,
        stepUpPct: 10,
        horizonYears: 40,
        targetCorpus: 5e9,
        assumedCagrPct: 22,
        volPct: 20,
        sleeveCorePct: 50,
        sleeveSatellitePct: 50,
        constitutionJson: "{}",
        note: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        ...(args.data as Partial<GoalProfileFixture>),
      } as GoalProfileFixture;
      goalProfileRows.push(row);
      return row;
    },
    update: async (args: { where: { id: string }; data: Record<string, unknown> }) => {
      const row = goalProfileRows.find((r) => r.id === args.where.id);
      if (!row) throw new Error("not found");
      Object.assign(row, args.data, { updatedAt: new Date() });
      return row;
    },
  },
  goalProfileLog: {

    findMany: async (args: { orderBy?: { createdAt?: string }; take?: number }) => {
      let out = [...goalProfileLogRows];
      if (args?.orderBy?.createdAt === "desc") {
        out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
      }
      if (typeof args?.take === "number") out = out.slice(0, args.take);
      return out.map((r) => ({ ...r }));
    },
    create: async (args: { data: { profileId: string; field: string; oldValue?: string | null; newValue: string; reason?: string | null } }) => {
      const row: GoalProfileLogFixture = {
        id: `gl${goalProfileLogRows.length}`,
        createdAt: new Date(),
        profileId: args.data.profileId,
        field: args.data.field,
        oldValue: args.data.oldValue ?? null,
        newValue: args.data.newValue,
        reason: args.data.reason ?? null,
      };
      goalProfileLogRows.push(row);
      return row;
    },
  },
  goalSnapshot: {
    findUnique: async (args: { where: { asOfKey: string } }) => goalSnapshotRows.find((r) => r.asOfKey === args.where.asOfKey) ?? null,
    findFirst: async () => null,
    create: async (args: { data: Partial<GoalSnapshotFixture> }) => {
      const row: GoalSnapshotFixture = { id: `gs${goalSnapshotRows.length}`, asOfKey: "", corpus: null, requiredPacePct: 0, phase: "SHIKSHAN", alertFlagsJson: "[]", ...args.data } as GoalSnapshotFixture;
      goalSnapshotRows.push(row);
      return row;
    },
    findMany: async () => goalSnapshotRows.map((r) => ({ ...r })),
  },
  holding: {
    findMany: async () =>
      holdingRows.map((h) => ({
        quantity: h.quantity,
        purchasePrice: h.purchasePrice,
        purchaseDate: h.purchaseDate,
        company: companyRows.find((c) => c.id === h.companyId) ?? null,
      })),
  },
  portfolio: {
    count: async () => holdingRows.length > 0 ? 1 : 0,
  },
  dividendEvent: {
    findMany: async () => [],
  },
  stockPricePoint: {

    findMany: async (args?: { where?: { ticker?: string; dateKey?: { gte?: string; lte?: string } }; orderBy?: { dateKey?: "asc" | "desc" } }) => {
      let rows = stockPricePointRows.filter(
        (r) =>
          (!args?.where?.ticker || r.ticker === args.where.ticker) &&
          (!args?.where?.dateKey?.gte || r.dateKey >= args.where.dateKey.gte) &&
          (!args?.where?.dateKey?.lte || r.dateKey <= args.where.dateKey.lte),
      );
      rows = [...rows].sort((a, b) => (args?.orderBy?.dateKey === "desc" ? (a.dateKey < b.dateKey ? 1 : -1) : a.dateKey < b.dateKey ? -1 : 1));
      return rows.map((r) => ({ dateKey: r.dateKey, close: r.close }));
    },
  },
  scoreSnapshotRow: {
    findMany: async (args?: { where?: { dateKey?: { lte?: string } }; orderBy?: Array<{ dateKey?: "asc" | "desc" }>; take?: number }) => {
      let rows = scoreSnapshotRows.filter((r) => !args?.where?.dateKey?.lte || r.dateKey <= args.where.dateKey.lte);
      rows = [...rows].sort((a, b) => {
        const d = args?.orderBy?.[0]?.dateKey === "desc" ? (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : 0) : a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0;
        if (d !== 0) return d;
        return a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0;
      });
      if (typeof args?.take === "number") rows = rows.slice(0, args.take);
      return rows.map((r) => ({ ...r }));
    },
  },
  benchmarkRow: {
    findFirst: async (args?: { where?: { symbol?: string; dateKey?: { lte?: string } }; orderBy?: { dateKey?: "asc" | "desc" } }) => {
      const rows = benchmarkRowRows.filter(
        (r) => (!args?.where?.symbol || r.symbol === args.where.symbol) && (!args?.where?.dateKey?.lte || r.dateKey <= args.where.dateKey.lte),
      );
      if (!rows.length) return null;
      const sorted = [...rows].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      return args?.orderBy?.dateKey === "desc" ? sorted[sorted.length - 1] : sorted[0];
    },

    findMany: async (args?: { where?: { symbol?: string }; orderBy?: { dateKey?: "asc" | "desc" }; take?: number }) => {
      let rows = benchmarkRowRows.filter((r) => !args?.where?.symbol || r.symbol === args.where.symbol);
      rows = [...rows].sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      if (args?.orderBy?.dateKey === "desc") rows = [...rows].reverse();
      if (typeof args?.take === "number") rows = rows.slice(0, args.take);
      return rows.map((r) => ({ dateKey: r.dateKey, close: r.close }));
    },
  },
};

;(db as Record<string, unknown>).$transaction = async (arg: unknown, _opts?: unknown) => {
  if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(db);
  if (Array.isArray(arg)) return Promise.all(arg);
  throw new Error("fake $transaction: unsupported shape");
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

import { GET, PUT } from "../../src/app/api/goal/route";

function resetTables(): void {
  goalProfileRows = [];
  goalProfileLogRows = [];
  goalSnapshotRows = [];
  holdingRows = [];
  companyRows = [];
  benchmarkRowRows = [];
  scoreSnapshotRows = [];
  stockPricePointRows = [];
}

beforeEach(() => {
  resetTables();
});

describe("GET /api/goal — the Sankalp readout", () => {
  test("first call creates the approved default profile and returns the derived state", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { goal: Record<string, unknown> };
    const g = body.goal as {
      profile: { label: string; targetCorpus: number; monthlySip: number; horizonYears: number };
      requiredCagrNowPct: number | null;
      valuation: { corpus: number | null; holdingsTotal: number };
      xirrOverallPct: number | null;
      phase: string;
      sleeve: { satellitePct: number; corePct: number };
      rungs: Array<{ amountCr: number }>;
      snapshotPersisted: boolean;
    };

    expect(g.profile.label).toBe("Sankalp");
    expect(g.profile.targetCorpus).toBe(5e9);
    expect(g.profile.monthlySip).toBe(10000);
    expect(g.profile.horizonYears).toBe(30);

    expect(g.requiredCagrNowPct).not.toBeNull();
    expect(g.requiredCagrNowPct!).toBeGreaterThan(22.4);
    expect(g.requiredCagrNowPct!).toBeLessThan(23);

    expect(g.valuation.corpus).toBeNull();
    expect(g.valuation.holdingsTotal).toBe(0);
    expect(g.xirrOverallPct).toBeNull();

    expect(g.phase).toBe("SHIKSHAN");
    expect(g.sleeve).toMatchObject({ satellitePct: 60, corePct: 40 });

    expect(g.rungs.map((r) => Math.round(r.amountCr))).toEqual([1, 5, 25, 100, 500]);

    expect(g.snapshotPersisted).toBe(true);
  });

  test("plan B2 — the TRUTH PACK rides every read: seven honest legs, null where their data is absent", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      goal: {
        truthPack: {
          errorBars: { pBasePct: number | null; usable: boolean; n: number };
          simulation: unknown | null;
          inflation: { cpiLatestPct: number | null; realTargetCorpusTodayRs: number | null };
          tax: { ltcgPct: number; pGoalAfterTaxPct: number | null; pacePct: number | null; corpusNetRs: number | null };
          baseRates: { requiredPacePct: number | null; literature: Array<{ cagrPct: number }> };
          measuredInputs: { assumedCagrPct: number | null; volPct: number | null };
          phaseBlended: { equivalentPacePct: number; pGoalBlendedPct: number | null; corpusAtHorizonRs: number } | null;
        };
        pGoalPct: number | null;
      };
    };
    const tp = body.goal.truthPack;

    expect(tp.errorBars.usable).toBe(false);
    expect(tp.errorBars.n).toBe(0);

    expect(tp.simulation).toBeNull();

    expect(tp.inflation.cpiLatestPct).toBeNull();
    expect(tp.inflation.realTargetCorpusTodayRs).toBeNull();

    expect(tp.tax.ltcgPct).toBe(12.5);
    expect(tp.tax.pacePct).not.toBeNull();
    expect(tp.tax.pacePct!).toBeLessThan(22);
    expect(tp.tax.corpusNetRs).not.toBeNull();
    expect(tp.tax.pGoalAfterTaxPct).not.toBeNull();
    expect(tp.tax.pGoalAfterTaxPct!).toBeLessThan(body.goal.pGoalPct ?? 100);

    expect(tp.baseRates.literature.length).toBe(2);
    expect(tp.baseRates.literature.map((l) => l.cagrPct)).toEqual([12.5, 29.2]);

    expect(tp.measuredInputs.assumedCagrPct).toBeNull();
    expect(tp.measuredInputs.volPct).toBeNull();

    expect(tp.phaseBlended).not.toBeNull();
    expect(tp.phaseBlended!.equivalentPacePct).toBeLessThan(22);
    expect(tp.phaseBlended!.pGoalBlendedPct).not.toBeNull();
    expect(tp.phaseBlended!.pGoalBlendedPct!).toBeLessThan(body.goal.pGoalPct ?? 100);
  });

  test("G3 (2026-11-06) — the sequence-risk-primary P(goal): the regime walk leads, the static formula keeps its own number", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      goal: {
        pGoalPct: number | null;
        pGoalPrimaryPct: number | null;
        pGoalPrimaryBasis: "REGIME_WALK" | "STATIC_LOGNORMAL";
        pGoalPrimaryNote: string;
        truthPack: { regimeWalk: { pGoalPct: number; paths: number } | null };
      };
    };

    expect(body.goal.truthPack.regimeWalk).not.toBeNull();
    expect(body.goal.pGoalPrimaryBasis).toBe("REGIME_WALK");
    expect(body.goal.pGoalPrimaryPct).toBe(body.goal.truthPack.regimeWalk!.pGoalPct);

    expect(body.goal.pGoalPct).not.toBeNull();
    expect(body.goal.pGoalPct).not.toBe(body.goal.pGoalPrimaryPct);

    expect(body.goal.pGoalPrimaryNote).toContain("sequence-risk PRIMARY");
    expect(body.goal.pGoalPrimaryNote).toContain("static lognormal formula");
  });

  test("second GET the same day: first-observation-of-day-wins (no duplicate snapshot)", async () => {
    await GET();
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { goal: { snapshotPersisted: boolean } };
    expect(body.goal.snapshotPersisted).toBe(false);
    expect(goalSnapshotRows.length).toBe(1);
  });

  test("history returns the persisted snapshot rows", async () => {
    await GET();
    const res = await GET();
    const body = (await res.json()) as { history: Array<{ asOfKey: string; phase: string }> };
    expect(body.history.length).toBe(1);
    expect(body.history[0].phase).toBe("SHIKSHAN");
    void res;
  });

  test("2026-11-04 wiring fix (audit B): changeLog serves the stored GoalProfileLog rows (its first reader)", async () => {

    const putRes = await PUT(
      new Request("http://localhost/api/goal", {
        method: "PUT",
        body: JSON.stringify({ monthlySip: 60000, reason: "salary raise — the step-up lever" }),
      }),
    );
    expect(putRes.status).toBe(200);
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      changeLog: Array<{ field: string; newValue: string; reason: string | null }>;
    };
    expect(Array.isArray(body.changeLog)).toBe(true);
    const sipRow = body.changeLog.find((r) => r.field === "monthlySip");
    expect(sipRow).toBeDefined();
    expect(sipRow!.newValue).toBe("60000");
    expect(sipRow!.reason).toBe("salary raise — the step-up lever");
  });

  test("W1.2: holdings + stored TRI levels → the same-window TRI CAGR + the XIRR excess (the honest alpha)", async () => {
    companyRows = [{ id: "c1", ticker: "TESTCO", price: 150 }];
    holdingRows = [{ quantity: 100, purchasePrice: 100, purchaseDate: "2021-01-04", companyId: "c1" }];
    benchmarkRowRows = [
      { symbol: "NIFTY_50_TRI", dateKey: "2021-01-01", close: 100, isTri: true, source: "niftybees-adjclose-proxy" },
      { symbol: "NIFTY_50_TRI", dateKey: "2026-10-20", close: 190, isTri: true, source: "niftybees-adjclose-proxy" },
    ];
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      goal: {
        xirrOverallPct: number | null;
        triCagrOverallPct: number | null;
        xirrExcessOverallPct: number | null;
        triCagr3yPct: number | null;
        xirr3yPct: number | null;
        xirrExcess3yPct: number | null;
        benchmarkMethod: string;
      };
    };
    const g = body.goal;

    expect(g.xirrOverallPct).not.toBeNull();

    expect(g.triCagrOverallPct).not.toBeNull();
    expect(g.triCagrOverallPct!).toBeGreaterThan(11);
    expect(g.triCagrOverallPct!).toBeLessThan(12.5);

    expect(g.xirrExcessOverallPct).not.toBeNull();
    expect(Math.abs(g.xirrExcessOverallPct! - (g.xirrOverallPct! - g.triCagrOverallPct!))).toBeLessThanOrEqual(0.11);

    expect(g.xirr3yPct).toBeNull();
    expect(g.triCagr3yPct).toBeNull();
    expect(g.xirrExcess3yPct).toBeNull();

    expect(g.benchmarkMethod).toContain("NIFTYBEES");
    expect(g.benchmarkMethod).toContain("understates");
  });

  test("W1.2: holdings WITHOUT stored TRI levels → the excess abstains honestly (nulls, never fabricated)", async () => {
    companyRows = [{ id: "c1", ticker: "TESTCO", price: 150 }];
    holdingRows = [{ quantity: 100, purchasePrice: 100, purchaseDate: "2021-01-04", companyId: "c1" }];
    const res = await GET();
    const body = (await res.json()) as { goal: { xirrOverallPct: number | null; triCagrOverallPct: number | null; xirrExcessOverallPct: number | null } };
    expect(body.goal.xirrOverallPct).not.toBeNull();
    expect(body.goal.triCagrOverallPct).toBeNull();
    expect(body.goal.xirrExcessOverallPct).toBeNull();
  });
});

describe("PUT /api/goal — the editable profile (every change logged)", () => {
  test("raising the SIP lowers the required pace (the control loop's premise) and logs the edit", async () => {
    await GET();
    const res = await PUT(
      new Request("http://localhost/api/goal", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ monthlySip: 25000, reason: "salary raise — the step-up lever" }),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { changed: string[]; goal: { profile: { monthlySip: number }; requiredCagrNowPct: number | null } };
    expect(body.changed).toContain("monthlySip");
    expect(body.goal.profile.monthlySip).toBe(25000);

    expect(body.goal.requiredCagrNowPct!).toBeLessThan(22.7);

    expect(goalProfileLogRows.some((r) => r.field === "monthlySip" && r.reason === "salary raise — the step-up lever")).toBe(true);
  });

  test("invalid horizonYears → 400; non-numeric SIP → 400; empty patch → changed []", async () => {
    await GET();
    const bad1 = await PUT(new Request("http://localhost/api/goal", { method: "PUT", body: JSON.stringify({ horizonYears: 999 }) }));
    expect(bad1.status).toBe(400);
    const bad2 = await PUT(new Request("http://localhost/api/goal", { method: "PUT", body: JSON.stringify({ monthlySip: "abc" }) }));
    expect(bad2.status).toBe(400);
    const none = await PUT(new Request("http://localhost/api/goal", { method: "PUT", body: JSON.stringify({}) }));
    expect(none.status).toBe(200);
    const bodyNone = (await none.json()) as { changed: string[] };
    expect(bodyNone.changed).toEqual([]);
  });

  test("Wave J3: PUT cashNow + taxSlabPct round-trips through the profile and logs both edits to the diary", async () => {
    await GET();
    const res = await PUT(
      new Request("http://localhost/api/goal", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cashNow: 250000, taxSlabPct: 20, reason: "Wave H3/H4 — the cash sleeve + the actual slab" }),
      }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      changed: string[];
      profile: { cashNow: number; taxSlabPct: number };
      goal: { profile: { cashNow: number; taxSlabPct: number }; valuation: { cashNow: number; corpusWithCash: number | null } };
    };

    expect(body.changed).toContain("cashNow");
    expect(body.changed).toContain("taxSlabPct");

    expect(body.profile.cashNow).toBe(250000);
    expect(body.profile.taxSlabPct).toBe(20);
    expect(body.goal.profile.cashNow).toBe(250000);
    expect(body.goal.profile.taxSlabPct).toBe(20);

    expect(body.goal.valuation.cashNow).toBe(250000);
    expect(body.goal.valuation.corpusWithCash).toBe(250000);

    expect(goalProfileLogRows.some((r) => r.field === "cashNow" && r.reason === "Wave H3/H4 — the cash sleeve + the actual slab")).toBe(true);
    expect(goalProfileLogRows.some((r) => r.field === "taxSlabPct" && r.reason === "Wave H3/H4 — the cash sleeve + the actual slab")).toBe(true);
  });

  test("Wave J3: the taxSlabPct bounds guard — a slab outside 1–100 is a 400, never a stored reading", async () => {
    await GET();
    const bad1 = await PUT(new Request("http://localhost/api/goal", { method: "PUT", body: JSON.stringify({ taxSlabPct: 150 }) }));
    expect(bad1.status).toBe(400);
    const bad2 = await PUT(new Request("http://localhost/api/goal", { method: "PUT", body: JSON.stringify({ taxSlabPct: 0 }) }));
    expect(bad2.status).toBe(400);

    const bad3 = await PUT(new Request("http://localhost/api/goal", { method: "PUT", body: JSON.stringify({ cashNow: -5 }) }));
    expect(bad3.status).toBe(400);
  });
});

const K9_DAY_MS = 86_400_000;

function k9Iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function buildK9EvidenceFixture(): void {
  const now = Date.now();
  const d1 = k9Iso(now - 450 * K9_DAY_MS);
  const d2 = k9Iso(now - 420 * K9_DAY_MS);
  for (let k = 1; k <= 60; k++) {
    const atD1 = k <= 30;
    const ticker = atD1 ? `A${String(k).padStart(2, "0")}` : `B${String(k - 30).padStart(2, "0")}`;
    const snapDate = atD1 ? d1 : d2;
    scoreSnapshotRows.push({ ticker, dateKey: snapDate, iiScore: k, qualityScore: k, compounderScore: k, ltis: k, mastersConsensus: null });
    stockPricePointRows.push({ ticker, dateKey: snapDate, close: 100 });
    stockPricePointRows.push({ ticker, dateKey: k9Iso(Date.parse(`${snapDate}T00:00:00Z`) + 366 * K9_DAY_MS), close: 100 + k });
  }
}

describe("GET /api/goal — Wave K9: the achievable-IR + measured-benchmark-vol legs", () => {
  test("the league + the measured TRI vol → shrunkIc 6/7, breadth 365.2, IR ≈16.38, edge ≈262.22pp (all hand-derived)", async () => {
    buildK9EvidenceFixture();

    const now = Date.now();
    const d1 = k9Iso(now - 450 * K9_DAY_MS);
    let level = 1000;
    for (let i = 0; i <= 60; i++) {
      benchmarkRowRows.push({ symbol: "NIFTY_50_TRI", dateKey: k9Iso(Date.parse(`${d1}T00:00:00Z`) + i * K9_DAY_MS), close: level, isTri: true, source: "niftybees-adjclose-proxy" });
      level *= Math.exp(i % 2 === 0 ? 0.01 : -0.01);
    }
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      goal: { truthPack: { baseRates: { achievableIr: { ir: number | null; shrunkIc: number | null; breadthPerYear: number | null; edgePct: number | null; note: string } } } };
    };
    const ir = body.goal.truthPack.baseRates.achievableIr;

    expect(ir.shrunkIc).not.toBeNull();
    expect(ir.shrunkIc!).toBeCloseTo(0.857143, 4);

    expect(ir.breadthPerYear).toBe(365.3);

    expect(ir.ir).not.toBeNull();
    expect(ir.ir!).toBeCloseTo(16.3824, 2);

    expect(ir.edgePct).toBe(262.26);

    expect(ir.note).toContain("measured NIFTY 50 TRI vol (16.01%/yr");
    expect(ir.note).toContain("262.26pp/yr");
  });

  test("the same league WITHOUT stored TRI closes → the edge leg abstains honestly (null, the note names the missing vol)", async () => {
    buildK9EvidenceFixture();
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      goal: { truthPack: { baseRates: { achievableIr: { ir: number | null; edgePct: number | null; note: string } } } };
    };
    const ir = body.goal.truthPack.baseRates.achievableIr;

    expect(ir.ir).not.toBeNull();
    expect(ir.ir!).toBeCloseTo(16.3824, 2);

    expect(ir.edgePct).toBeNull();
    expect(ir.note).toContain("waits for a measured NIFTY 50 TRI vol");
  });
});
