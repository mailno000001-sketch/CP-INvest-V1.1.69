import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

type Row = Record<string, unknown>;

const matchField = (row: Row, field: string, cond: unknown): boolean => {
  const v = row[field];
  if (cond === null || cond === undefined) return v === null || v === undefined;
  if (typeof cond !== "object") return v === cond;
  const c = cond as Record<string, unknown>;
  if (typeof c.gt === "number") return typeof v === "number" && v > c.gt;
  if ("not" in c) return c.not === null ? v !== null : v !== c.not;
  if (typeof c.contains === "string") {
    if (v === null || v === undefined) return false;
    return String(v).toLowerCase().includes(c.contains.toLowerCase());
  }
  return true;
};

const whereMatch = (row: Row, where?: Record<string, unknown>): boolean => {
  if (!where) return true;
  for (const [k, cond] of Object.entries(where)) {
    if (k === "OR") {
      const subs = (Array.isArray(cond) ? cond : []) as Array<Record<string, unknown>>;
      if (!subs.some((sub) => whereMatch(row, sub))) return false;
      continue;
    }
    if (!matchField(row, k, cond)) return false;
  }
  return true;
};

const normVal = (v: unknown): number | string | null => {
  if (v instanceof Date) return v.getTime();
  if (v === null || v === undefined) return null;
  if (typeof v === "number") return v;
  return String(v);
};

const orderByCmp = (a: Row, b: Row, orderBy: unknown): number => {
  const specs = (Array.isArray(orderBy) ? orderBy : [orderBy]) as Array<Record<string, string>>;
  for (const spec of specs) {
    for (const [field, dir] of Object.entries(spec)) {
      const av = normVal(a[field]);
      const bv = normVal(b[field]);
      let c = 0;
      if (av === null && bv === null) c = 0;
      else if (av === null) c = -1;
      else if (bv === null) c = 1;
      else if (typeof av === "string" || typeof bv === "string") c = String(av).localeCompare(String(bv));
      else c = av < bv ? -1 : av > bv ? 1 : 0;
      if (c !== 0) return dir === "desc" ? -c : c;
    }
  }
  return 0;
};

const maxOf = (rows: Row[], field: string): unknown => {
  let best: unknown = null;
  for (const r of rows) {
    const v = r[field];
    if (v === null || v === undefined) continue;
    if (best === null || best === undefined) {
      best = v;
      continue;
    }
    const av = normVal(best);
    const bv = normVal(v);
    if (typeof av === "number" && typeof bv === "number") {
      if (bv > av) best = v;
    } else if (String(bv) > String(av)) {
      best = v;
    }
  }
  return best;
};

const minOf = (rows: Row[], field: string): unknown => {
  let best: unknown = null;
  for (const r of rows) {
    const v = r[field];
    if (v === null || v === undefined) continue;
    if (best === null || best === undefined) {
      best = v;
      continue;
    }
    const av = normVal(best);
    const bv = normVal(v);
    if (typeof av === "number" && typeof bv === "number") {
      if (bv < av) best = v;
    } else if (String(bv) < String(av)) {
      best = v;
    }
  }
  return best;
};

const project = (row: Row, select: unknown): Row => {
  const keys = Object.keys(select as object);
  return Object.fromEntries(keys.map((k) => [k, row[k]]));
};

const T = {
  dataSourceFlags: [] as Row[],
  problemLogs: [] as Row[],
  healActions: [] as Row[],
  companies: [] as Row[],
  researchResults: [] as Row[],
  announcements: [] as Row[],
  goalSnapshots: [] as Row[],
  predictionSnapshots: [] as Row[],
  mutualFunds: [] as Row[],
  stockPricePoints: [] as Row[],
  fundNavPoints: [] as Row[],
  signalRecords: [] as Row[],
  holdings: [] as Row[],
  corporateActionRows: [] as Row[],
};

