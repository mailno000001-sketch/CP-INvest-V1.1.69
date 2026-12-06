import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

interface DigestRow {
  digestDate: string;
  summaryJson: string;
  createdAt: Date;
}
interface AlertRow {
  key: string;
  ticker: string;
  title: string;
  severity: string;
  dateKey: string;
  createdAt: Date;
}

let digestRows: DigestRow[] = [];
let alertRows: AlertRow[] = [];
let watchRows: Array<{ ticker: string; kind: string }> = [];
let researchRows: Array<{ ticker: string; changePct: number | null }> = [];

let researchDayRows: Record<string, string> = {};

let digestFindUniqueThrows = false;

const upserts: Array<{ where: { digestDate: string }; summaryJson: string }> = [];
const alertQueries: Array<{ gt: string | null; take?: number }> = [];
const previousQueries: Array<{ lt: string }> = [];
const researchDayLookups: string[] = [];

const fakeDb = {
  dailyDigest: {
    findFirst: async (args: { where: { digestDate: { lt: string } }; orderBy: unknown; select: unknown }) => {
      previousQueries.push(args.where.digestDate);

      const prev = digestRows.find((r) => r.digestDate < args.where.digestDate.lt);
      return prev ? { summaryJson: prev.summaryJson } : null;
    },
    findUnique: async (args: { where: { digestDate: string }; select?: unknown }) => {
      if (digestFindUniqueThrows) throw new Error("simulated sqlite lock");
      const row = digestRows.find((r) => r.digestDate === args.where.digestDate);
      return row ? { ...row } : null;
    },
    upsert: async (args: {
      where: { digestDate: string };
      update: { summaryJson: string };
      create: { digestDate: string; summaryJson: string };
    }) => {
      upserts.push({ where: args.where, summaryJson: args.create.summaryJson });
      const existing = digestRows.find((r) => r.digestDate === args.where.digestDate);
      if (existing) existing.summaryJson = args.create.summaryJson;
      else digestRows.push({ digestDate: args.create.digestDate, summaryJson: args.create.summaryJson, createdAt: new Date() });
      return args.create;
    },
  },
  alertEvent: {
    findMany: async (args: { where: { dateKey: { gt: string } }; orderBy: unknown[]; take: number }) => {
      alertQueries.push({ gt: args.where.dateKey.gt, take: args.take });
      return alertRows
        .filter((r) => r.dateKey > args.where.dateKey.gt)
        .slice()
        .sort((a, b) => (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : 0))
        .slice(0, args.take)
        .map((r) => ({ ...r }));
    },
  },
  watchlistItem: {
    findMany: async (args: { where: { kind: string }; select: unknown }) =>
      watchRows.filter((w) => w.kind === args.where.kind).map((w) => ({ ...w })),
  },
  researchResult: {
    findMany: async (args: { where: { ticker: { in: string[] } }; select: unknown }) =>
      researchRows.filter((r) => args.where.ticker.in.includes(r.ticker)).map((r) => ({ ...r })),
  },
  researchDay: {
    findUnique: async (args: { where: { dateKey: string }; select: unknown }) => {
      researchDayLookups.push(args.where.dateKey);
      const status = researchDayRows[args.where.dateKey];
      return status === undefined ? null : { status };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

let autoFetchOn = true;
const realAutoFetch = await import("../../src/lib/auto-fetch-control");
mock.module("@/lib/auto-fetch-control", () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => autoFetchOn,
}));

interface ExitItem {
  ticker: string;
  name: string;
  signal: string;
  reasons?: string[];
  plainEnglish?: string;
}
let exitItems: ExitItem[] = [];
let exitGetCalls = 0;
let exitGetFails = false;

let exitGetHold: Promise<void> | null = null;

const exitRouteFactory = () => ({
  GET: async () => {
    exitGetCalls++;
    if (exitGetHold) await exitGetHold;
    if (exitGetFails) {
      return { ok: false, status: 500, json: async () => ({ error: "assembly exploded" }) };
    }
    return { ok: true, status: 200, json: async () => ({ items: exitItems }) };
  },
  POST: async () => ({ ok: true, status: 202, json: async () => ({}) }),
});
mock.module("@/app/api/exit-signals/route", exitRouteFactory);
mock.module(require.resolve("@/app/api/exit-signals/route"), exitRouteFactory);

const SUT_PATH = require.resolve("../../src/lib/market-data/alert-digest-service");
const SUT_FRESH = SUT_PATH + "?iso=alert-digest-service-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const {
  generateDailyDigest,
  getStoredDigest,
  digestAutoTick,
  ensureAlertDigestScheduler,
  isDigestRunning,
} = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/alert-digest-service");

