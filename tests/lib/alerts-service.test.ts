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

  mukherjeaScore: number | null;
  lynchScore: number | null;
  mastersConsensus: number | null;
  createdAt: Date;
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
const watchRows: Array<{ id: string; ticker: string; name: string }> = [];
const holdingRows: Array<{ id: string; company: { ticker: string; name: string } }> = [];
const liveStocks: Array<{ ticker: string; name: string; price: number | null; marketCapCr: number | null; week52Low: number | null; week52High: number | null }> = [];
const companies: Array<{ ticker: string; name: string; price: number | null; marketCapCr: number | null; w52Low: number | null; w52High: number | null }> = [];
const orderWins: Array<{ ticker: string | null; valueToMcapPct: number | null; occurredAt: Date }> = [];
const pricePoints: Array<{ ticker: string; dateKey: string; close: number }> = [];

let alertSeq = 0;
let snapSeq = 0;
let changelogSeq = 0;
const upserts: Array<{ where: Record<string, unknown>; data: Record<string, unknown> }> = [];
const snapUpserts: Array<{ where: Record<string, unknown> }> = [];

function snapRow(over: Partial<SnapRow> & Pick<SnapRow, "ticker" | "dateKey">): SnapRow {
  return {
    id: `snap-${++snapSeq}`,
    iiScore: null,
    qualityScore: null,
    compounderScore: null,
    verdict: null,
    ltis: null,
    mukherjeaScore: null,
    lynchScore: null,
    mastersConsensus: null,
    createdAt: new Date(),
    ...over,
  };
}

const IST_TODAY = new Date().toISOString().slice(0, 10);

const db = {
  watchlistItem: {
    findMany: async () => watchRows.map((w) => ({ ...w })),
    count: async () => watchRows.length,
    findUnique: async ({ where }: { where: { ticker: string } }) => {
      const w = watchRows.find((x) => x.ticker === where.ticker);
      return w ? { name: w.name } : null;
    },
  },

  holding: {
    findMany: async () => holdingRows.map((h) => ({ ...h })),
  },
  liveStock: {
    findMany: async ({ where }: { where: { ticker: { in: string[] } } }) => {
      return liveStocks.filter((l) => where.ticker.in.includes(l.ticker));
    },
    findUnique: async ({ where }: { where: { ticker: string } }) => {
      const l = liveStocks.find((x) => x.ticker === where.ticker);
      return l ? { name: l.name } : null;
    },
  },
  company: {
    findMany: async ({ where }: { where: { ticker: { in: string[] } } }) => {
      return companies.filter((c) => where.ticker.in.includes(c.ticker));
    },
  },
  orderWin: {
    findMany: async ({ where }: { where: Record<string, unknown> }) => {
      let rows = [...orderWins];
      const tickers = (where.ticker as { in: string[] } | undefined)?.in;
      if (tickers) rows = rows.filter((r) => r.ticker != null && tickers.includes(r.ticker));
      const pct = (where.valueToMcapPct as { gte?: number } | undefined)?.gte;
      if (pct != null) rows = rows.filter((r) => (r.valueToMcapPct ?? -1) >= pct);
      const at = (where.occurredAt as { gte?: Date } | undefined)?.gte;
      if (at) rows = rows.filter((r) => r.occurredAt >= at);
      return rows.map((r) => ({ ...r }));
    },
  },
  scoreSnapshotRow: {
    findMany: async ({ where, orderBy, take }: { where: { ticker: string }; orderBy: unknown; take: number }) => {
      void orderBy;
      return snapRows
        .filter((s) => s.ticker === where.ticker)
        .sort((a, b) => b.dateKey.localeCompare(a.dateKey))
        .slice(0, take)
        .map((s) => ({ dateKey: s.dateKey, iiScore: s.iiScore }));
    },

    findFirst: async ({
      where,
      orderBy,
    }: {
      where: { ticker: string; dateKey?: { lt?: string } };
      orderBy: unknown;
    }) => {
      void orderBy;
      let rows = snapRows.filter((s) => s.ticker === where.ticker);
      const lt = where.dateKey?.lt;
      if (lt) rows = rows.filter((s) => s.dateKey < lt);
      rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
      return rows[0] ? { ...rows[0] } : null;
    },
    upsert: async ({ where, create }: { where: Record<string, unknown>; create: Record<string, unknown> }) => {
      snapUpserts.push({ where });
      const key = where.ticker_dateKey as { ticker: string; dateKey: string };
      const existing = snapRows.find((s) => s.ticker === key.ticker && s.dateKey === key.dateKey);
      if (existing) {
        Object.assign(existing, { ...create, id: existing.id, createdAt: existing.createdAt });
      } else {
        snapRows.push(snapRow(create as Partial<SnapRow> & Pick<SnapRow, "ticker" | "dateKey">));
      }
      return {};
    },
  },

  scoreChangelog: {
    findMany: async ({ where }: { where: { ticker: string; dateKey?: string } }) =>
      changelogRows
        .filter((r) => r.ticker === where.ticker && (where.dateKey === undefined || r.dateKey === where.dateKey))
        .map((r) => ({ ...r })),
    create: async ({ data }: { data: Omit<ChangelogRow, "id" | "createdAt"> }) => {
      const row: ChangelogRow = { ...data, id: `chg-${++changelogSeq}`, createdAt: new Date() };
      changelogRows.push(row);
      return row;
    },
  },
  alertEvent: {
    findMany: async ({ where, orderBy, take }: { where: Record<string, unknown>; orderBy: unknown; take: number }) => {
      void orderBy;
      let rows = [...alertRows];
      const gte = (where.dateKey as { gte?: string } | undefined)?.gte;
      if (gte) rows = rows.filter((r) => r.dateKey >= gte);
      rows.sort((a, b) => b.dateKey.localeCompare(a.dateKey) || b.createdAt.getTime() - a.createdAt.getTime());
      return rows.slice(0, take).map((r) => ({ ...r }));
    },
    count: async ({ where }: { where: Record<string, unknown> }) => {
      let rows = [...alertRows];
      const gte = (where.dateKey as { gte?: string } | undefined)?.gte;
      if (gte) rows = rows.filter((r) => r.dateKey >= gte);
      if (where.readAt === null) rows = rows.filter((r) => r.readAt == null);
      return rows.length;
    },
    upsert: async ({ where, create, update }: { where: Record<string, unknown>; create: Record<string, unknown>; update: Record<string, unknown> }) => {
      upserts.push({ where, data: create });
      const key = where.key_dateKey as { key: string; dateKey: string };
      const existing = alertRows.find((r) => r.key === key.key && r.dateKey === key.dateKey);
      if (existing) {
        Object.assign(existing, { ...update });
        return existing;
      }
      const row = { ...create, id: `al-${++alertSeq}`, createdAt: new Date() } as AlertRow;
      alertRows.push(row);
      return row;
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: { readAt: Date } }) => {
      let rows = [...alertRows];
      if (where.readAt === null) rows = rows.filter((r) => r.readAt == null);
      const ids = (where.id as { in: string[] } | undefined)?.in;
      if (ids) rows = rows.filter((r) => ids.includes(r.id));
      for (const r of rows) r.readAt = data.readAt;
      return { count: rows.length };
    },
  },

  stockPricePoint: {
    findMany: async ({
      where,
    }: {
      where: { ticker?: { in?: string[] }; dateKey?: { lte?: string; gte?: string } };
      orderBy?: Array<{ ticker?: string; dateKey?: string }>;
    }) => {
      let rows = [...pricePoints];
      const inList = where.ticker?.in;
      if (inList) rows = rows.filter((p) => inList.includes(p.ticker));
      const dk = where.dateKey;
      if (dk?.lte) rows = rows.filter((p) => p.dateKey <= (dk.lte as string));
      if (dk?.gte) rows = rows.filter((p) => p.dateKey >= (dk.gte as string));
      return rows.map((p) => ({ ...p }));
    },
  },

  $transaction: async (opsOrFn: Array<Promise<unknown>> | ((tx: unknown) => Promise<unknown>), _opts?: unknown) => {
    if (typeof opsOrFn === "function") return opsOrFn(db);
    return Promise.all(opsOrFn);
  },

  predictionSnapshot: {
    findFirst: async ({ where }: { where: { ticker: string; method: string } }) =>
      predictionSnapshotRows.some((r) => r.ticker === where.ticker && r.method === where.method)
        ? { id: "snap" }
        : null,
    findMany: async ({
      where,
    }: {
      where: { ticker?: { in?: string[] }; method?: string; createdAt?: { gte?: Date } };
      orderBy?: Array<{ dateKey?: string; createdAt?: string }>;
    }) =>
      predictionSnapshotRows
        .filter(
          (r) =>
            (!where.ticker?.in || where.ticker.in.includes(r.ticker)) &&
            (!where.method || r.method === where.method) &&
            (!where.createdAt?.gte || (r.createdAt ?? new Date(0)) >= where.createdAt.gte),
        )
        .sort((a, b) => ((a.dateKey ?? "") < (b.dateKey ?? "") ? 1 : (a.dateKey ?? "") > (b.dateKey ?? "") ? -1 : 0)),
  },

  quarterlyResult: {
    findMany: async ({ where }: { where: { ticker?: { in?: string[] } } }) =>
      quarterlyRows
        .filter((q) => (!where.ticker?.in || where.ticker.in.includes(q.ticker)))
        .sort((a, b) => (a.periodEndKey < b.periodEndKey ? 1 : -1)),
  },
};