const doGroupBy = async (
  rows: Row[],
  args: {
    by?: string[];
    where?: Record<string, unknown>;
    _count?: Record<string, boolean>;
    _sum?: Record<string, boolean>;
    _max?: Record<string, boolean>;
    _min?: Record<string, boolean>;
    having?: Record<string, unknown>;
  },
): Promise<Array<Row>> => {
  const by = args.by ?? [];
  const src = rows.filter((r) => whereMatch(r, args.where));
  const groups = new Map<string, Row[]>();
  for (const r of src) {
    const key = by.map((f) => String(r[f])).join("|");
    const g = groups.get(key) ?? [];
    g.push(r);
    groups.set(key, g);
  }
  let kept = [...groups.entries()].map(([key, g]) => ({ key, rows: g }));
  const having = (args.having ?? {}) as Record<string, { _count?: { gt?: number } }>;
  const havingEntries = Object.entries(having);
  if (havingEntries.length) {
    const gt = havingEntries[0]?.[1]?._count?.gt;
    if (typeof gt === "number") kept = kept.filter((g) => g.rows.length > gt);
  }
  return kept.map((g) => {
    const res: Row = {};
    for (const f of by) res[f] = g.rows[0]?.[f];
    if (args._count) {
      if (args._count._all) res._count = { _all: g.rows.length };
      else {
        const field = Object.keys(args._count)[0] as string;
        res._count = { [field]: g.rows.filter((r) => r[field] !== null && r[field] !== undefined).length };
      }
    }
    if (args._sum) {
      const sums: Record<string, unknown> = {};
      for (const f of Object.keys(args._sum)) {
        sums[f] = g.rows.reduce(
          (s, r) => s + (typeof r[f] === "number" ? (r[f] as number) : 0),
          0,
        );
      }
      res._sum = sums;
    }
    if (args._max) {
      const maxes: Record<string, unknown> = {};
      for (const f of Object.keys(args._max)) maxes[f] = maxOf(g.rows, f);
      res._max = maxes;
    }
    if (args._min) {
      const mins: Record<string, unknown> = {};
      for (const f of Object.keys(args._min)) mins[f] = minOf(g.rows, f);
      res._min = mins;
    }
    return res;
  });
};

const doAggregate = async (
  rows: Row[],
  args: { _count?: Record<string, boolean>; _min?: Record<string, boolean>; _max?: Record<string, boolean> },
): Promise<Row> => {
  const res: Row = {};
  if (args._count) {
    if (args._count._all) res._count = { _all: rows.length };
    else {
      const field = Object.keys(args._count)[0] as string;
      res._count = { [field]: rows.filter((r) => r[field] !== null && r[field] !== undefined).length };
    }
  }
  if (args._min) {
    const mins: Record<string, unknown> = {};
    for (const f of Object.keys(args._min)) mins[f] = minOf(rows, f);
    res._min = mins;
  }
  if (args._max) {
    const maxes: Record<string, unknown> = {};
    for (const f of Object.keys(args._max)) maxes[f] = maxOf(rows, f);
    res._max = maxes;
  }
  return res;
};

const doFindMany = async (
  rows: Row[],
  args?: { where?: Record<string, unknown>; orderBy?: unknown; take?: number; select?: unknown },
): Promise<Array<Row>> => {
  let out = rows.filter((r) => whereMatch(r, args?.where));
  if (args?.orderBy) out = [...out].sort((a, b) => orderByCmp(a, b, args.orderBy));
  if (typeof args?.take === "number") out = out.slice(0, args.take);
  if (args?.select) out = out.map((r) => project(r, args.select));
  return out;
};

const doFindFirst = async (
  rows: Row[],
  args?: { where?: Record<string, unknown>; orderBy?: unknown; select?: unknown },
): Promise<Row | null> => {
  const out = await doFindMany(rows, { where: args?.where, orderBy: args?.orderBy, select: args?.select });
  return out[0] ?? null;
};

const doCount = async (rows: Row[], args?: { where?: Record<string, unknown> }): Promise<number> =>
  rows.filter((r) => whereMatch(r, args?.where)).length;

