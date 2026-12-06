import { beforeEach, describe, expect, mock, test } from "bun:test";

interface AlertRow {
  id: string;
  key: string;
  ticker: string;
  severity: string;
  title: string;
  detail: string;
  dateKey: string;
  readAt: Date | null;
  createdAt: Date;
}

interface SnapRow {
  id: string;
  ticker: string;
  dateKey: string;
  iiScore: number | null;
  qualityScore: number | null;
  compounderScore: number | null;
  verdict: string | null;
  ltis: number | null;

  mukherjeaScore?: number | null;
  lynchScore?: number | null;
  mastersConsensus?: number | null;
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

const alertRows: AlertRow[] = [];
const snapRows: SnapRow[] = [];
const changelogRows: ChangelogRow[] = [];
const watchRows: Array<{ id: string; ticker: string; name: string; note: string | null; addedAt: Date }> = [];
let alertSeq = 0;

const liveIndex: Array<{ ticker: string; name: string; price: number | null; week52Low: number | null; week52High: number | null; marketCapCr: number | null }> = [];

const companyIndex: Array<{ ticker: string; name: string; price: number | null; w52Low: number | null; w52High: number | null; marketCapCr: number | null }> = [];

let dbThrows = false;
let updateThrows = false;

const analyticsFixture: Array<{
  profile: { ticker: string };
  detail: { intelligentInvestor?: { total: number | null } };
}> = [];

function err(msg: string): Error {
  return new Error(msg);
}

const db = {
  alertEvent: {
    findMany: async (args?: { where?: Record<string, unknown>; orderBy?: unknown; take?: number }) => {
      if (dbThrows) throw err("db exploded: SELECT * FROM AlertEvent");
      const where = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...alertRows];
      const dateKey = where.dateKey as { gte?: string } | undefined;
      if (dateKey && typeof dateKey === "object" && dateKey.gte) {
        rows = rows.filter((r) => r.dateKey >= (dateKey.gte as string));
      }
      rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.createdAt.getTime() - a.createdAt.getTime());
      if (args?.take) rows = rows.slice(0, args.take);
      return rows;
    },
    count: async (args?: { where?: Record<string, unknown> }) => {
      if (dbThrows) throw err("db exploded: SELECT COUNT(*) FROM AlertEvent");
      const where = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...alertRows];
      const dateKey = where.dateKey as { gte?: string } | undefined;
      if (dateKey && typeof dateKey === "object" && dateKey.gte) {
        rows = rows.filter((r) => r.dateKey >= (dateKey.gte as string));
      }
      if (where.readAt === null) rows = rows.filter((r) => r.readAt == null);
      return rows.length;
    },
    upsert: async ({ where, create }: { where: Record<string, unknown>; create: Record<string, unknown> }) => {
      const key = (where.key_dateKey ?? {}) as { key?: string; dateKey?: string };
      const existing = alertRows.find((r) => r.key === key.key && r.dateKey === key.dateKey);
      if (existing) {
        Object.assign(existing, {
          severity: create.severity,
          title: create.title,
          detail: create.detail,
          ticker: create.ticker,
        });
        return existing;
      }
      const row = { ...create, id: `al-${++alertSeq}`, createdAt: new Date() } as unknown as AlertRow;
      alertRows.push(row);
      return row;
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: { readAt: Date } }) => {
      if (updateThrows) throw err("update failed: AlertEvent");
      let rows = [...alertRows];
      const ids = (where.id as { in: string[] } | undefined)?.in;
      if (ids) rows = rows.filter((r) => ids.includes(r.id));
      if (where.readAt === null) rows = rows.filter((r) => r.readAt == null);
      for (const r of rows) r.readAt = data.readAt;
      return { count: rows.length };
    },
  },
  watchlistItem: {
    findMany: async () => watchRows.map((w) => ({ ...w })),
    count: async () => watchRows.length,
    findUnique: async ({ where }: { where: { ticker: string } }) =>
      watchRows.find((w) => w.ticker === where.ticker) ?? null,
  },
  liveStock: {
    findMany: async (args?: { where?: { ticker?: { in: string[] } }; select?: unknown }) => {
      const want = args?.where?.ticker?.in;
      if (want) return liveIndex.filter((l) => want.includes(l.ticker)).map((l) => ({ ...l }));
      return liveIndex.map((l) => ({ ...l }));
    },
    findUnique: async ({ where }: { where: { ticker: string } }) => {
      const hit = liveIndex.find((l) => l.ticker === where.ticker);
      return hit ? { ...hit } : null;
    },
  },
  company: {
    findMany: async (args?: { where?: { ticker?: { in: string[] } }; select?: unknown }) => {
      const want = args?.where?.ticker?.in;
      if (want) return companyIndex.filter((c) => want.includes(c.ticker)).map((c) => ({ ...c }));
      return companyIndex.map((c) => ({ ...c }));
    },
  },
  orderWin: {
    findMany: async (args?: { where?: Record<string, unknown>; select?: unknown }) => {
      const where = (args?.where ?? {}) as Record<string, unknown>;
      const ticker = (where.ticker as { in?: string[] } | undefined)?.in;
      const vToM = (where.valueToMcapPct as { gte?: number } | undefined)?.gte;
      const occurred = (where.occurredAt as { gte?: Date } | undefined)?.gte;
      return megaWins.filter(
        (w) =>
          (!ticker || ticker.includes(w.ticker)) &&
          (!vToM || (w.valueToMcapPct ?? 0) >= vToM) &&
          (!occurred || w.occurredAt >= occurred),
      );
    },
  },
  scoreSnapshotRow: {
    findMany: async (args?: { where?: { ticker?: string }; orderBy?: unknown; take?: number }) => {
      if (dbThrows) throw err("db exploded: SELECT * FROM ScoreSnapshotRow");
      let rows = snapRows.filter((r) => r.ticker === args?.where?.ticker);
      rows = [...rows].sort((a, b) => b.dateKey.localeCompare(a.dateKey));
      if (args?.take) rows = rows.slice(0, args.take);
      return rows;
    },

    upsert: async () => null,
  },

  scoreChangelog: {
    findMany: async (args?: { where?: { ticker?: string }; orderBy?: unknown; take?: number }) => {
      if (dbThrows) throw err("db exploded: SELECT * FROM ScoreChangelog");
      let rows = changelogRows.filter((r) => r.ticker === args?.where?.ticker);
      rows = [...rows].sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.createdAt.getTime() - a.createdAt.getTime());
      if (args?.take) rows = rows.slice(0, args.take);
      return rows.map((r) => ({ ...r }));
    },
  },

  $transaction: async (opsOrFn: Array<Promise<unknown>> | ((tx: unknown) => Promise<unknown>), _opts?: unknown) => {
    if (typeof opsOrFn === "function") return opsOrFn(db);
    return Promise.all(opsOrFn);
  },
};