mock.module("@/lib/db", () => ({ db }));

mock.module(require.resolve("@/lib/db"), () => ({ db }));

const analyticsFixture: Array<{
  profile: { ticker: string };
  detail: {
    intelligentInvestor?: { total: number | null };
    businessQuality?: { total: number | null };
    compounder?: { total: number | null };
    finalReport?: { classification: string | null };
    ranker?: { longTermInvestmentScore: number | null };

    investorRules?: {
      rows: Array<{ id: string; score: number | null }>;
      combinedScore: number | null;
    };

    thesisBreakers?: {
      breakers: Array<{
        ruleId: string;
        name: string;
        formula: string;
        threshold: string;
        current: string;
        currentValue?: number | null;
        status: string;
        why: string;
        dataPeriod: string;
      }>;
      triggered: number;
      watch: number;
      summary: string;
    };
  };
}> = [];

const predictionSnapshotRows: Array<{
  ticker: string;
  method: string;
  dateKey?: string;
  basePct?: number | null;
  confidence?: string;
  driversJson?: string;
  createdAt?: Date;
}> = [];

const quarterlyRows: Array<{ ticker: string; periodEndKey: string; periodLabel: string; patCr: number | null }> = [];

const realAnalytics = await import(
  require.resolve("../../src/lib/analytics-service") + "?iso=alerts-service-test"
);
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getAllAnalytics: async () => analyticsFixture,
  getStockDetail: async () => null,
  loadCache: async () => ({}),
}));

const SERVICE_PATH = require.resolve("../../src/lib/market-data/alerts-service");
if (require.cache[SERVICE_PATH]) delete require.cache[SERVICE_PATH];

const {
  evaluateAndPersistAlerts,
  snapshotScoreHistory,
  getAlertsState,
  markAlertsRead,
  getLastEvalMs,
} = (await import(SERVICE_PATH + "?iso=alerts-service-test-sut")) as typeof import("../../src/lib/market-data/alerts-service");

beforeEach(() => {
  alertRows.length = 0;
  snapRows.length = 0;
  changelogRows.length = 0;
  watchRows.length = 0;
  holdingRows.length = 0;
  liveStocks.length = 0;
  companies.length = 0;
  orderWins.length = 0;
  pricePoints.length = 0;
  analyticsFixture.length = 0;
  predictionSnapshotRows.length = 0;
  quarterlyRows.length = 0;
  upserts.length = 0;
  snapUpserts.length = 0;
  alertSeq = 0;
  snapSeq = 0;
  changelogSeq = 0;
});