const db = {
  dataSourceFlag: {
    groupBy: async (args: Parameters<typeof doGroupBy>[1]) => doGroupBy(T.dataSourceFlags, args),
  },
  problemLog: {
    findMany: async (args?: { where?: Record<string, unknown>; orderBy?: unknown; take?: number }) =>
      doFindMany(T.problemLogs, args),
    count: async (args?: { where?: Record<string, unknown> }) => doCount(T.problemLogs, args),
  },
  healAction: {
    findMany: async (args?: { orderBy?: unknown; take?: number }) => doFindMany(T.healActions, args),
  },
  company: {
    count: async () => T.companies.length,
    groupBy: async (args: Parameters<typeof doGroupBy>[1]) => doGroupBy(T.companies, args),
  },
  researchResult: {
    count: async (args?: { where?: Record<string, unknown> }) => doCount(T.researchResults, args),
    aggregate: async (args: Parameters<typeof doAggregate>[1]) => doAggregate(T.researchResults, args),
  },
  announcement: {
    findFirst: async (args?: { orderBy?: unknown; select?: unknown }) => doFindFirst(T.announcements, args),
    count: async () => T.announcements.length,
  },
  goalSnapshot: {
    findFirst: async (args?: { orderBy?: unknown; select?: unknown }) => doFindFirst(T.goalSnapshots, args),
    count: async () => T.goalSnapshots.length,
    groupBy: async (args: Parameters<typeof doGroupBy>[1]) => doGroupBy(T.goalSnapshots, args),
    aggregate: async (args: Parameters<typeof doAggregate>[1]) => doAggregate(T.goalSnapshots, args),
  },
  predictionSnapshot: {
    findFirst: async (args?: { orderBy?: unknown; select?: unknown }) => doFindFirst(T.predictionSnapshots, args),
    count: async () => T.predictionSnapshots.length,
    aggregate: async (args: Parameters<typeof doAggregate>[1]) => doAggregate(T.predictionSnapshots, args),
  },
  holding: { count: async () => T.holdings.length },
  mutualFund: {
    count: async () => T.mutualFunds.length,
    groupBy: async (args: Parameters<typeof doGroupBy>[1]) => doGroupBy(T.mutualFunds, args),
  },
  stockPricePoint: {
    count: async () => T.stockPricePoints.length,
    groupBy: async (args: Parameters<typeof doGroupBy>[1]) => doGroupBy(T.stockPricePoints, args),
    aggregate: async (args: Parameters<typeof doAggregate>[1]) => doAggregate(T.stockPricePoints, args),
  },
  fundNavPoint: {
    count: async () => T.fundNavPoints.length,
    aggregate: async (args: Parameters<typeof doAggregate>[1]) => doAggregate(T.fundNavPoints, args),
  },
  signalRecord: {
    count: async () => T.signalRecords.length,
    aggregate: async (args: Parameters<typeof doAggregate>[1]) => doAggregate(T.signalRecords, args),
  },
  corporateActionRow: { count: async () => T.corporateActionRows.length },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
if (require.cache[VERIFICATION_SERVICE_PATH]) delete require.cache[VERIFICATION_SERVICE_PATH];
const realVerification = await import(VERIFICATION_SERVICE_PATH + "?iso=system-health-api-test");

let verificationStats: Record<string, unknown> | null = {
  total: 5,
  verified: 3,
  partial: 1,
  rejected: 1,
  unverified: 0,
  byKind: [{ entityKind: "stock-quote", verified: 3, partial: 1, rejected: 1, unverified: 0 }],
  recentRejected: [
    {
      entityKind: "order",
      entityKey: "sweep 2026-09-08",
      field: null,
      reason: "value-in-text failed",
      valuesJson: null,
      createdAt: "2026-09-08T10:00:00.000Z",
    },
  ],
};

let verificationThrows = false;

mock.module("@/lib/market-data/verification-service", () => ({
  ...realVerification,
  getVerificationStats: async () => {
    if (verificationThrows) throw new Error("verification ledger locked");
    if (verificationStats == null) return null;
    return { ...verificationStats };
  },
}));

const { GET } = await import("../../src/app/api/system-health/route");

afterAll(() => {
  mock.restore();
});

const json = async (r: Response) => r.json();

beforeEach(() => {
  T.dataSourceFlags = [];
  T.problemLogs = [];
  T.healActions = [];
  T.companies = [{ ticker: "CMPND" }, { ticker: "NEWTCO" }];
  T.researchResults = [
    { depth: "deep", lastCheckedAt: new Date("2026-09-01T10:00:00Z") },
    { depth: "snapshot", lastCheckedAt: new Date("2026-09-02T10:00:00Z") },
  ];
  T.announcements = [{ dateKey: "2026-09-05", occurredAt: new Date("2026-09-05T10:00:00Z") }];
  T.goalSnapshots = [{ asOfKey: "2026-09-30" }];
  T.predictionSnapshots = [{ createdAt: new Date("2026-10-01T06:00:00Z") }];
  T.mutualFunds = [{ amfiCode: "112903" }, { amfiCode: "120506" }];

  T.stockPricePoints = [
    { ticker: "CMPND", dateKey: "2026-01-02" },
    { ticker: "CMPND", dateKey: "2026-01-03" },
    { ticker: "NEWTCO", dateKey: "2026-01-02" },
  ];
  T.fundNavPoints = [{ dateKey: "2026-01-02" }];
  T.signalRecords = [{ generatedAtKey: "2026-01-02" }];
  T.holdings = [];
  T.corporateActionRows = [];
  verificationThrows = false;
  verificationStats = {
    total: 5,
    verified: 3,
    partial: 1,
    rejected: 1,
    unverified: 0,
    byKind: [{ entityKind: "stock-quote", verified: 3, partial: 1, rejected: 1, unverified: 0 }],
    recentRejected: [
      {
        entityKind: "order",
        entityKey: "sweep 2026-09-08",
        field: null,
        reason: "value-in-text failed",
        valuesJson: null,
        createdAt: "2026-09-08T10:00:00.000Z",
      },
    ],
  };
});

describe("GET /api/system-health — the honest overall verdict", () => {
  test("an EMPTY flag ledger → overall UNVERIFIED with the exact note; sources [] and the stubbed verification stats passed through untouched", async () => {
    const r = await GET();
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.overall).toEqual({
      label: "UNVERIFIED",
      note: "No source has served data yet — run a fetch and every source is verified here.",
    });
    expect(d.sources).toEqual([]);

    expect(d.verification).toEqual({
      total: 5,
      verified: 3,
      partial: 1,
      rejected: 1,
      unverified: 0,
      byKind: [{ entityKind: "stock-quote", verified: 3, partial: 1, rejected: 1, unverified: 0 }],
      recentRejected: [
        {
          entityKind: "order",
          entityKey: "sweep 2026-09-08",
          field: null,
          reason: "value-in-text failed",
          valuesJson: null,
          createdAt: "2026-09-08T10:00:00.000Z",
        },
      ],
    });

    expect(d.duplicates).toMatchObject({
      companiesByTicker: 0,
      fundsByAmfiCode: 0,
      pricePointDuplicates: 0,
      goalSnapshotDuplicates: 0,
    });
    expect(d.duplicates.note).toContain("Unique constraints should hold these at 0");
  });

  test("a FRESH failure (lastFailedAt after lastServedAt, within 2 days) → that source FAILED and the overall verdict says so; a served-but-stale sibling reads STALE", async () => {
    const twentyDaysAgo = new Date(Date.now() - 20 * 86_400_000);
    const oneDayAgo = new Date(Date.now() - 1 * 86_400_000);
    T.dataSourceFlags = [
      {
        sourceId: "yahoo-quotes",
        entityKind: "company",
        complete: true,
        failCount: 0,
        evictions: 0,
        lastServedAt: twentyDaysAgo,
        lastFailedAt: null,
      },
      {
        sourceId: "screener-profile",
        entityKind: "company",
        complete: false,
        failCount: 2,
        evictions: 1,
        lastServedAt: twentyDaysAgo,
        lastFailedAt: oneDayAgo,
      },
    ];
    const d = await json(await GET());
    const failed = d.sources.find((s: { sourceId: string }) => s.sourceId === "screener-profile");

    expect(failed.status).toBe("FAILED");
    expect(failed.entities).toBe(1);
    expect(failed.failingFlags).toBe(1);
    expect(failed.completeEntities).toBe(0);
    expect(failed.evictions).toBe(1);
    expect(failed.lastFailedAt).toBe(oneDayAgo.toISOString());

    const stale = d.sources.find((s: { sourceId: string }) => s.sourceId === "yahoo-quotes");
    expect(stale.status).toBe("STALE");
    expect(stale.completeEntities).toBe(1);

    expect(d.overall.label).toBe("FAILED");
    expect(d.overall.note).toBe("1 source(s) failing right now — see the table below.");
  });

  test("an OPEN problem with no failing source → overall WARNING (never \"healthy\" with a broken self-heal log)", async () => {
    T.problemLogs = [
      {
        kind: "price-gap",
        where: "stock-quote",
        detail: "quote stale 3 days",
        severity: "high",
        status: "open",
        createdAt: new Date("2026-10-01T09:00:00Z"),
        updatedAt: new Date("2026-10-01T10:00:00Z"),
      },
    ];
    const d = await json(await GET());
    expect(d.overall.label).toBe("WARNING");
    expect(d.overall.note).toBe("1 open problem(s) in the self-heal log.");
  });
});