const megaWins: Array<{ ticker: string; valueToMcapPct: number | null; occurredAt: Date }> = [];

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

delete (globalThis as { __ccAlertsService?: unknown }).__ccAlertsService;

const realAnalytics = await import("../../src/lib/analytics-service");
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getAllAnalytics: async () => analyticsFixture,
}));

const SERVICE_PATH = require.resolve("../../src/lib/market-data/alerts-service");
if (require.cache[SERVICE_PATH]) delete require.cache[SERVICE_PATH];

const { GET: alertsGET, POST: alertsPOST } = await import("../../src/app/api/alerts/route");
const { GET: scoreHistoryGET } = await import("../../src/app/api/score-history/route");

const req = (url: string, init?: RequestInit) => new Request(url, init);
const json = async (r: Response) => r.json();

const TODAY = new Date().toISOString().slice(0, 10);

async function until(fn: () => boolean, ms = 45_000): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 25));
  }
  return fn();
}

beforeEach(() => {
  alertRows.length = 0;
  snapRows.length = 0;
  changelogRows.length = 0;
  watchRows.length = 0;
  liveIndex.length = 0;
  companyIndex.length = 0;
  megaWins.length = 0;
  analyticsFixture.length = 0;
  alertSeq = 0;
  dbThrows = false;
  updateThrows = false;
});