describe("evaluateAndPersistAlerts — rule inputs → persisted events", () => {
  test("empty watchlist → 0 alerts, nothing written", async () => {
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(0);
    expect(alertRows).toHaveLength(0);
  });

  test("near 52-week low → WATCH alert with the numbers quoted", async () => {
    watchRows.push({ id: "w1", ticker: "RUPA", name: "Rupa & Co" });
    liveStocks.push({ ticker: "RUPA", name: "Rupa & Co", price: 210, marketCapCr: 2_500, week52Low: 205, week52High: 480 });
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(1);
    expect(alertRows[0].key).toBe("52w-low:RUPA");
    expect(alertRows[0].severity).toBe("WATCH");
    expect(alertRows[0].detail).toContain("205");
  });

  test("mega order win ≥ 20% of mcap within 7d → URGENT alert", async () => {
    watchRows.push({ id: "w1", ticker: "LT", name: "Larsen & Toubro" });
    liveStocks.push({ ticker: "LT", name: "Larsen & Toubro", price: 3_500, marketCapCr: 480_000, week52Low: 3_100, week52High: 3_900 });
    orderWins.push({ ticker: "LT", valueToMcapPct: 24.5, occurredAt: new Date(Date.now() - 2 * 86_400_000) });
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(1);
    expect(alertRows[0].key).toBe("mega-order:LT");
    expect(alertRows[0].severity).toBe("URGENT");
    expect(alertRows[0].title).toContain("24.5%");
  });

  test("mega order win older than 7 days → NOT alerted (recency window)", async () => {
    watchRows.push({ id: "w1", ticker: "LT", name: "Larsen & Toubro" });
    liveStocks.push({ ticker: "LT", name: "Larsen & Toubro", price: 3_500, marketCapCr: 480_000, week52Low: 3_100, week52High: 3_900 });
    orderWins.push({ ticker: "LT", valueToMcapPct: 24.5, occurredAt: new Date(Date.now() - 9 * 86_400_000) });
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(0);
  });

  test("II score drop ≥ 5 pts vs previous daily snapshot → WATCH alert", async () => {
    watchRows.push({ id: "w1", ticker: "KPIT", name: "KPIT Technologies" });
    liveStocks.push({ ticker: "KPIT", name: "KPIT Technologies", price: 1_400, marketCapCr: 40_000, week52Low: 900, week52High: 1_600 });
    analyticsFixture.push({
      profile: { ticker: "KPIT" },
      detail: { intelligentInvestor: { total: 62 } },
    });
    snapRows.push(snapRow({ ticker: "KPIT", dateKey: "2020-01-01", iiScore: 70 }));
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(1);
    expect(alertRows[0].key).toBe("ii-drop:KPIT");
    expect(alertRows[0].detail).toContain("70");
    expect(alertRows[0].detail).toContain("62");
  });

  test("price at 52-week high → INFO alert (momentum context)", async () => {
    watchRows.push({ id: "w1", ticker: "TITAN", name: "Titan Company" });
    liveStocks.push({ ticker: "TITAN", name: "Titan Company", price: 3_480, marketCapCr: 310_000, week52Low: 2_400, week52High: 3_500 });
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(1);
    expect(alertRows[0].key).toBe("52w-high:TITAN");
    expect(alertRows[0].severity).toBe("INFO");
  });

  test("Company fallback when LiveStock row is missing (w52 from Company)", async () => {
    watchRows.push({ id: "w1", ticker: "VTL", name: "Vardhman Textiles" });
    companies.push({ ticker: "VTL", name: "Vardhman Textiles", price: 412, marketCapCr: 11_000, w52Low: 401, w52High: 540 });
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(1);
    expect(alertRows[0].key).toBe("52w-low:VTL");
    expect(alertRows[0].detail).toContain("401");
  });

  test("30-DAY DRAWDOWN (bug fix — the rule used to be dead): a ~30d-old tracked close + price down >25% → WATCH alert", async () => {
    watchRows.push({ id: "w1", ticker: "ADANIGREEN", name: "Adani Green" });
    liveStocks.push({ ticker: "ADANIGREEN", name: "Adani Green", price: 750, marketCapCr: 115_000, week52Low: 710, week52High: 1_210 });

    const daysAgo = (n: number) => {
      const d = new Date(Date.now() - n * 86_400_000 + 5.5 * 3600_000);
      return d.toISOString().slice(0, 10);
    };
    pricePoints.push({ ticker: "ADANIGREEN", dateKey: daysAgo(31), close: 1_050 });
    pricePoints.push({ ticker: "ADANIGREEN", dateKey: daysAgo(2), close: 762 });
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(1);
    expect(alertRows[0].key).toBe("drawdown-30d:ADANIGREEN");
    expect(alertRows[0].severity).toBe("WATCH");
    expect(alertRows[0].title).toContain("30-day drawdown");
  });

  test("30-day drawdown with INSUFFICIENT tracked history → honestly skipped (no alert, never guessed)", async () => {
    watchRows.push({ id: "w1", ticker: "NEWCO", name: "Newly Tracked Co" });
    liveStocks.push({ ticker: "NEWCO", name: "Newly Tracked Co", price: 60, marketCapCr: 800, week52Low: 55, week52High: 190 });

    const daysAgo = (n: number) => {
      const d = new Date(Date.now() - n * 86_400_000 + 5.5 * 3600_000);
      return d.toISOString().slice(0, 10);
    };
    pricePoints.push({ ticker: "NEWCO", dateKey: daysAgo(5), close: 100 });
    pricePoints.push({ ticker: "NEWCO", dateKey: daysAgo(2), close: 65 });
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(0);
    expect(alertRows.find((r) => r.key === "drawdown-30d:NEWCO")).toBeUndefined();
  });

  test("multiple rules can fire for one company; upsert dedupes on [key, dateKey]", async () => {
    watchRows.push({ id: "w1", ticker: "XYZ", name: "XYZ Ltd" });
    liveStocks.push({ ticker: "XYZ", name: "XYZ Ltd", price: 100, marketCapCr: 1_000, week52Low: 96, week52High: 101 });
    orderWins.push({ ticker: "XYZ", valueToMcapPct: 31, occurredAt: new Date() });
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(3);

    const n2 = await evaluateAndPersistAlerts();
    expect(n2).toBe(3);
    expect(alertRows).toHaveLength(3);
    expect(upserts.length).toBe(6);
    for (const u of upserts.slice(3)) {
      const a = u.where.key_dateKey as { key: string; dateKey: string };
      const b = upserts[0].where.key_dateKey as { key: string; dateKey: string };
      expect(a.dateKey).toBe(b.dateKey);
    }
  });
});

