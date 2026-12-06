import { beforeEach, describe, expect, mock, test } from "bun:test";

interface CaRow {
  ticker: string;
  kind: string;
  valueCr: number | null;
  occurredAt: Date;
}

let caRows: CaRow[] = [];
let sastRows: Array<{ ticker: string; type: string; valueCr: number | null; occurredAt: Date }> = [];
let liveRow: { ticker: string; name: string; sector: string | null; price: number | null; pe: number | null; marketCapCr: number | null } | null = null;
const SIX_MONTHS_MS = 183 * 86_400_000;

const db = {
  company: {

    findUnique: async () => null,
  },
  liveStock: {
    findUnique: async () => liveRow,
  },
  researchResult: {
    findUnique: async () => null,
  },
  orderWin: {
    findMany: async () => [],
  },
  scoreSnapshotRow: {
    findFirst: async () => null,
  },
  stockPricePoint: {
    findMany: async () => [],
  },
  sastTrade: {
    findMany: async ({ where }: { where: { ticker: string; occurredAt: { gte: Date } } }) =>
      sastRows.filter((r) => r.ticker === where.ticker && r.occurredAt.getTime() >= where.occurredAt.gte.getTime()),
  },
  corporateActionRow: {
    findMany: async ({ where }: { where: { ticker: string; occurredAt: { gte: Date } } }) =>
      caRows.filter((r) => r.ticker === where.ticker && r.occurredAt.getTime() >= where.occurredAt.gte.getTime()),
  },

  analystEstimateSnapshot: { findMany: async () => [] },
  marketFlowDay: { findMany: async () => [], count: async () => 0 },
  marketIndicatorPoint: { findMany: async () => [] },
  surveillanceFlag: { findMany: async () => [] },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const PI_PATH = require.resolve("@/lib/prediction-inputs");
const realPredictionInputs = await import(PI_PATH + "?iso=prediction-corporate-action-test");
mock.module("@/lib/prediction-inputs", () => realPredictionInputs);
if (require.cache[PI_PATH]) delete require.cache[PI_PATH];

const ROUTE_PATH = require.resolve("../../src/app/api/prediction/route");
const { GET: predictionGET } = (await import(ROUTE_PATH + "?iso=prediction-corporate-action-test")) as {
  GET: (request: Request) => Promise<Response>;
};

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();
const TICKER = "TESTCO";

beforeEach(() => {
  caRows = [];
  sastRows = [];
  liveRow = { ticker: TICKER, name: "Test Company", sector: null, price: 500, pe: null, marketCapCr: 1000 };
});

describe("GET /api/prediction?ticker — corporateActionTiltPct (task 25-a)", () => {
  test("BUYBACK (+1×) + DIVIDEND (+0.5×) − RIGHTS (0.5×) vs mcap → the raw tilt echoed in inputs", async () => {
    const now = Date.now();
    caRows = [
      { ticker: TICKER, kind: "BUYBACK", valueCr: 100, occurredAt: new Date(now - 10 * 86_400_000) },
      { ticker: TICKER, kind: "DIVIDEND", valueCr: 100, occurredAt: new Date(now - 20 * 86_400_000) },
      { ticker: TICKER, kind: "RIGHTS", valueCr: 100, occurredAt: new Date(now - 30 * 86_400_000) },

      { ticker: TICKER, kind: "BONUS", valueCr: 999, occurredAt: new Date(now - 40 * 86_400_000) },
      { ticker: TICKER, kind: "SPLIT", valueCr: 999, occurredAt: new Date(now - 41 * 86_400_000) },
      { ticker: TICKER, kind: "DELISTING", valueCr: 500, occurredAt: new Date(now - 42 * 86_400_000) },
    ];

    const res = await predictionGET(req(`http://localhost/api/prediction?ticker=${TICKER}`));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.inputs.corporateActionTiltPct).toBe(10);

    expect(d.inputs.insiderNetPct).toBeNull();

    expect(d.prediction.usable).toBe(false);
    expect(d.prediction.insufficientReason).toContain("never fabricated");
  });

  test("OUT-OF-WINDOW rows (> 183 days) are excluded — 6m window honesty", async () => {
    const now = Date.now();
    caRows = [
      { ticker: TICKER, kind: "BUYBACK", valueCr: 100, occurredAt: new Date(now - 10 * 86_400_000) },
      { ticker: TICKER, kind: "BUYBACK", valueCr: 400, occurredAt: new Date(now - (SIX_MONTHS_MS / 86_400_000 + 5) * 86_400_000) },
    ];
    const d = await json(await predictionGET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.inputs.corporateActionTiltPct).toBe(10);
  });

  test("no corporate actions → null tilt (no term, never zero-fabricated)", async () => {
    const d = await json(await predictionGET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.inputs.corporateActionTiltPct).toBeNull();
  });

  test("no market cap → null tilt even with rows (size unknown, never divided by nothing)", async () => {
    liveRow = { ...liveRow!, marketCapCr: null };
    caRows = [{ ticker: TICKER, kind: "BUYBACK", valueCr: 100, occurredAt: new Date() }];
    const d = await json(await predictionGET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.inputs.corporateActionTiltPct).toBeNull();
  });

  test("rows without ANY disclosed value stay null (null-honest, not zero)", async () => {
    caRows = [{ ticker: TICKER, kind: "DELISTING", valueCr: null, occurredAt: new Date() }];
    const d = await json(await predictionGET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.inputs.corporateActionTiltPct).toBeNull();
  });

  test("missing ticker → honest 400", async () => {
    const res = await predictionGET(req("http://localhost/api/prediction"));
    expect(res.status).toBe(400);
    const d = await json(res);
    expect(d.error).toContain("ticker");
  });

  test("insiderNetPct computed alongside (buys − sells vs mcap) — both echoes present", async () => {
    const now = Date.now();
    sastRows = [
      { ticker: TICKER, type: "BUY", valueCr: 200, occurredAt: new Date(now - 10 * 86_400_000) },
      { ticker: TICKER, type: "SELL", valueCr: 50, occurredAt: new Date(now - 12 * 86_400_000) },
    ];
    caRows = [{ ticker: TICKER, kind: "BUYBACK", valueCr: 100, occurredAt: new Date(now - 5 * 86_400_000) }];
    const d = await json(await predictionGET(req(`http://localhost/api/prediction?ticker=${TICKER}`)));
    expect(d.inputs.insiderNetPct).toBe(15);
    expect(d.inputs.corporateActionTiltPct).toBe(10);
  });
});