describe("GET /api/alerts — the alert feed", () => {

  const T = 60_000;
  test("stale GET fires ONE background evaluation whose alerts LAND", async () => {

    watchRows.push({ id: "w1", ticker: "NEARLOW", name: "Near Low Industries", note: null, addedAt: new Date() });
    liveIndex.push({ ticker: "NEARLOW", name: "Near Low Industries", price: 101, week52Low: 100, week52High: 200, marketCapCr: 5_000 });
    analyticsFixture.push({ profile: { ticker: "NEARLOW" }, detail: { intelligentInvestor: { total: 62 } } });
    const res = await alertsGET();
    expect(res.status).toBe(200);
    expect((await json(res)).alerts).toEqual([]);
    const landed = await until(() => alertRows.some((a) => a.key === "52w-low:NEARLOW"));
    expect(landed).toBe(true);
    const near = alertRows.find((a) => a.key === "52w-low:NEARLOW")!;
    expect(near.severity).toBe("WATCH");
    expect(near.ticker).toBe("NEARLOW");
  }, T);

  test("returns alerts, unread, severity counts and evaluation metadata", async () => {
    watchRows.push({ id: "w1", ticker: "LT", name: "Larsen & Toubro", note: null, addedAt: new Date() });
    watchRows.push({ id: "w2", ticker: "KPIT", name: "KPIT Technologies", note: null, addedAt: new Date() });
    watchRows.push({ id: "w3", ticker: "RUPA", name: "Rupa & Co", note: null, addedAt: new Date() });
    alertRows.push({
      id: "al-1", key: "mega-order:LT", ticker: "LT", severity: "URGENT",
      title: "MEGA order win — 24.5% of market cap", detail: "…", dateKey: TODAY,
      readAt: null, createdAt: new Date(),
    });
    const res = await alertsGET();
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.alerts).toHaveLength(1);
    expect(d.alerts[0].severity).toBe("URGENT");
    expect(d.unread).toBe(1);
    expect(d.counts).toEqual({ INFO: 0, WATCH: 0, URGENT: 1 });
    expect(d.watchedCount).toBe(3);
    expect(d.evalMinIntervalMs).toBe(5 * 60_000);

    expect(["boolean"]).toContain(typeof d.evalStale);
    expect(["boolean"]).toContain(typeof d.evalInFlight);
    expect(d.evaluatedAt == null || !Number.isNaN(Date.parse(d.evaluatedAt))).toBe(true);
  });

  test("service failure → honest 500 with generic copy", async () => {
    dbThrows = true;
    const res = await alertsGET();
    expect(res.status).toBe(500);
    const d = await json(res);
    expect(d.error).toBe("Alert feed failed");
    expect(JSON.stringify(d)).not.toContain("SELECT");
    dbThrows = false;
  });
});