describe("evaluateAndPersistAlerts — PORTFOLIO holdings extension (task 25-d)", () => {
  test("a holding NOT on the watchlist gets the same rules (near 52w low → WATCH)", async () => {
    holdingRows.push({ id: "h1", company: { ticker: "HOLDCO", name: "Held Co Ltd" } });
    liveStocks.push({ ticker: "HOLDCO", name: "Held Co Ltd", price: 210, marketCapCr: 2_500, week52Low: 205, week52High: 480 });
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(1);
    expect(alertRows[0].key).toBe("52w-low:HOLDCO");
    expect(alertRows[0].severity).toBe("WATCH");
  });

  test("a company BOTH watched AND held fires ONE alert (ticker+dateKey dedupe)", async () => {
    watchRows.push({ id: "w1", ticker: "BOTH", name: "Both Co" });
    holdingRows.push({ id: "h1", company: { ticker: "BOTH", name: "Both Co" } });
    liveStocks.push({ ticker: "BOTH", name: "Both Co", price: 100, marketCapCr: 1_000, week52Low: 96, week52High: 101 });
    orderWins.push({ ticker: "BOTH", valueToMcapPct: 31, occurredAt: new Date() });
    const n = await evaluateAndPersistAlerts();

    expect(n).toBe(3);
    const keys = alertRows.map((r) => r.key).sort();
    expect(keys).toEqual(["52w-high:BOTH", "52w-low:BOTH", "mega-order:BOTH"]);
  });

  test("watchlist name wins for an overlapped ticker (the user's own label)", async () => {
    watchRows.push({ id: "w1", ticker: "NAMECO", name: "Watched Label" });
    holdingRows.push({ id: "h1", company: { ticker: "NAMECO", name: "Held Label" } });

    pricePoints.push({ ticker: "NAMECO", dateKey: IST_TODAY, close: 100 });
    snapRows.push(snapRow({ ticker: "NAMECO", dateKey: "2020-01-01", iiScore: 80 }));
    analyticsFixture.push({ profile: { ticker: "NAMECO" }, detail: { intelligentInvestor: { total: 60 } } });
    await evaluateAndPersistAlerts();
    const alert = alertRows.find((r) => r.key === "ii-drop:NAMECO");
    expect(alert).toBeDefined();
    expect(alert?.detail).toContain("Watched Label");
  });

  test("multiple holdings of the SAME company in different portfolios → each rule fires ONCE (distinct companies)", async () => {
    holdingRows.push(
      { id: "h1", company: { ticker: "DUPCO", name: "Dup Co" } },
      { id: "h2", company: { ticker: "DUPCO", name: "Dup Co" } },
    );
    liveStocks.push({ ticker: "DUPCO", name: "Dup Co", price: 100, marketCapCr: 1_000, week52Low: 96, week52High: 101 });

    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(2);
    expect(alertRows.filter((r) => r.key === "52w-low:DUPCO")).toHaveLength(1);
    expect(alertRows.filter((r) => r.key === "52w-high:DUPCO")).toHaveLength(1);
  });

  test("empty watchlist BUT holdings exist → alerts still evaluated (previously dead)", async () => {
    holdingRows.push({ id: "h1", company: { ticker: "ONLYHELD", name: "Only Held" } });
    liveStocks.push({ ticker: "ONLYHELD", name: "Only Held", price: 210, marketCapCr: 2_500, week52Low: 205, week52High: 480 });
    const n = await evaluateAndPersistAlerts();
    expect(n).toBe(1);
    expect(alertRows[0].key).toBe("52w-low:ONLYHELD");
  });

  test("an unreadable holdings table degrades to watchlist-only (never throws)", async () => {
    const original = db.holding.findMany;
    db.holding.findMany = async () => {
      throw new Error("simulated holdings lookup failure");
    };
    try {
      watchRows.push({ id: "w1", ticker: "SAFE", name: "Safe Co" });
      liveStocks.push({ ticker: "SAFE", name: "Safe Co", price: 210, marketCapCr: 2_500, week52Low: 205, week52High: 480 });
      const n = await evaluateAndPersistAlerts();
      expect(n).toBe(1);
    } finally {
      db.holding.findMany = original;
    }
  });
});

