import { beforeEach, describe, expect, mock, test } from "bun:test";

interface SnapshotRow {
  ticker: string;
  dateKey: string;
  mukherjeaScore: number | null;
  lynchScore: number | null;
  mastersConsensus: number | null;
}
interface PointRow { ticker: string; dateKey: string; close: number }

const DAY = 86_400_000;
const MONTH = 30.44 * DAY;

let snapshotRows: SnapshotRow[] = [];
let pointRows: PointRow[] = [];

let appSettingRows: Map<string, { key: string; value: string }> = new Map();
let weightLearnLogRows: Array<{ fromVersion: number; toVersion: number; changesJson: string; summary: string; trigger: string }> = [];

const db = {
  scoreSnapshotRow: {
    findMany: async ({ where }: { where?: { dateKey?: { lte: string } } }) => {
      const cutoff = where?.dateKey?.lte;
      const rows = cutoff ? snapshotRows.filter((r) => r.dateKey <= cutoff) : snapshotRows.slice();
      return rows.sort((a, b) => (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : a.ticker < b.ticker ? -1 : 1));
    },
  },
  stockPricePoint: {
    findMany: async ({ where }: { where: { ticker: string } }) =>
      pointRows.filter((p) => p.ticker === where.ticker).sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)),
  },
  appSetting: {
    findUnique: async ({ where }: { where: { key: string } }) => appSettingRows.get(where.key) ?? null,
    upsert: async ({ where, create }: { where: { key: string }; create: { key: string; value: string } }) => {
      appSettingRows.set(where.key, { key: where.key, value: create.value });
      return appSettingRows.get(where.key);
    },
  },
  weightLearnLog: {
    create: async ({ data }: { data: { fromVersion: number; toVersion: number; changesJson: string; summary: string; trigger: string } }) => {
      weightLearnLogRows.push(data);
      return data;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ROUTE_PATH = require.resolve("../../src/app/api/score-evidence/route");
const { GET, POST } = (await import(ROUTE_PATH + "?iso=score-evidence-api-test")) as {
  GET: () => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
};

const json = async (r: Promise<Response> | Response) => {
  const res = await r;
  return res.json() as Promise<Record<string, unknown>>;
};

const dateKeyOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const snap = (ticker: string, consensus: number, mukherjea: number): SnapshotRow => {
  const dateKey = dateKeyOf(Date.now() - 15 * MONTH);
  return {
    ticker,
    dateKey,
    mukherjeaScore: mukherjea,
    lynchScore: null,
    mastersConsensus: consensus,
  };
};

const closes = (ticker: string, start: number, end: number) => {
  const out: PointRow[] = [];
  const from = Date.now() - 16 * MONTH;
  const days = Math.round((Date.now() - from) / DAY);
  for (let i = 0; i <= days; i++) {
    const close = start + ((end - start) * i) / days;
    out.push({ ticker, dateKey: dateKeyOf(from + i * DAY), close: Number(close.toFixed(4)) });
  }
  return out;
};

describe("GET /api/score-evidence", () => {
  beforeEach(() => {
    snapshotRows = [];
    pointRows = [];
    appSettingRows = new Map();
    weightLearnLogRows = [];
  });

  test("an empty store → the honest empty response (HTTP 200, never an error)", async () => {
    const body = await json(GET());
    expect(body.error).toBeUndefined();
  });

  test("a monotone score→return ladder: the consensus IC is positive; the masters each get their own result; the caveat rides along", async () => {

    const tickers = Array.from({ length: 10 }, (_, i) => `LAD${i}`);
    snapshotRows = tickers.map((t, i) => snap(t, 10 + i * 10, 10 + i * 10));
    pointRows = tickers.flatMap((t, i) => closes(t, 100, 100 * (1 + (i + 1) * 0.03)));

    const body = await json(GET()) as {
      perMaster?: Array<{ master: string; evidence: Record<string, { rankIc: number } | null> }>;
      consensus?: Record<string, { rankIc: number } | null>;
      caveats?: string[];
    };
    expect(body.perMaster).toBeTruthy();

    expect(body.consensus!["12m"]!.rankIc).toBeGreaterThan(0.5);

    const mukh = body.perMaster!.find((m) => m.master === "mukherjeaScore");
    expect(mukh).toBeTruthy();
    expect(mukh!.evidence["12m"]!.rankIc).toBeGreaterThan(0.5);

    const lynch = body.perMaster!.find((m) => m.master === "lynchScore");
    expect(lynch!.evidence["12m"]).toBeNull();

    expect((body.caveats ?? []).join(" ")).toContain("delisted losers are absent");
  });

  test("the 6m maturity cutoff: a row dated TODAY never joins (immature rows are not evidence)", async () => {
    const fresh = { ...snap("FRESH", 80, 80), dateKey: dateKeyOf(Date.now()) };
    snapshotRows = [snap("OLD", 50, 50), fresh];
    pointRows = [...closes("OLD", 100, 120), ...closes("FRESH", 100, 120)];

    const body = await json(GET()) as {
      read?: { rowsRead?: number };
    };
    expect(body.read?.rowsRead).toBe(1);
  });
});

describe("POST /api/score-evidence — the master-evidence writer (v1.9.3, G-2)", () => {
  beforeEach(() => {
    snapshotRows = [];
    pointRows = [];
    appSettingRows = new Map();
    weightLearnLogRows = [];
  });

  test("any action other than learn → HTTP 400 with the honest error", async () => {
    const res = await POST(new Request("http://localhost/api/score-evidence", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "nope" }),
    }));
    expect(res.status).toBe(400);
  });

  test("an empty store → learned:false, honest reason, no store write, never an error", async () => {
    const res = await POST(new Request("http://localhost/api/score-evidence", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn" }),
    }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { learned?: boolean; reason?: string };
    expect(body.learned).toBe(false);
    expect(body.reason).toContain("no master has");
    expect(appSettingRows.has("master-evidence")).toBe(false);
    expect(weightLearnLogRows.length).toBe(0);
  });

  test("a monotone ladder: mukherjea is written under the ROW id \"coffee-can\" with the raw win rate + n, and the log row carries the trigger", async () => {
    const tickers = Array.from({ length: 10 }, (_, i) => `LAD${i}`);
    snapshotRows = tickers.map((t, i) => snap(t, 10 + i * 10, 10 + i * 10));
    pointRows = tickers.flatMap((t, i) => closes(t, 100, 100 * (1 + (i + 1) * 0.03)));

    const res = await POST(new Request("http://localhost/api/score-evidence", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn" }),
    }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      learned?: boolean;
      mastersWritten?: number;
      store?: Record<string, { hitRate: number; n: number; scoreVariance?: number | null }>;
      changes?: Array<{ master: string; horizon: string; hitRate: number; n: number }>;
    };
    expect(body.learned).toBe(true);
    expect(body.mastersWritten).toBe(1);

    expect(body.store!["coffee-can"]).toEqual({ hitRate: 1, n: 10, scoreVariance: 8250 / 9 });
    expect(body.changes![0]).toMatchObject({ master: "coffee-can", horizon: "12m", hitRate: 1, n: 10 });

    const stored = appSettingRows.get("master-evidence");
    expect(stored).toBeTruthy();
    expect(JSON.parse(stored!.value)).toEqual({ "coffee-can": { hitRate: 1, n: 10, scoreVariance: 8250 / 9 } });

    expect(weightLearnLogRows.length).toBe(1);
    expect(weightLearnLogRows[0].trigger).toBe("master-evidence-learn");
    expect(weightLearnLogRows[0].summary).toContain("coffee-can");
  });

  test("an existing record is MERGED, not wiped (masters below the floor keep their previous record)", async () => {
    appSettingRows.set("master-evidence", {
      key: "master-evidence",
      value: JSON.stringify({ "peter-lynch": { hitRate: 0.62, n: 34 } }),
    });
    const tickers = Array.from({ length: 10 }, (_, i) => `LAD${i}`);
    snapshotRows = tickers.map((t, i) => snap(t, 10 + i * 10, 10 + i * 10));
    pointRows = tickers.flatMap((t, i) => closes(t, 100, 100 * (1 + (i + 1) * 0.03)));

    const res = await POST(new Request("http://localhost/api/score-evidence", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "learn" }),
    }));
    const body = (await res.json()) as { learned?: boolean; store?: Record<string, { hitRate: number; n: number; scoreVariance?: number | null }> };
    expect(body.learned).toBe(true);

    expect(body.store!["peter-lynch"]).toEqual({ hitRate: 0.62, n: 34 });

    expect(body.store!["coffee-can"]).toEqual({ hitRate: 1, n: 10, scoreVariance: 8250 / 9 });
  });
});