const { istDateKey } = await import("../../src/lib/engine/order-tracking");
const IST_OFFSET_MS = 5.5 * 3600_000;
const istMinutesNow = () => {
  const d = new Date(Date.now() + IST_OFFSET_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const todayKey = () => istDateKey(Date.now());
const yesterdayKey = () => istDateKey(Date.now() - 86_400_000);

function loadCanonicalFixtures(): void {
  exitItems = [
    { ticker: "TCS", name: "Tata Consultancy Services", signal: "HOLD", reasons: [], plainEnglish: "intact" },
    { ticker: "ZZ-STEEL", name: "ZZ Steel", signal: "EXIT REVIEW", reasons: ["Thesis review: THESIS BROKEN"] },
    { ticker: "ABC-PHARMA", name: "ABC Pharma", signal: "REVIEW SOON", plainEnglish: "weakening" },
    { ticker: "RELIANCE", name: "Reliance Industries", signal: "EXIT REVIEW", reasons: ["Thesis review: THESIS BROKEN."] },
    { ticker: "INFY", name: "Infosys", signal: "HOLD & ACCUMULATE", reasons: ["Valuation verdict: CHEAP"] },
  ];
  alertRows = [

    { key: "mega-order:RELIANCE", ticker: "RELIANCE", title: "Mega order win: ~22% of market cap", severity: "URGENT", dateKey: todayKey(), createdAt: new Date() },
    { key: "near-52w-low:MRF", ticker: "MRF", title: "MRF is within 5% of its 52-week low", severity: "WATCH", dateKey: todayKey(), createdAt: new Date() },
    { key: "at-52w-high:INFY", ticker: "INFY", title: "INFY is at its 52-week high", severity: "INFO", dateKey: todayKey(), createdAt: new Date() },

    { key: "odd:XXX", ticker: "XXX", title: "Odd severity row", severity: "WEIRD", dateKey: todayKey(), createdAt: new Date() },
  ];
  watchRows = [{ ticker: "MRF", kind: "STOCK" }, { ticker: "TCS", kind: "STOCK" }, { ticker: "INFY", kind: "STOCK" }, { ticker: "RELIANCE", kind: "STOCK" }, { ticker: "ABC-PHARMA", kind: "STOCK" }];
  researchRows = [
    { ticker: "MRF", changePct: -4.2 },
    { ticker: "TCS", changePct: 0.8 },
    { ticker: "INFY", changePct: 3.4 },
    { ticker: "RELIANCE", changePct: null },
    { ticker: "ABC-PHARMA", changePct: -1.2 },
  ];

  const prevDate = yesterdayKey();
  digestRows = [
    {
      digestDate: prevDate,
      summaryJson: JSON.stringify({
        date: prevDate,
        summary: {
          date: prevDate,
          counts: { exitReview: 1, reviewSoon: 1, hold: 1, holdAndAccumulate: 1, urgentAlerts: 0, watchAlerts: 1 },
        },
      }),
      createdAt: new Date(Date.now() - 86_400_000),
    },
  ];
}

const todayRow = () => digestRows.find((r) => r.digestDate === todayKey());

beforeEach(() => {
  digestRows = [];
  alertRows = [];
  watchRows = [];
  researchRows = [];
  researchDayRows = {};
  digestFindUniqueThrows = false;
  upserts.length = 0;
  alertQueries.length = 0;
  previousQueries.length = 0;
  researchDayLookups.length = 0;
  exitItems = [];
  exitGetCalls = 0;
  exitGetFails = false;
  exitGetHold = null;
  autoFetchOn = true;
});

describe("generateDailyDigest — the morning-briefing compilation", () => {
  test("fixture db rows → one digest with the expected headline, sections and deltas", async () => {
    loadCanonicalFixtures();
    const digest = await generateDailyDigest("manual");

    expect(digest.date).toBe(todayKey());

    expect(digest.headline).toMatchObject({
      needsAttention: true,
      exitReview: 2,
      reviewSoon: 1,
      hold: 1,
      holdAndAccumulate: 1,
      newAlerts: 4,
      urgentAlerts: 1,
      watchAlerts: 1,
      bigMovers: 2,
    });

    expect(digest.sections.exitSignals.map((s) => s.ticker)).toEqual(["RELIANCE", "ZZ-STEEL", "ABC-PHARMA", "TCS", "INFY"]);

    expect(digest.sections.exitSignals.find((s) => s.ticker === "ZZ-STEEL")?.reason).toBe("Thesis review: THESIS BROKEN");
    expect(digest.sections.exitSignals.find((s) => s.ticker === "ABC-PHARMA")?.reason).toBe("weakening");
    expect(digest.sections.exitSignals.find((s) => s.ticker === "TCS")?.reason).toBe("intact");

    expect(digest.sections.newAlerts.map((a) => `${a.severity}:${a.ticker}`)).toEqual([
      "URGENT:RELIANCE",
      "WATCH:MRF",
      "INFO:INFY",
      "INFO:XXX",
    ]);

    expect(digest.sections.bigMovers).toEqual([
      { ticker: "MRF", changePct: -4.2 },
      { ticker: "INFY", changePct: 3.4 },
    ]);

    expect(digest.sections.deltasVsYesterday).toEqual([
      "1 new EXIT REVIEW vs yesterday",
      "1 new URGENT alert vs yesterday",
    ]);
    expect(digest.comparedToDate).toBe(yesterdayKey());

    expect(digest.summary).toEqual({
      date: todayKey(),
      counts: { exitReview: 2, reviewSoon: 1, hold: 1, holdAndAccumulate: 1, urgentAlerts: 1, watchAlerts: 1 },
    });
    expect(digest.totals).toEqual({ exitSignals: 5, newAlerts: 4, bigMovers: 2 });
  });

  test("the previous-digest lookup asks for the LATEST row strictly before today", async () => {
    loadCanonicalFixtures();
    await generateDailyDigest("manual");
    expect(previousQueries.length).toBe(1);
    expect(previousQueries[0]!.lt).toBe(todayKey());
  });

  test("new alerts are windowed to dateKey > the previous digest date (take 80)", async () => {
    loadCanonicalFixtures();
    await generateDailyDigest("manual");
    expect(alertQueries.length).toBe(1);
    expect(alertQueries[0]!.gt).toBe(yesterdayKey());
    expect(alertQueries[0]!.take).toBe(80);
  });

  test("FIRST digest (no previous row) → the honest 2-day alert window, no deltas", async () => {
    loadCanonicalFixtures();
    digestRows = [];
    const digest = await generateDailyDigest("scheduled");
    const expectedSince = istDateKey(Date.now() - 2 * 86_400_000);
    expect(alertQueries[0]!.gt).toBe(expectedSince);
    expect(digest.comparedToDate).toBeNull();
    expect(digest.sections.deltasVsYesterday).toEqual([]);
  });

  test("funds carry no day moves — only STOCK watchlist rows are read", async () => {
    loadCanonicalFixtures();
    watchRows.push({ ticker: "FUND-X", kind: "FUND" });
    await generateDailyDigest("manual");

    const digest = await getStoredDigest();
    expect(digest?.digest.sections.bigMovers.map((m) => m.ticker)).not.toContain("FUND-X");
  });
});

describe("generateDailyDigest — the persistence contract", () => {
  test("one DailyDigest row per IST date: upsert keyed on digestDate, summaryJson = digest + generatedAt + generatedBy", async () => {
    loadCanonicalFixtures();
    const digest = await generateDailyDigest("manual");

    expect(upserts.length).toBe(1);
    expect(upserts[0]!.where).toEqual({ digestDate: todayKey() });
    const stored = JSON.parse(upserts[0]!.summaryJson);
    expect(stored.date).toBe(digest.date);
    expect(stored.headline).toEqual(digest.headline);
    expect(stored.generatedBy).toBe("manual");
    expect(typeof stored.generatedAt).toBe("string");

    expect(digestRows.filter((r) => r.digestDate === todayKey()).length).toBe(1);
    expect(digestRows.length).toBe(2);
    expect(todayRow()!.summaryJson).toBe(upserts[0]!.summaryJson);
  });

  test("a same-day manual REGENERATION rewrites today's row — never duplicates (the unique digestDate upsert)", async () => {
    loadCanonicalFixtures();
    await generateDailyDigest("manual");

    researchRows = researchRows.map((r) => (r.ticker === "TCS" ? { ...r, changePct: -7.5 } : r));
    const second = await generateDailyDigest("manual");

    expect(upserts.length).toBe(2);
    expect(digestRows.filter((r) => r.digestDate === todayKey()).length).toBe(1);
    expect(second.sections.bigMovers[0]).toEqual({ ticker: "TCS", changePct: -7.5 });
    expect(JSON.parse(todayRow()!.summaryJson).headline).toEqual(second.headline);
  });

  test("getStoredDigest round-trips today's row (default: today IST)", async () => {
    loadCanonicalFixtures();
    await generateDailyDigest("manual");
    const stored = await getStoredDigest();
    expect(stored).not.toBeNull();
    expect(stored!.digest.date).toBe(todayKey());
    expect(stored!.digest.generatedBy).toBe("manual");
    expect(typeof stored!.createdAt).toBe("string");
  });

  test("getStoredDigest — honest null on a missing date, corrupt JSON, and a foreign-date row", async () => {
    loadCanonicalFixtures();
    await generateDailyDigest("manual");

    expect(await getStoredDigest("2001-01-01")).toBeNull();

    todayRow()!.summaryJson = "not json at all{";
    expect(await getStoredDigest()).toBeNull();

    todayRow()!.summaryJson = JSON.stringify({ date: "1999-12-31", summary: { date: "1999-12-31", counts: {} } });
    expect(await getStoredDigest()).toBeNull();
  });
});

describe("generateDailyDigest — honest degradation", () => {
  test("empty db → an empty-but-valid digest (calm no-data state), still persisted, never throws", async () => {
    const digest = await generateDailyDigest("boot-catchup");
    expect(digest.headline).toMatchObject({
      needsAttention: false,
      exitReview: 0,
      reviewSoon: 0,
      hold: 0,
      holdAndAccumulate: 0,
      newAlerts: 0,
      urgentAlerts: 0,
      watchAlerts: 0,
      bigMovers: 0,
    });
    expect(digest.nothingNeedsAttention).toBe(true);
    expect(digest.emptyStateText).toBe("Nothing needs attention today — no holdings or watchlist signals to brief yet.");
    expect(digest.sections.exitSignals).toEqual([]);
    expect(digest.sections.newAlerts).toEqual([]);
    expect(digest.sections.bigMovers).toEqual([]);
    expect(digestRows.length).toBe(1);
  });

  test("an unreadable previous-digest row → null previous (no deltas, never guesses)", async () => {
    loadCanonicalFixtures();
    digestRows[0]!.summaryJson = "{{corrupt";
    const digest = await generateDailyDigest("manual");
    expect(digest.comparedToDate).toBeNull();
    expect(digest.sections.deltasVsYesterday).toEqual([]);

    expect(digest.headline.exitReview).toBe(2);
  });

  test("a failed exit-signals assembly → NOTHING persisted (an honest absence beats a false all-clear)", async () => {
    loadCanonicalFixtures();
    exitGetFails = true;
    await expect(generateDailyDigest("scheduled")).rejects.toThrow("exit-signals assembly failed: assembly exploded");
    expect(upserts.length).toBe(0);
    expect(todayRow()).toBeUndefined();
  });

  test("an exit-signals GET that THROWS → rejection, nothing persisted", async () => {
    loadCanonicalFixtures();
    const throwingFactory = () => ({
      GET: async () => {
        throw new Error("route blew up");
      },
      POST: async () => ({ ok: true }),
    });
    mock.module(require.resolve("@/app/api/exit-signals/route"), throwingFactory);

    const fresh = (await import(SUT_PATH + "?iso=alert-digest-throw-test")) as typeof import("../../src/lib/market-data/alert-digest-service");
    await expect(fresh.generateDailyDigest("scheduled")).rejects.toThrow("route blew up");
    expect(upserts.length).toBe(0);

    mock.module(require.resolve("@/app/api/exit-signals/route"), exitRouteFactory);
  });
});

describe("generateDailyDigest — single-flight", () => {
  test("concurrent callers share ONE in-flight promise (one GET, one upsert)", async () => {
    loadCanonicalFixtures();
    let releaseHold: () => void = () => {};
    exitGetHold = new Promise<void>((resolve) => {
      releaseHold = resolve;
    });
    const p1 = generateDailyDigest("manual");
    const p2 = generateDailyDigest("manual");
    const p3 = generateDailyDigest("manual");

    expect(isDigestRunning()).toBe(true);
    releaseHold();
    const [d1, d2, d3] = await Promise.all([p1, p2, p3]);
    expect(exitGetCalls).toBe(1);
    expect(upserts.length).toBe(1);
    expect(d1).toBe(d2);
    expect(d2).toBe(d3);
    expect(isDigestRunning()).toBe(false);
  });
});

describe("digestAutoTick — the scheduled tick's gates", () => {
  test("not armed → honest no-op (before ensureAlertDigestScheduler)", async () => {
    const res = await digestAutoTick();
    expect(res).toEqual({ ran: false, note: "not armed" });
  });

  test("ensureAlertDigestScheduler is idempotent and arms the tick", async () => {
    ensureAlertDigestScheduler();
    ensureAlertDigestScheduler();
    autoFetchOn = true;
    digestRows.push({ digestDate: todayKey(), summaryJson: "{}", createdAt: new Date() });
    const res = await digestAutoTick();
    expect(res.ran).toBe(false);
    expect(res.note).toBe("today's digest already stored");
    expect(exitGetCalls).toBe(0);
  });

  test("auto-fetch master switch OFF → the tick is skipped (manual POSTs are never gated)", async () => {
    ensureAlertDigestScheduler();
    autoFetchOn = false;
    const res = await digestAutoTick();
    expect(res).toEqual({ ran: false, note: "auto-fetch master switch off" });
    expect(exitGetCalls).toBe(0);
    autoFetchOn = true;
  });

  test("due via ResearchDay status done → the digest generates and persists", async () => {
    ensureAlertDigestScheduler();
    loadCanonicalFixtures();
    researchDayRows[todayKey()] = "done";
    const res = await digestAutoTick();
    expect(res).toEqual({ ran: true, note: "digest generated" });
    expect(digestRows.some((r) => r.digestDate === todayKey())).toBe(true);
    expect(JSON.parse(digestRows.find((r) => r.digestDate === todayKey())!.summaryJson).generatedBy).toBe("scheduled");
  });

  test("master pass not done + before the 21:15 IST fallback → not due yet (the fallback slot honestly covers late passes)", async () => {
    ensureAlertDigestScheduler();
    loadCanonicalFixtures();
    researchDayRows[todayKey()] = "running";
    const res = await digestAutoTick();
    if (istMinutesNow() < 21 * 60 + 15) {
      expect(res).toEqual({ ran: false, note: "not due yet (waiting for the 18:45 IST master pass)" });
      expect(exitGetCalls).toBe(0);
    } else {

      expect(res).toEqual({ ran: true, note: "digest generated" });
    }
  });

  test("boot-stagger grace window → the SCHEDULED check defers (the boot-storm guard)", async () => {
    ensureAlertDigestScheduler();
    loadCanonicalFixtures();

    const hadFlag = process.env.CC_TEST_RUNNER;
    const { resetBootClockForTests } = await import("../../src/lib/boot-grace");
    delete process.env.CC_TEST_RUNNER;
    try {
      resetBootClockForTests();
      const res = await digestAutoTick();
      expect(res).toEqual({ ran: false, note: "boot-stagger grace window" });
      expect(exitGetCalls).toBe(0);
    } finally {
      if (hadFlag !== undefined) process.env.CC_TEST_RUNNER = hadFlag;
      resetBootClockForTests();
    }
  });

  test("a tick error NEVER kills the chain — the note carries the sliced error", async () => {
    ensureAlertDigestScheduler();
    digestFindUniqueThrows = true;
    const res = await digestAutoTick();
    expect(res.ran).toBe(false);
    expect(res.note.startsWith("error: simulated sqlite lock")).toBe(true);
    digestFindUniqueThrows = false;
  });
});

afterAll(() => {
  const s = (globalThis as unknown as { __alertDigest?: { timer: ReturnType<typeof setTimeout> | null; timerArmed: boolean } }).__alertDigest;
  if (!s) return;
  if (s.timer != null) clearTimeout(s.timer);
  s.timer = null;
  s.timerArmed = false;
});