describe("snapshotScoreHistory — daily score series (#24)", () => {
  test("one upsert per deep-tier company with the day's scores", async () => {
    analyticsFixture.push(
      {
        profile: { ticker: "KPIT" },
        detail: {
          intelligentInvestor: { total: 74 },
          businessQuality: { total: 81 },
          compounder: { total: 66 },
          finalReport: { classification: "QUALITY COMPOUNDER" },
          ranker: { longTermInvestmentScore: 77 },
        },
      },
      {
        profile: { ticker: "RUPA" },
        detail: { intelligentInvestor: { total: null }, businessQuality: { total: 42 } },
      },
    );
    const n = await snapshotScoreHistory();
    expect(n).toBe(2);
    expect(snapRows).toHaveLength(2);
    const kpit = snapRows.find((s) => s.ticker === "KPIT")!;
    expect(kpit.iiScore).toBe(74);
    expect(kpit.qualityScore).toBe(81);
    expect(kpit.verdict).toBe("QUALITY COMPOUNDER");
    expect(kpit.ltis).toBe(77);
    const rupa = snapRows.find((s) => s.ticker === "RUPA")!;
    expect(rupa.iiScore).toBeNull();

    expect(snapUpserts.length).toBe(2);
  });

  test("same-day re-snapshot updates the existing row (latest value wins)", async () => {
    analyticsFixture.push({ profile: { ticker: "KPIT" }, detail: { intelligentInvestor: { total: 50 } } });
    await snapshotScoreHistory();
    analyticsFixture[0].detail.intelligentInvestor = { total: 55 };
    await snapshotScoreHistory();
    expect(snapRows).toHaveLength(1);
    expect(snapRows[0].iiScore).toBe(55);
  });

  test("the master columns + consensus ride along (row id → column, abstaining rows → null)", async () => {
    analyticsFixture.push({
      profile: { ticker: "KPIT" },
      detail: {
        intelligentInvestor: { total: 74 },
        investorRules: {
          rows: [
            { id: "coffee-can", score: 61 },
            { id: "peter-lynch", score: null },
          ],
          combinedScore: 70,
        },
      },
    });
    await snapshotScoreHistory();
    const kpit = snapRows.find((s) => s.ticker === "KPIT")!;
    expect(kpit.mukherjeaScore).toBe(61);
    expect(kpit.lynchScore).toBeNull();
    expect(kpit.mastersConsensus).toBe(70);
  });

  test("no investorRules block → all master columns honestly null", async () => {
    analyticsFixture.push({ profile: { ticker: "RUPA" }, detail: { intelligentInvestor: { total: 42 } } });
    await snapshotScoreHistory();
    const rupa = snapRows.find((s) => s.ticker === "RUPA")!;
    expect(rupa.mukherjeaScore).toBeNull();
    expect(rupa.mastersConsensus).toBeNull();
    expect(changelogRows).toHaveLength(0);
  });

  test("changelog: a ≥5-point move vs the PREVIOUS day's snapshot is recorded with its reason", async () => {

    snapRows.push(
      snapRow({
        ticker: "KPIT",
        dateKey: "2020-01-01",
        lynchScore: 74,
        mastersConsensus: 68,
      })
    );
    analyticsFixture.push({
      profile: { ticker: "KPIT" },
      detail: {
        investorRules: {
          rows: [
            { id: "coffee-can", score: null },
            { id: "peter-lynch", score: 58 },
          ],
          combinedScore: 61,
        },
      },
    });
    const n = await snapshotScoreHistory();
    expect(n).toBe(1);
    expect(changelogRows).toHaveLength(2);
    const kinds = changelogRows.map((r) => r.scoreKind).sort();
    expect(kinds).toEqual(["consensus", "peter-lynch"]);
    const consensus = changelogRows.find((r) => r.scoreKind === "consensus")!;
    expect(consensus.fromScore).toBe(68);
    expect(consensus.toScore).toBe(61);
    const parsed = JSON.parse(consensus.reasonJson) as { delta: number; why: string };
    expect(parsed.delta).toBe(-7);
    expect(parsed.why).toContain("biggest mover LYNCH −16");
  });

  test("changelog: same-day re-run dedupes naturally (a kind is never written twice for one dateKey)", async () => {
    snapRows.push(snapRow({ ticker: "KPIT", dateKey: "2020-01-01", lynchScore: 74, mastersConsensus: 68 }));
    analyticsFixture.push({
      profile: { ticker: "KPIT" },
      detail: {
        investorRules: {
          rows: [
            { id: "coffee-can", score: null },
            { id: "peter-lynch", score: 58 },
          ],
          combinedScore: 61,
        },
      },
    });
    await snapshotScoreHistory();
    expect(changelogRows).toHaveLength(2);
    await snapshotScoreHistory();
    expect(changelogRows).toHaveLength(2);
  });

  test("changelog: the first ever snapshot is a baseline — no entries, no crash", async () => {
    analyticsFixture.push({
      profile: { ticker: "NEWCO" },
      detail: {
        investorRules: {
          rows: [
            { id: "coffee-can", score: null },
            { id: "peter-lynch", score: 58 },
          ],
          combinedScore: 61,
        },
      },
    });
    const n = await snapshotScoreHistory();
    expect(n).toBe(1);
    expect(changelogRows).toHaveLength(0);
  });

  test("changelog failure never breaks the snapshot pass (best-effort by design)", async () => {
    snapRows.push(snapRow({ ticker: "KPIT", dateKey: "2020-01-01", lynchScore: 74, mastersConsensus: 68 }));
    analyticsFixture.push({
      profile: { ticker: "KPIT" },
      detail: {
        investorRules: {
          rows: [
            { id: "coffee-can", score: null },
            { id: "peter-lynch", score: 58 },
          ],
          combinedScore: 61,
        },
      },
    });
    const original = db.scoreChangelog.findMany;
    db.scoreChangelog.findMany = async () => {
      throw new Error("simulated changelog lookup failure");
    };
    try {
      const n = await snapshotScoreHistory();
      expect(n).toBe(1);
      expect(snapRows.filter((s) => s.ticker === "KPIT" && s.dateKey !== "2020-01-01")).toHaveLength(1);
    } finally {
      db.scoreChangelog.findMany = original;
    }
  });
});

describe("getAlertsState — feed, unread, counts, background refresh", () => {
  test("returns the 30d feed with unread + severity counts and freshness metadata", async () => {
    const today = new Date();
    alertRows.push(
      { id: "a1", key: "mega-order:LT", ticker: "LT", severity: "URGENT", title: "MEGA order win", detail: "…", dateKey: today.toISOString().slice(0, 10), readAt: null, createdAt: today },
      { id: "a2", key: "52w-low:RUPA", ticker: "RUPA", severity: "WATCH", title: "Near 52-week low", detail: "…", dateKey: today.toISOString().slice(0, 10), readAt: null, createdAt: today },
      { id: "a3", key: "52w-high:TITAN", ticker: "TITAN", severity: "INFO", title: "At 52-week high", detail: "…", dateKey: "2020-01-01", readAt: today, createdAt: today },
    );
    watchRows.push({ id: "w1", ticker: "LT", name: "Larsen & Toubro" });
    await evaluateAndPersistAlerts();
    const state = await getAlertsState();

    expect(state.alerts).toHaveLength(2);
    expect(state.unread).toBe(2);
    expect(state.counts).toEqual({ INFO: 0, WATCH: 1, URGENT: 1 });
    expect(state.watchedCount).toBe(1);
    expect(state.evalStale).toBe(false);
    expect(state.evalInFlight).toBe(false);
    expect(state.evaluatedAt).not.toBeNull();
  });

  test("fresh evaluation → getAlertsState does NOT re-fire (5-min cache)", async () => {
    watchRows.push({ id: "w1", ticker: "RUPA", name: "Rupa & Co" });
    liveStocks.push({ ticker: "RUPA", name: "Rupa & Co", price: 210, marketCapCr: 2_500, week52Low: 205, week52High: 480 });
    upserts.length = 0;
    const before = getLastEvalMs();
    await evaluateAndPersistAlerts();
    expect(getLastEvalMs()).toBeGreaterThanOrEqual(before);
    const rowsAfterEval = alertRows.length;
    const upsertsAfterEval = upserts.length;
    await getAlertsState();
    await new Promise((r) => setTimeout(r, 25));
    expect(alertRows.length).toBe(rowsAfterEval);
    expect(upserts.length).toBe(upsertsAfterEval);
    const state = await getAlertsState();
    expect(state.evalStale).toBe(false);
    expect(state.evalInFlight).toBe(false);
  });
});

