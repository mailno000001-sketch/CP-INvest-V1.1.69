import { beforeEach, describe, expect, mock, test } from "bun:test";

interface SnapRow {
  ticker: string;
  dateKey: string;
  iiScore: number | null;
  qualityScore: number | null;
  compounderScore: number | null;
  verdict: string | null;
  ltis: number | null;
  mukherjeaScore: number | null;
  lynchScore: number | null;
  mastersConsensus: number | null;
}

interface ChangelogRow {
  id: string;
  ticker: string;
  dateKey: string;
  scoreKind: string;
  fromScore: number;
  toScore: number;
  reasonJson: string;
  createdAt: Date;
}

let snapRows: SnapRow[] = [];
let changelogRows: ChangelogRow[] = [];

const db = {
  scoreSnapshotRow: {
    findMany: async ({ where, take }: { where: { ticker: string }; orderBy: unknown; take: number }) => {
      void 0;
      return snapRows
        .filter((s) => s.ticker === where.ticker)
        .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
        .slice(0, take)
        .map((s) => ({ ...s }));
    },
  },
  scoreChangelog: {
    findMany: async ({ where, take }: { where: { ticker: string }; orderBy: unknown; take: number }) => {
      void 0;
      return changelogRows
        .filter((r) => r.ticker === where.ticker)
        .sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.createdAt.getTime() - a.createdAt.getTime())
        .slice(0, take)
        .map((r) => ({ ...r }));
    },
  },
  watchlistItem: {
    findUnique: async () => null,
  },
  liveStock: {
    findUnique: async () => ({ name: "Test Co Ltd" }),
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const AS_PATH = require.resolve("@/lib/market-data/alerts-service");
const FRESH_AS = await import(AS_PATH + "?iso=score-history-api-test-as");
mock.module(AS_PATH, () => FRESH_AS);
mock.module("@/lib/market-data/alerts-service", () => FRESH_AS);
if (require.cache[AS_PATH]) delete require.cache[AS_PATH];
const SC_PATH = require.resolve("@/lib/engine/score-changelog");
const FRESH_SC = await import(SC_PATH + "?iso=score-history-api-test-sc");
mock.module(SC_PATH, () => FRESH_SC);
mock.module("@/lib/engine/score-changelog", () => FRESH_SC);
if (require.cache[SC_PATH]) delete require.cache[SC_PATH];

const ROUTE_PATH = require.resolve("../../src/app/api/score-history/route");
const { GET } = (await import(ROUTE_PATH + "?iso=score-history-api-test")) as {
  GET: (request: Request) => Promise<Response>;
};

const json = async (r: Response) => r.json();
const req = (ticker: string) => new Request(`http://localhost/api/score-history?ticker=${encodeURIComponent(ticker)}`);

beforeEach(() => {
  snapRows = [];
  changelogRows = [];
});

describe("GET /api/score-history — input validation + honest empty state", () => {
  test("missing ?ticker → 400", async () => {
    const res = await GET(new Request("http://localhost/api/score-history"));
    expect(res.status).toBe(400);
  });

  test("unknown ticker → 200 with the honest empty series (nothing guessed)", async () => {
    const res = await GET(req("NOHISTORY"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.ticker).toBe("NOHISTORY");
    expect(body.name).toBe("Test Co Ltd");
    expect(body.snapshots).toEqual([]);
    expect(body.trend.direction).toBe("UNKNOWN");

    expect(Object.keys(body.masterDeltas)).toHaveLength(4);
    for (const v of Object.values(body.masterDeltas) as (number | null)[]) expect(v).toBeNull();

    expect(Object.keys(body.masterSparkline)).toHaveLength(4);
    for (const s of Object.values(body.masterSparkline) as unknown[][][]) expect(s).toEqual([]);
    expect(body.changelog).toEqual([]);
  });
});

describe("GET /api/score-history — the master layers (v4.24.0)", () => {
  test("two dated snapshots → masterDeltas (first→last) + ascending masterSparkline + parsed changelog", async () => {
    snapRows = [
      {
        ticker: "TESTCO",
        dateKey: "2026-10-10",
        iiScore: 74,
        qualityScore: null,
        compounderScore: null,
        verdict: null,
        ltis: null,
        mukherjeaScore: null,
        lynchScore: 74,
        mastersConsensus: 68,
      },
      {
        ticker: "TESTCO",
        dateKey: "2026-10-11",
        iiScore: 71,
        qualityScore: null,
        compounderScore: null,
        verdict: null,
        ltis: null,
        mukherjeaScore: null,
        lynchScore: 58,
        mastersConsensus: 61,
      },
    ];
    changelogRows = [
      {
        id: "c1",
        ticker: "TESTCO",
        dateKey: "2026-10-11",
        scoreKind: "peter-lynch",
        fromScore: 74,
        toScore: 58,
        reasonJson: JSON.stringify({ delta: -16, why: "LYNCH fell 74→58 (−16)" }),
        createdAt: new Date("2026-10-11T13:15:00Z"),
      },
      {
        id: "c2",
        ticker: "TESTCO",
        dateKey: "2026-10-11",
        scoreKind: "consensus",
        fromScore: 68,
        toScore: 61,
        reasonJson: JSON.stringify({ delta: -7, why: "consensus 68→61 (−7): biggest mover LYNCH −16" }),
        createdAt: new Date("2026-10-11T13:15:01Z"),
      },
    ];
    const res = await GET(req("testco"));
    expect(res.status).toBe(200);
    const body = await json(res);

    expect(body.snapshots).toHaveLength(2);
    expect(body.snapshots[0].dateKey).toBe("2026-10-11");
    expect(body.trend.direction).toBe("DOWN");

    expect(body.masterDeltas["peter-lynch"]).toBe(-16);
    expect(body.masterDeltas["consensus"]).toBe(-7);
    expect(body.masterDeltas["coffee-can"]).toBeNull();

    expect(body.masterSparkline["peter-lynch"]).toEqual([
      { dateKey: "2026-10-10", value: 74 },
      { dateKey: "2026-10-11", value: 58 },
    ]);
    expect(body.masterSparkline["consensus"][1]).toEqual({ dateKey: "2026-10-11", value: 61 });

    expect(body.changelog).toHaveLength(2);
    const consensus = body.changelog.find((c: { scoreKind: string }) => c.scoreKind === "consensus");
    expect(consensus.fromScore).toBe(68);
    expect(consensus.toScore).toBe(61);
    expect(consensus.delta).toBe(-7);
    expect(consensus.why).toBe("consensus 68→61 (−7): biggest mover LYNCH −16");
  });

  test("a corrupt reasonJson never breaks the read (delta/why degrade to null)", async () => {
    changelogRows = [
      {
        id: "c-bad",
        ticker: "TESTCO",
        dateKey: "2026-10-11",
        scoreKind: "peter-lynch",
        fromScore: 74,
        toScore: 58,
        reasonJson: "{not-json",
        createdAt: new Date(),
      },
    ];
    const res = await GET(req("TESTCO"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.changelog).toHaveLength(1);
    expect(body.changelog[0].delta).toBeNull();
    expect(body.changelog[0].why).toBeNull();
    expect(body.changelog[0].fromScore).toBe(74);
  });
});
