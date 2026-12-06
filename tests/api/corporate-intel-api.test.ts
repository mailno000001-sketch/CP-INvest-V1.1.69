import { beforeEach, describe, expect, mock, test } from "bun:test";
import { queryRows, type Row, type Seed } from "../helpers/fake-prisma-db";

const MODEL_TABLES = [
  "company", "segmentResult", "capexProject", "subsidiaryFinancial", "bulkBlockDeal",
  "ratingActionRow", "marketIndicatorPoint", "indexRebalanceEvent", "stockPricePoint",
  "corporateActionRow", "shortInterestRow", "slbBhavcopyRow", "foBhavcopyRow",
  "bhavcopyArchiveRow",

  "participantOiRow", "fdaApprovalRow", "quarterlyBalanceSheetRow",

  "legalProceedingRow",
] as const;

let seed: Seed = {};

function fakeDbOf(): Record<string, unknown> {
  const db: Record<string, Record<string, unknown>> = {};
  for (const t of MODEL_TABLES) {
    db[t] = {
      findMany: async (q?: { where?: Row; orderBy?: unknown; take?: number }) =>
        queryRows(seed[t] ?? [], q).map((r) => ({ ...r })),
      findFirst: async (q?: { where?: Row; orderBy?: unknown; take?: number }) =>
        queryRows(seed[t] ?? [], q)[0] ?? null,
      findUnique: async (q?: { where?: Row }) => {
        const w = (q?.where ?? {}) as Row;
        const [k, v] = Object.entries(w)[0] ?? [null, null];
        if (k == null) return null;
        return (seed[t] ?? []).find((r) => r[k] === v) ?? null;
      },
    };
  }
  return db as Record<string, unknown>;
}

mock.module("@/lib/db", () => ({ db: fakeDbOf() }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDbOf() }));

const ROUTE_PATH = require.resolve("../../src/app/api/corporate-intel/route");
if (require.cache[ROUTE_PATH]) delete require.cache[ROUTE_PATH];
const { GET } = (await import(ROUTE_PATH + "?iso=corporate-intel-w4a-test")) as typeof import(
  "../../src/app/api/corporate-intel/route"
);

const DAY = 86_400_000;
const dayKey = (offsetDays: number, from = "2026-10-31"): string =>
  new Date(Date.parse(`${from}T00:00:00Z`) + offsetDays * DAY).toISOString().slice(0, 10);

const SHORT_AS_OF = "2026-10-31";

beforeEach(() => {
  seed = {};
});

function seedBearFixture(): void {
  seed.company = [
    {
      ticker: "BEARCO",
      name: "Bear Industries",
      financials: [{ year: 2025, pat: 1000, revenue: 5000 }],
    },
  ];
  seed.shortInterestRow = [

    { symbol: "BEARCO", dateKey: dayKey(-30), shortQty: BigInt(100_000), shortValueCr: 12.5, pctOfEquity: 1.2 },

    { symbol: "BEARCO", dateKey: SHORT_AS_OF, shortQty: BigInt(130_000), shortValueCr: 16.25, pctOfEquity: 1.75 },

    { symbol: "SHORT2", dateKey: SHORT_AS_OF, shortQty: BigInt(500_000), shortValueCr: 40, pctOfEquity: 0.9 },

    { symbol: "STALECO", dateKey: dayKey(-45), shortQty: BigInt(10_000), shortValueCr: 1, pctOfEquity: 0.1 },
  ];
  seed.slbBhavcopyRow = [
    { symbol: "BEARCO", dateKey: SHORT_AS_OF, lendableQty: BigInt(1_000_000), borrowedQty: BigInt(600_000), lendingFeePct: 12.5 },
    { symbol: "SLBHI", dateKey: SHORT_AS_OF, lendableQty: BigInt(500_000), borrowedQty: BigInt(50_000), lendingFeePct: 3 },
  ];
  seed.subsidiaryFinancial = [
    { parentTicker: "BEARCO", subsidiaryName: "Bleeding Retail Pvt Ltd", patCr: -500, revenueCr: 2_500, ownershipPct: 100 },
    { parentTicker: "BEARCO", subsidiaryName: "Healthy Logistics Pvt Ltd", patCr: 120, revenueCr: 800, ownershipPct: 100 },
  ];
}