describe("GET /api/system-health — every U6 leg degrades to an honest null", () => {
  test("a duplicates groupBy that THROWS → duplicates null (an unreadable check is never displayed as clean)", async () => {
    const orig = db.company.groupBy;
    (db.company as unknown as { groupBy: unknown }).groupBy = async () => {
      throw new Error("groupBy exploded");
    };
    try {
      const r = await GET();
      expect(r.status).toBe(200);
      const d = await json(r);
      expect(d.duplicates).toBeNull();
      expect(d.overall.label).toBe("UNVERIFIED");
      expect(Array.isArray(d.sources)).toBe(true);
    } finally {
      (db.company as unknown as { groupBy: unknown }).groupBy = orig;
    }
  });

  test("a missing runtime database → dbFileBytes null (never a fake 0 B); an empty backups dir → lastBackupAt null — the tableCounts still report", async () => {

    const realUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = "file:../definitely-missing-dir-for-this-test/custom.db";
    try {
      const d = await json(await GET());
      expect(d.dbHealth.dbFileBytes).toBeNull();
      expect(d.dbHealth.lastBackupAt).toBeNull();

      expect(d.dbHealth.tableCounts).toHaveLength(12);
      expect(d.dbHealth.tableCounts[0]).toEqual({ table: "Company", rows: 2 });
      expect(d.dbHealth.tableCounts[3]).toEqual({ table: "StockPricePoint", rows: 3 });
    } finally {
      process.env.DATABASE_URL = realUrl;
    }
  });

  test("syncJobs stays null — no persisted sync-job table exists, so the leg never fabricates a \"no jobs ran\" list", async () => {
    const d = await json(await GET());
    expect(d.syncJobs).toBeNull();
  });

  test("a verification-stats failure → verification null while the rest of the read survives (the legs are independent)", async () => {
    verificationThrows = true;
    try {
      const r = await GET();
      expect(r.status).toBe(200);
      const d = await json(r);
      expect(d.verification).toBeNull();
      expect(d.overall.label).toBe("UNVERIFIED");
    } finally {
      verificationThrows = false;
    }
  });
});

