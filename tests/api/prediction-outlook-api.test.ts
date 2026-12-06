import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const mcRows: Row[] = [
  { ticker: "AAA", horizonMonths: 12, asOfKey: "2026-12-02", createdAt: new Date("2026-12-02T18:00:00Z"), baseAnnualPct: 11, p10AnnualPct: -10, p50AnnualPct: 10, p90AnnualPct: 30, lossProbPct: 22 },
  { ticker: "BBB", horizonMonths: 12, asOfKey: "2026-12-01", createdAt: new Date("2026-12-01T18:00:00Z"), baseAnnualPct: 8, p10AnnualPct: -20, p50AnnualPct: 25, p90AnnualPct: 45, lossProbPct: 31 },
];

const companies: Row[] = [
  { ticker: "AAA", name: "A Ltd", sector: "IT", price: 150 },
  { ticker: "BBB", name: "B Ltd", sector: "Energy", price: 220 },
];

const funds: Row[] = [
  {
    id: "fund-1",
    tier: "deep",
    schemeName: "Scheme One",
    fundHouse: "House A",
    category: "Large Cap",
    fundScore: 78,
    return3yCagrPct: 16,
    return5yCagrPct: 14,
    analysisJson: JSON.stringify({ riskMetrics: { volPct: 10 }, prediction: { label: "ON TRACK" } }),
  },
];

let sentimentFixture: { ok: boolean; snapshot: { label: string; scorePct: number } | null; itemCount: number } = {
  ok: false,
  snapshot: null,
  itemCount: 0,
};
let sentimentCalls: string[] = [];

const db = {
  monteCarloOutcome: fakeTable(mcRows),
  company: fakeTable(companies),
  mutualFund: fakeTable(funds),
};

const realSentimentModule = await import("../../src/lib/market-data/sentiment");
const realSentimentModuleSnapshot = { ...realSentimentModule };
const sentimentModule = () => ({
  ...realSentimentModule,
  scoreSentiment: async (ticker: string) => {
    sentimentCalls.push(ticker);
    return { ...sentimentFixture, itemCount: sentimentFixture.itemCount };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/sentiment", sentimentModule);
mock.module(require.resolve("@/lib/market-data/sentiment"), sentimentModule);

const { GET } = await import("../../src/app/api/prediction/outlook/route");
afterAll(() => {
  mock.module("@/lib/market-data/sentiment", () => ({ ...realSentimentModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/sentiment"), () => ({ ...realSentimentModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


beforeEach(() => {
  sentimentFixture = { ok: true, snapshot: { label: "POSITIVE", scorePct: 62 }, itemCount: 9 };
  sentimentCalls = [];
});

describe("GET /api/prediction/outlook", () => {
  test("stock rows ranked by p50, bands compounded, news tilt attached", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      stocks: {
        rows: Array<{
          ticker: string;
          name: string | null;
          asOfKey: string;
          y1BandPct: { bear: number | null; base: number | null; bull: number | null };
          y3BandPct: { bear: number | null; base: number | null; bull: number | null };
          newsTilt: { label: string; scorePct: number; items: number } | null;
        }>;
        note: string;
        asOfKeys: string[];
      };
      funds: { rows: Array<{ schemeName: string; baseAnnualPct: number | null; bearAnnualPct: number | null; bullAnnualPct: number | null; outlookLabel: string | null }>; note: string };
      disclaimer: string;
    };
    expect(body.ok).toBe(true);
    expect(body.stocks.rows.map((r) => r.ticker)).toEqual(["BBB", "AAA"]);
    const bbb = body.stocks.rows[0];
    expect(bbb.y1BandPct).toEqual({ bear: -20, base: 25, bull: 45 });
    expect(bbb.y3BandPct?.base).toBeCloseTo(95.3125, 3);
    expect(bbb.newsTilt).toEqual({ label: "POSITIVE", scorePct: 62, items: 9 });
    expect(body.stocks.note).toContain("10,000 seeded paths");
    expect(body.funds.rows).toHaveLength(1);
    const fund = body.funds.rows[0];
    expect(fund.schemeName).toBe("Scheme One");
    expect(fund.baseAnnualPct).toBe(16);
    expect(fund.bearAnnualPct).toBe(3.5);
    expect(fund.bullAnnualPct).toBe(28.5);
    expect(fund.outlookLabel).toBe("ON TRACK");
    expect(body.funds.note).toContain("halfway toward its category's median");
    expect(body.disclaimer).toContain("not advice");
    expect(sentimentCalls).toEqual(["BBB", "AAA"]);
  });

  test("empty stored distributions → both lists honest-empty with the fill-themselves notes", async () => {
    const emptyDb = { monteCarloOutcome: fakeTable([]), company: fakeTable([]), mutualFund: fakeTable([]) };
    mock.module("@/lib/db", () => ({ db: emptyDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: emptyDb }));
    const fresh = await import(`../../src/app/api/prediction/outlook/route?iso=${("empty" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; stocks: { rows: Array<unknown>; note: string }; funds: { rows: Array<unknown>; note: string } };
    expect(body.ok).toBe(true);
    expect(body.stocks.rows).toEqual([]);
    expect(body.stocks.note).toContain("No stored forward-return distributions yet");
    expect(body.funds.rows).toEqual([]);
    expect(body.funds.note).toContain("No deep-studied funds yet");
    expect(sentimentCalls).toEqual([]);
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("sentiment leg failure → newsTilt stays null, the row still answers", async () => {
    sentimentFixture = { ok: false, snapshot: null, itemCount: 0 };
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { stocks: { rows: Array<{ newsTilt: unknown }> } };
    expect(body.stocks.rows.every((r) => r.newsTilt === null)).toBe(true);
  });
});