describe("markAlertsRead", () => {
  test("all: marks every unread alert read, returns the count", async () => {
    const today = new Date().toISOString().slice(0, 10);
    alertRows.push(
      { id: "a1", key: "k1", ticker: "LT", severity: "URGENT", title: "t", detail: "d", dateKey: today, readAt: null, createdAt: new Date() },
      { id: "a2", key: "k2", ticker: "RUPA", severity: "WATCH", title: "t", detail: "d", dateKey: today, readAt: null, createdAt: new Date() },
    );
    const n = await markAlertsRead();
    expect(n).toBe(2);
    expect(alertRows.every((r) => r.readAt != null)).toBe(true);
  });

  test("ids: marks only the listed ones", async () => {
    const today = new Date().toISOString().slice(0, 10);
    alertRows.length = 0;
    alertRows.push(
      { id: "a1", key: "k1", ticker: "LT", severity: "URGENT", title: "t", detail: "d", dateKey: today, readAt: null, createdAt: new Date() },
      { id: "a2", key: "k2", ticker: "RUPA", severity: "WATCH", title: "t", detail: "d", dateKey: today, readAt: null, createdAt: new Date() },
    );
    const n = await markAlertsRead(["a1"]);
    expect(n).toBe(1);
    expect(alertRows[0].readAt).not.toBeNull();
    expect(alertRows[1].readAt).toBeNull();
  });

  test("empty ids array → marks everything (the all-default)", async () => {
    const today = new Date().toISOString().slice(0, 10);
    alertRows.length = 0;
    alertRows.push({ id: "a1", key: "k1", ticker: "LT", severity: "URGENT", title: "t", detail: "d", dateKey: today, readAt: null, createdAt: new Date() });
    const n = await markAlertsRead([]);
    expect(n).toBe(1);
  });
});

void IST_TODAY;

describe("evaluateAndPersistAlerts — the PREDICTION TRIPWIRE lane (Part B1)", () => {

  const breakersFor = (fired: string[]) => ({
    breakers: [
      { ruleId: "TB-1", name: "ROCE floor", formula: "ROCE (latest) — trigger below 12%, watch below 15%", threshold: "t", current: "9.8%", currentValue: 9.8, status: fired.includes("TB-1") ? "TRIGGERED" : "NOT TRIGGERED", why: "w", dataPeriod: "FY2025" },
      { ruleId: "TB-6", name: "Promoter pledge ceiling", formula: "Pledge (% of promoter holding) — trigger above 20%, watch above 5%", threshold: "t", current: "31%", currentValue: 31, status: fired.includes("TB-6") ? "TRIGGERED" : "WATCH", why: "w", dataPeriod: "FY2025" },
      { ruleId: "TB-3", name: "Cash conversion floor", formula: "3Y average CFO ÷ PAT — trigger below 0.6, watch below 0.8", threshold: "t", current: "0.52", currentValue: 0.52, status: fired.includes("TB-3") ? "TRIGGERED" : "NOT TRIGGERED", why: "w", dataPeriod: "FY2025" },
      { ruleId: "TB-9", name: "Earnings persistence", formula: "EPS decline streak — trigger at 2+ consecutive down years", threshold: "t", current: "0 down years", currentValue: 0, status: "NOT TRIGGERED", why: "w", dataPeriod: "FY2025" },
    ],
    triggered: fired.length,
    watch: 1,
    summary: `${fired.length} breaker(s) TRIGGERED.`,
  });

  test("2 triggered breakers (incl. TB-6 pledge) → URGENT alert, key thesis-breaker:TICKER, the fired breakers named", async () => {
    watchRows.push({ id: "w1", ticker: "KPIT", name: "KPIT Technologies" });
    liveStocks.push({ ticker: "KPIT", name: "KPIT Technologies", price: 1_400, marketCapCr: 40_000, week52Low: 900, week52High: 1_600 });
    analyticsFixture.push({
      profile: { ticker: "KPIT" },
      detail: { intelligentInvestor: { total: 62 }, thesisBreakers: breakersFor(["TB-1", "TB-6"]) },
    });
    predictionSnapshotRows.push({ ticker: "KPIT", method: "forward-prediction" });
    const n = await evaluateAndPersistAlerts();
    const trip = alertRows.find((r) => r.key === "thesis-breaker:KPIT");
    expect(trip).toBeDefined();
    expect(trip!.severity).toBe("URGENT");
    expect(trip!.title).toBe("PREDICTION TRIPWIRE — 2 thesis breaker(s) fired on KPIT Technologies");
    expect(trip!.detail).toContain("TB-1 ROCE floor 9.8% (trigger below 12%)");
    expect(trip!.detail).toContain("TB-6 Promoter pledge ceiling 31% (trigger above 20%)");
    expect(trip!.detail).toContain("the stored 12-month prediction is dead; exit-signal review recommended");
    expect(trip!.detail).toContain("A stored prediction exists in the ledger");
    expect(trip!.detail.length).toBeLessThanOrEqual(1000);
    expect(trip!.title.length).toBeLessThanOrEqual(240);
    expect(n).toBeGreaterThanOrEqual(1);
  });

  test("exactly 1 triggered (not the pledge) → WATCH, not URGENT", async () => {
    watchRows.push({ id: "w1", ticker: "RUPA", name: "Rupa & Co" });
    liveStocks.push({ ticker: "RUPA", name: "Rupa & Co", price: 210, marketCapCr: 2_500, week52Low: 205, week52High: 480 });
    analyticsFixture.push({
      profile: { ticker: "RUPA" },
      detail: { thesisBreakers: breakersFor(["TB-3"]) },
    });
    await evaluateAndPersistAlerts();
    const trip = alertRows.find((r) => r.key === "thesis-breaker:RUPA");
    expect(trip).toBeDefined();
    expect(trip!.severity).toBe("WATCH");
    expect(trip!.title).toBe("PREDICTION TRIPWIRE — 1 thesis breaker(s) fired on Rupa & Co");

    expect(trip!.detail).toContain("No stored 12-month prediction is on record");
  });

  test("the pledge breaker ALONE is URGENT (the forced-selling channel)", async () => {
    watchRows.push({ id: "w1", ticker: "PLED", name: "Pledge Co" });
    liveStocks.push({ ticker: "PLED", name: "Pledge Co", price: 100, marketCapCr: 1_000, week52Low: 80, week52High: 140 });
    analyticsFixture.push({
      profile: { ticker: "PLED" },
      detail: { thesisBreakers: breakersFor(["TB-6"]) },
    });
    await evaluateAndPersistAlerts();
    expect(alertRows.find((r) => r.key === "thesis-breaker:PLED")!.severity).toBe("URGENT");
  });

  test("only WATCH-band breakers (nothing fired) → NO tripwire alert (they ride in the dossier)", async () => {
    watchRows.push({ id: "w1", ticker: "OKCO", name: "OK Co" });
    liveStocks.push({ ticker: "OKCO", name: "OK Co", price: 100, marketCapCr: 1_000, week52Low: 80, week52High: 140 });
    analyticsFixture.push({
      profile: { ticker: "OKCO" },
      detail: { thesisBreakers: breakersFor([]) },
    });
    await evaluateAndPersistAlerts();
    expect(alertRows.find((r) => r.key === "thesis-breaker:OKCO")).toBeUndefined();
  });

  test("a company with NO thesis-breaker report (no dossier) → no alert, honest", async () => {
    watchRows.push({ id: "w1", ticker: "NODOSS", name: "No Dossier Co" });
    liveStocks.push({ ticker: "NODOSS", name: "No Dossier Co", price: 100, marketCapCr: 1_000, week52Low: 80, week52High: 140 });

    await evaluateAndPersistAlerts();
    expect(alertRows.find((r) => r.key === "thesis-breaker:NODOSS")).toBeUndefined();
  });

  test("the lane never double-fires: a re-run the same day upserts (key+dateKey dedupe)", async () => {
    watchRows.push({ id: "w1", ticker: "KPIT", name: "KPIT Technologies" });
    liveStocks.push({ ticker: "KPIT", name: "KPIT Technologies", price: 1_400, marketCapCr: 40_000, week52Low: 900, week52High: 1_600 });
    analyticsFixture.push({
      profile: { ticker: "KPIT" },
      detail: { thesisBreakers: breakersFor(["TB-1"]) },
    });
    await evaluateAndPersistAlerts();
    await evaluateAndPersistAlerts();
    const trips = alertRows.filter((r) => r.key === "thesis-breaker:KPIT");
    expect(trips).toHaveLength(1);
  });
});