async function getBody(): Promise<{
  ok: boolean;
  bearEvidence: {
    shortInterest: { asOfKey: string | null; topRows: Array<{ symbol: string; shortQty: number; shortValueCr: number | null; pctOfEquity: number | null; change30dPct: number | null }>; note: string };
    slbUtilization: { asOfKey: string | null; topRows: Array<{ symbol: string; utilizationPct: number; lendingFeePct: number | null; borrowedQty: number; lendableQty: number }>; note: string };
    subsidiaryStress: { rows: Array<{ parentTicker: string; stressScore: 0 | 1 | 2 | null; lossPct: number | null; lossMakers: string[]; note: string }>; note: string };
    sourceNote: string;
    error: string | null;
  };
}> {
  const res = await GET();
  expect(res.status).toBe(200);
  return (await res.json()) as ReturnType<typeof getBody> extends Promise<infer T> ? T : never;
}

describe("GET /api/corporate-intel — the Wave 4 E bear-evidence panel", () => {
  test("leg 1 (short interest): the newest session serves, sorted by ₹ value, each vs its own ~30-day-earlier row", async () => {
    seedBearFixture();
    const body = await getBody();

    expect(body.ok).toBe(true);
    const si = body.bearEvidence.shortInterest;
    expect(si.asOfKey).toBe(SHORT_AS_OF);

    expect(si.topRows.map((r) => r.symbol)).toEqual(["SHORT2", "BEARCO"]);

    const bear = si.topRows[1]!;
    expect(bear.shortQty).toBe(130_000);
    expect(bear.shortValueCr).toBe(16.25);
    expect(bear.pctOfEquity).toBe(1.75);
    expect(bear.change30dPct).toBeCloseTo(30, 6);

    expect(si.topRows[0]!.change30dPct).toBeNull();

    expect(si.topRows.some((r) => r.symbol === "STALECO")).toBe(false);
  });

  test("leg 2 (SLB utilization): borrowed ÷ lendable, sorted desc, the fee carried beside it", async () => {
    seedBearFixture();
    const body = await getBody();

    const slb = body.bearEvidence.slbUtilization;
    expect(slb.asOfKey).toBe(SHORT_AS_OF);
    expect(slb.topRows.map((r) => r.symbol)).toEqual(["BEARCO", "SLBHI"]);

    expect(slb.topRows[0]!.utilizationPct).toBe(60);
    expect(slb.topRows[0]!.lendingFeePct).toBe(12.5);
    expect(slb.topRows[0]!.borrowedQty).toBe(600_000);
    expect(slb.topRows[0]!.lendableQty).toBe(1_000_000);

    expect(slb.topRows[1]!.utilizationPct).toBe(10);
  });

  test("leg 3 (subsidiary stress): Σ|loss-maker PAT| ÷ consolidated PAT — the score-2 band, loss-makers named", async () => {
    seedBearFixture();
    const body = await getBody();

    const subs = body.bearEvidence.subsidiaryStress;
    expect(subs.rows).toHaveLength(1);
    const row = subs.rows[0]!;
    expect(row.parentTicker).toBe("BEARCO");

    expect(row.stressScore).toBe(2);
    expect(row.lossPct).toBeCloseTo(50, 6);
    expect(row.lossMakers).toEqual(["Bleeding Retail Pvt Ltd"]);
    expect(row.note).toContain("Loss-makers (1)");
  });

  test("the panel's source note labels every leg's data source (the honest-label law)", async () => {
    seedBearFixture();
    const body = await getBody();

    expect(body.bearEvidence.error).toBeNull();
    expect(body.bearEvidence.sourceNote).toContain("NSE short-selling disclosure (ShortInterestRow");
    expect(body.bearEvidence.sourceNote).toContain("SlbBhavcopyRow");
    expect(body.bearEvidence.sourceNote).toContain("subsidiary-stress engine");
  });

  test("a parent with NO consolidated financials abstains honestly (stressScore null — never a guessed ratio)", async () => {
    seed.company = [{ ticker: "NOFYCO", name: "No Financials Co", financials: [] }];
    seed.subsidiaryFinancial = [
      { parentTicker: "NOFYCO", subsidiaryName: "Bleeding Unit Pvt Ltd", patCr: -300, revenueCr: 900, ownershipPct: 100 },
    ];
    const body = await getBody();

    const row = body.bearEvidence.subsidiaryStress.rows[0]!;
    expect(row.parentTicker).toBe("NOFYCO");
    expect(row.stressScore).toBeNull();
    expect(row.lossPct).toBeNull();
    expect(row.note).toContain("CONSOLIDATED PAT MISSING");
  });

  test("empty tables → the panel's own honest not-stored-yet notes, ok:true, no 500, nothing guessed", async () => {
    const body = await getBody();

    expect(body.ok).toBe(true);
    expect(body.bearEvidence.error).toBeNull();
    expect(body.bearEvidence.shortInterest.asOfKey).toBeNull();
    expect(body.bearEvidence.shortInterest.topRows).toEqual([]);
    expect(body.bearEvidence.shortInterest.note).toContain("no short-selling disclosure rows stored yet");
    expect(body.bearEvidence.slbUtilization.asOfKey).toBeNull();
    expect(body.bearEvidence.slbUtilization.note).toContain("no SLB session rows stored yet");
    expect(body.bearEvidence.subsidiaryStress.rows).toEqual([]);
    expect(body.bearEvidence.subsidiaryStress.note).toContain("no subsidiary rows stored yet");
  });
});