describe("POST /api/alerts — mark read / force evaluation", () => {

  const T = 60_000;
  test("body { ids } marks THOSE alerts read", async () => {
    alertRows.push(
      { id: "al-1", key: "k1", ticker: "LT", severity: "WATCH", title: "t1", detail: "d", dateKey: TODAY, readAt: null, createdAt: new Date() },
      { id: "al-2", key: "k2", ticker: "KPIT", severity: "INFO", title: "t2", detail: "d", dateKey: TODAY, readAt: null, createdAt: new Date() },
    );
    const res = await alertsPOST(req("http://localhost/api/alerts", {
      method: "POST",
      body: JSON.stringify({ ids: ["al-1", "al-2"] }),
    }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d).toEqual({ markedRead: 2 });
    expect(alertRows.every((a) => a.readAt != null)).toBe(true);
  });

  test("body { all: true } marks EVERYTHING read (no ids list passed)", async () => {
    alertRows.push(
      { id: "al-1", key: "k1", ticker: "LT", severity: "WATCH", title: "t1", detail: "d", dateKey: TODAY, readAt: null, createdAt: new Date() },
      { id: "al-2", key: "k2", ticker: "KPIT", severity: "INFO", title: "t2", detail: "d", dateKey: TODAY, readAt: null, createdAt: new Date() },
    );
    const res = await alertsPOST(req("http://localhost/api/alerts", {
      method: "POST",
      body: JSON.stringify({ all: true }),
    }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d).toEqual({ markedRead: 2 });
  });

  test("body { evaluate: true } runs a REAL deterministic evaluation pass", async () => {

    watchRows.push({ id: "w1", ticker: "MEGAUP", name: "Mega Win Industries", note: null, addedAt: new Date() });
    liveIndex.push({ ticker: "MEGAUP", name: "Mega Win Industries", price: 50, week52Low: 49, week52High: 120, marketCapCr: 4_000 });
    analyticsFixture.push({ profile: { ticker: "MEGAUP" }, detail: { intelligentInvestor: { total: 71 } } });
    megaWins.push({ ticker: "MEGAUP", valueToMcapPct: 24.5, occurredAt: new Date() });
    const res = await alertsPOST(req("http://localhost/api/alerts", {
      method: "POST",
      body: JSON.stringify({ evaluate: true }),
    }));
    expect(res.status).toBe(200);
    const d = await json(res);

    expect(d.evaluated).toBe(2);
    expect(alertRows.some((a) => a.key === "52w-low:MEGAUP")).toBe(true);
    expect(alertRows.some((a) => a.key === "mega-order:MEGAUP")).toBe(true);
    const urgent = alertRows.find((a) => a.key === "mega-order:MEGAUP")!;
    expect(urgent.severity).toBe("URGENT");
  }, T);

  test("empty body → { markedRead: 0 }, nothing called", async () => {
    const res = await alertsPOST(req("http://localhost/api/alerts", { method: "POST" }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d).toEqual({ markedRead: 0 });
  });

  test("invalid JSON body → honest { markedRead: 0 } (no 500)", async () => {
    const res = await alertsPOST(req("http://localhost/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "not json {{",
    }));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d).toEqual({ markedRead: 0 });
  });

  test("mark-read failure → honest 500", async () => {
    updateThrows = true;
    const res = await alertsPOST(req("http://localhost/api/alerts", {
      method: "POST",
      body: JSON.stringify({ all: true }),
    }));
    expect(res.status).toBe(500);
    const d = await json(res);
    expect(d.error).toBe("Alert update failed");
    updateThrows = false;
  });
});

describe("GET /api/score-history — the per-company score series (#24)", () => {
  test("missing ?ticker → honest 400", async () => {
    const res = await scoreHistoryGET(req("http://localhost/api/score-history"));
    expect(res.status).toBe(400);
    const d = await json(res);
    expect(d.error).toContain("ticker");
  });

  test("returns snapshots + trend + deltas + sparkline for a ticker (uppercased)", async () => {
    watchRows.push({ id: "w1", ticker: "RELIANCE", name: "Reliance Industries", note: null, addedAt: new Date() });
    snapRows.push(
      { id: "s1", ticker: "RELIANCE", dateKey: "2026-09-04", iiScore: 72, qualityScore: 80, compounderScore: 68, verdict: "QUALITY COMPOUNDER", ltis: 75, lynchScore: 74, mastersConsensus: 68 },
      { id: "s2", ticker: "RELIANCE", dateKey: "2026-09-03", iiScore: 70, qualityScore: 80, compounderScore: 68, verdict: "QUALITY COMPOUNDER", ltis: 74, lynchScore: 79, mastersConsensus: 71 },
    );
    changelogRows.push({
      id: "chg-1",
      ticker: "RELIANCE",
      dateKey: "2026-09-04",
      scoreKind: "peter-lynch",
      fromScore: 79,
      toScore: 74,
      reasonJson: JSON.stringify({ delta: -5, why: "LYNCH fell 79→74 (−5)" }),
      createdAt: new Date("2026-09-04T13:00:00Z"),
    });
    const res = await scoreHistoryGET(req("http://localhost/api/score-history?ticker=reliance"));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.ticker).toBe("RELIANCE");
    expect(d.name).toBe("Reliance Industries");
    expect(d.snapshots).toHaveLength(2);

    expect(d.trend.direction).toBe("FLAT");
    expect(d.trend.deltaIi).toBe(2);
    expect(d.deltas).toEqual({ ii: 2, quality: 0, compounder: 0 });
    expect(d.sparkline).toHaveLength(2);
    expect(d.sparkline[0].dateKey).toBe("2026-09-03");
    expect(d.sparkline[0].value).toBe(70);

    expect(d.masterDeltas["peter-lynch"]).toBe(-5);
    expect(d.masterDeltas["consensus"]).toBe(-3);
    expect(d.masterDeltas["coffee-can"]).toBeNull();
    expect(d.masterSparkline["peter-lynch"][0]).toEqual({ dateKey: "2026-09-03", value: 79 });
    expect(d.changelog).toHaveLength(1);
    expect(d.changelog[0].scoreKind).toBe("peter-lynch");
    expect(d.changelog[0].delta).toBe(-5);
    expect(d.changelog[0].why).toBe("LYNCH fell 79→74 (−5)");
  });

  test("unknown ticker → honest empty series with UNKNOWN trend (200, not 404)", async () => {
    const res = await scoreHistoryGET(req("http://localhost/api/score-history?ticker=NOSUCH"));
    expect(res.status).toBe(200);
    const d = await json(res);
    expect(d.snapshots).toHaveLength(0);
    expect(d.trend.direction).toBe("UNKNOWN");
    expect(d.trend.deltaIi).toBeNull();

    expect(Object.keys(d.masterDeltas)).toHaveLength(4);
    expect(Object.values(d.masterDeltas).every((v) => v === null)).toBe(true);
    expect(d.changelog).toEqual([]);
  });

  test("service failure → honest 500", async () => {
    dbThrows = true;
    const res = await scoreHistoryGET(req("http://localhost/api/score-history?ticker=RELIANCE"));
    expect(res.status).toBe(500);
    const d = await json(res);
    expect(d.error).toBe("Score history failed");
    dbThrows = false;
  });
});