describe("GET /api/system-health — the classic fields built exactly as the route builds them", () => {
  test("problems + healLog + schedulers + coverage: exact shapes, ISO timestamps, honest nulls", async () => {
    T.problemLogs = [
      {
        kind: "price-gap",
        where: "stock-quote",
        detail: "quote stale 3 days",
        severity: "high",
        status: "open",
        createdAt: new Date("2026-10-01T09:00:00Z"),
        updatedAt: new Date("2026-10-01T10:00:00Z"),
      },
    ];
    T.healActions = [
      {
        category: "dedupe",
        routine: "holding-dedupe",
        action: "merge",
        rowsAffected: 3,
        outcome: "merged 3 duplicate rows",
        createdAt: new Date("2026-10-01T08:00:00Z"),
      },
    ];
    const d = await json(await GET());
    expect(d.problems).toHaveLength(1);
    expect(d.problems[0]).toEqual({
      kind: "price-gap",
      where: "stock-quote",
      detail: "quote stale 3 days",
      severity: "high",
      status: "open",
      createdAt: "2026-10-01T09:00:00.000Z",
      updatedAt: "2026-10-01T10:00:00.000Z",
    });
    expect(d.healLog[0]).toEqual({
      category: "dedupe",
      routine: "holding-dedupe",
      action: "merge",
      rowsAffected: 3,
      outcome: "merged 3 duplicate rows",
      createdAt: "2026-10-01T08:00:00.000Z",
    });
    expect(d.schedulers).toEqual({
      engineBase: 2,
      researchLedger: 2,
      researchDeep: 1,
      lastAnnouncementDateKey: "2026-09-05",
      lastGoalSnapshotKey: "2026-09-30",
      lastPredictionAt: "2026-10-01T06:00:00.000Z",
    });

    expect(d.coverage.stockPricePoints).toEqual({ count: 3, firstDateKey: "2026-01-02", lastDateKey: "2026-01-03" });
    expect(d.coverage.researchResults).toEqual({
      count: 2,
      firstAsOf: "2026-09-01T10:00:00.000Z",
      lastAsOf: "2026-09-02T10:00:00.000Z",
    });
  });

  test("rateLimits: the polite fetcher's cost counted from ProblemLog, with the null-detail fallback \"kind · where\"", async () => {
    T.problemLogs = [
      {
        kind: "rate-limit",
        where: "universe-sweep",
        detail: null,
        severity: "medium",
        status: "closed",
        createdAt: new Date("2026-10-02T11:00:00Z"),
        updatedAt: new Date("2026-10-02T12:00:00Z"),
      },
      {
        kind: "parse-failure",
        where: "announcements",
        detail: "row 4 unparsable",
        severity: "low",
        status: "closed",
        createdAt: new Date("2026-10-02T13:00:00Z"),
        updatedAt: null,
      },
    ];
    const d = await json(await GET());

    expect(d.rateLimits.count).toBe(1);
    expect(d.rateLimits.recent).toHaveLength(1);
    expect(d.rateLimits.recent[0].when).toBe("2026-10-02T11:00:00.000Z");

    expect(d.rateLimits.recent[0].detail).toBe("rate-limit · universe-sweep");
  });
});