describe("evaluateAndPersistAlerts — the ASSUMPTION-BREAK lane (v4.26. Round-2 10-g, F3)", () => {

  const activeCall = (ticker: string, driversJson: string, dateKey = "2026-10-11") => ({
    ticker,
    method: "forward-prediction",
    dateKey,
    basePct: 14,
    confidence: "HIGH",
    driversJson,
    createdAt: new Date(Date.now() - 30 * 86_400_000),
  });

  test("assumed 14%/yr vs trailing 4.1%/yr (29% of the assumption) → URGENT, key assumption-broken:TICKER, both numbers named", async () => {
    watchRows.push({ id: "w1", ticker: "KPIT", name: "KPIT Technologies" });
    liveStocks.push({ ticker: "KPIT", name: "KPIT Technologies", price: 1_400, marketCapCr: 40_000, week52Low: 900, week52High: 1_600 });
    predictionSnapshotRows.push(activeCall("KPIT", JSON.stringify({ fundamentalsRatePct: 14 })));
    quarterlyRows.push(
      { ticker: "KPIT", periodEndKey: "2026-12-31", periodLabel: "Dec 2026", patCr: 101 },
      { ticker: "KPIT", periodEndKey: "2026-09-30", periodLabel: "Sep 2026", patCr: 100 },
    );
    await evaluateAndPersistAlerts();
    const broken = alertRows.find((r) => r.key === "assumption-broken:KPIT");
    expect(broken).toBeDefined();
    expect(broken!.severity).toBe("URGENT");
    expect(broken!.title).toContain("KPIT Technologies's stored call assumed 14%/yr growth");
    expect(broken!.title).toContain("the last 2 quarters annualize to 4.1%/yr");
    expect(broken!.detail).toContain("Assumed 14%/yr");
    expect(broken!.detail).toContain("annualize to 4.1%/yr");
    expect(broken!.detail).toContain("29% of the assumption");
    expect(broken!.detail).toContain("(Sep 2026 → Dec 2026)");
    expect(broken!.detail).toContain("re-check the thesis before adding");
    expect(broken!.detail.length).toBeLessThanOrEqual(1000);
    expect(broken!.title.length).toBeLessThanOrEqual(240);
  });

  test("delivery in the 40–60% band → WATCH (the older-row earningsCagrPct fallback drives it)", async () => {
    watchRows.push({ id: "w1", ticker: "RUPA", name: "Rupa & Co" });
    liveStocks.push({ ticker: "RUPA", name: "Rupa & Co", price: 210, marketCapCr: 2_500, week52Low: 205, week52High: 480 });

    predictionSnapshotRows.push(activeCall("RUPA", JSON.stringify({ earningsCagrPct: 40 })));
    quarterlyRows.push(
      { ticker: "RUPA", periodEndKey: "2026-12-31", periodLabel: "Dec 2026", patCr: 105 },
      { ticker: "RUPA", periodEndKey: "2026-09-30", periodLabel: "Sep 2026", patCr: 100 },
    );
    await evaluateAndPersistAlerts();
    const broken = alertRows.find((r) => r.key === "assumption-broken:RUPA");
    expect(broken).toBeDefined();
    expect(broken!.severity).toBe("WATCH");
    expect(broken!.detail).toContain("Assumed 40%/yr");
    expect(broken!.detail).toContain("53.9% of the assumption");
  });

  test("delivery at 60%+ of the assumption → the premise is HOLDING → NO alert", async () => {
    watchRows.push({ id: "w1", ticker: "OKCO", name: "OK Co" });
    liveStocks.push({ ticker: "OKCO", name: "OK Co", price: 100, marketCapCr: 1_000, week52Low: 80, week52High: 140 });
    predictionSnapshotRows.push(activeCall("OKCO", JSON.stringify({ fundamentalsRatePct: 30 })));
    quarterlyRows.push(
      { ticker: "OKCO", periodEndKey: "2026-12-31", periodLabel: "Dec 2026", patCr: 105 },
      { ticker: "OKCO", periodEndKey: "2026-09-30", periodLabel: "Sep 2026", patCr: 100 },
    );
    await evaluateAndPersistAlerts();
    expect(alertRows.find((r) => r.key === "assumption-broken:OKCO")).toBeUndefined();
  });

  test("null-honesty: no quarterly rows / an assumption under 8% / no assumption at all → NO alert", async () => {
    watchRows.push({ id: "w1", ticker: "NOQ", name: "No Quarters Co" });
    watchRows.push({ id: "w2", ticker: "SMAL", name: "Small Assumption Co" });
    watchRows.push({ id: "w3", ticker: "NOASSUME", name: "No Assumption Co" });
    liveStocks.push(
      { ticker: "NOQ", name: "No Quarters Co", price: 100, marketCapCr: 1_000, week52Low: 80, week52High: 140 },
      { ticker: "SMAL", name: "Small Assumption Co", price: 100, marketCapCr: 1_000, week52Low: 80, week52High: 140 },
      { ticker: "NOASSUME", name: "No Assumption Co", price: 100, marketCapCr: 1_000, week52Low: 80, week52High: 140 },
    );
    predictionSnapshotRows.push(
      activeCall("NOQ", JSON.stringify({ fundamentalsRatePct: 14 })),
      activeCall("SMAL", JSON.stringify({ fundamentalsRatePct: 7.9 })),
      activeCall("NOASSUME", JSON.stringify({ iiScore: 62 })),
    );
    await evaluateAndPersistAlerts();
    expect(alertRows.find((r) => r.key === "assumption-broken:NOQ")).toBeUndefined();
    expect(alertRows.find((r) => r.key === "assumption-broken:SMAL")).toBeUndefined();
    expect(alertRows.find((r) => r.key === "assumption-broken:NOASSUME")).toBeUndefined();
  });

  test("an OLD call (createdAt 13 months back) or a REFUSAL row never feeds the lane", async () => {
    watchRows.push({ id: "w1", ticker: "STALE", name: "Stale Call Co" });
    watchRows.push({ id: "w2", ticker: "REFU", name: "Refused Co" });
    liveStocks.push(
      { ticker: "STALE", name: "Stale Call Co", price: 100, marketCapCr: 1_000, week52Low: 80, week52High: 140 },
      { ticker: "REFU", name: "Refused Co", price: 100, marketCapCr: 1_000, week52Low: 80, week52High: 140 },
    );
    predictionSnapshotRows.push(
      { ...activeCall("STALE", JSON.stringify({ fundamentalsRatePct: 14 })), createdAt: new Date(Date.now() - 397 * 86_400_000) },
      { ticker: "REFU", method: "forward-prediction-refused", dateKey: "2026-10-11", basePct: null, confidence: "REFUSED", driversJson: JSON.stringify({ fundamentalsRatePct: 14 }), createdAt: new Date() },
    );
    quarterlyRows.push(
      { ticker: "STALE", periodEndKey: "2026-12-31", periodLabel: "Dec 2026", patCr: 101 },
      { ticker: "STALE", periodEndKey: "2026-09-30", periodLabel: "Sep 2026", patCr: 100 },
      { ticker: "REFU", periodEndKey: "2026-12-31", periodLabel: "Dec 2026", patCr: 101 },
      { ticker: "REFU", periodEndKey: "2026-09-30", periodLabel: "Sep 2026", patCr: 100 },
    );
    await evaluateAndPersistAlerts();
    expect(alertRows.find((r) => r.key === "assumption-broken:STALE")).toBeUndefined();
    expect(alertRows.find((r) => r.key === "assumption-broken:REFU")).toBeUndefined();
  });

  test("the LATEST active snapshot is the one judged (an older row with a different assumption loses)", async () => {
    watchRows.push({ id: "w1", ticker: "LATE", name: "Late Call Co" });
    liveStocks.push({ ticker: "LATE", name: "Late Call Co", price: 100, marketCapCr: 1_000, week52Low: 80, week52High: 140 });
    predictionSnapshotRows.push(
      { ...activeCall("LATE", JSON.stringify({ fundamentalsRatePct: 14 }), "2026-10-11") },
      { ...activeCall("LATE", JSON.stringify({ fundamentalsRatePct: 5 }), "2026-09-10") },
    );
    quarterlyRows.push(
      { ticker: "LATE", periodEndKey: "2026-12-31", periodLabel: "Dec 2026", patCr: 101 },
      { ticker: "LATE", periodEndKey: "2026-09-30", periodLabel: "Sep 2026", patCr: 100 },
    );
    await evaluateAndPersistAlerts();
    const broken = alertRows.find((r) => r.key === "assumption-broken:LATE");
    expect(broken).toBeDefined();
    expect(broken!.detail).toContain("Assumed 14%/yr");
  });

  test("the lane never double-fires: a re-run the same day upserts (key+dateKey dedupe)", async () => {
    watchRows.push({ id: "w1", ticker: "KPIT", name: "KPIT Technologies" });
    liveStocks.push({ ticker: "KPIT", name: "KPIT Technologies", price: 1_400, marketCapCr: 40_000, week52Low: 900, week52High: 1_600 });
    predictionSnapshotRows.push(activeCall("KPIT", JSON.stringify({ fundamentalsRatePct: 14 })));
    quarterlyRows.push(
      { ticker: "KPIT", periodEndKey: "2026-12-31", periodLabel: "Dec 2026", patCr: 101 },
      { ticker: "KPIT", periodEndKey: "2026-09-30", periodLabel: "Sep 2026", patCr: 100 },
    );
    await evaluateAndPersistAlerts();
    await evaluateAndPersistAlerts();
    expect(alertRows.filter((r) => r.key === "assumption-broken:KPIT")).toHaveLength(1);
  });
});