describe("GET /api/corporate-intel — BigInt columns serialize (v1.1.51 regression)", () => {
  test("bulk/block deal quantity + F&O open interest rows: HTTP 200, ok:true, numbers on the wire — never the BigInt 500 crash", async () => {
    seed.bulkBlockDeal = [
      {
        id: "d1",
        dateKey: "2026-10-30",
        dealType: "BLOCK",
        ticker: "RELIANCE",
        companyName: "Reliance Industries Ltd",
        buyerName: "Goldman Sachs (Singapore) Pte",
        sellerName: "Mukesh Dhirubhai Ambani HUF",
        quantity: BigInt(1_234_567),
        priceRupees: 2900.5,
        valueCr: 358.1,
        sourceUrl: "https://nseindia.com/block-deals",
      },
    ];
    seed.foBhavcopyRow = [
      { id: "f1", dateKey: "2026-10-30", symbol: "RELIANCE", instrument: "FUTSTK", expiryDateKey: "2026-10-29", settlePrice: 2910, closePrice: 2905, openInterest: BigInt(40_000) },
      { id: "f2", dateKey: "2026-10-30", symbol: "RELIANCE", instrument: "FUTSTK", expiryDateKey: "2026-11-26", settlePrice: 2915, closePrice: 2910, openInterest: BigInt(9_000_000) },
      { id: "f3", dateKey: "2026-10-30", symbol: "NIFTY", instrument: "FUTIDX", expiryDateKey: "2026-11-26", settlePrice: 25_100, closePrice: 25_090, openInterest: BigInt(5_000_000) },
    ];
    seed.bhavcopyArchiveRow = [{ symbol: "RELIANCE", series: "EQ", dateKey: "2026-10-30", close: 2900 }];

    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      deals: Array<{ quantity: number | string | null }>;
      fo: {
        basis: { rows: Array<{ symbol: string; openInterest?: unknown }> };
        rollover: { rows: Array<{ symbol: string; nearOi?: unknown; nextOi?: unknown }> };
      };
    };
    expect(body.ok).toBe(true);
    expect(body.deals).toHaveLength(1);
    expect(Number(body.deals[0]!.quantity)).toBe(1_234_567);
    const relBasis = body.fo.basis.rows.find((r) => r.symbol === "RELIANCE");
    expect(Number(relBasis?.openInterest)).toBe(40_000);
    const relRoll = body.fo.rollover.rows.find((r) => r.symbol === "RELIANCE");
    expect(relRoll).toBeDefined();
    expect(typeof relRoll!.nearOi).toBe("number");
    expect(relRoll!.nearOi).toBe(40_000);
    expect(relRoll!.nextOi).toBe(9_000_000);
  });
});
