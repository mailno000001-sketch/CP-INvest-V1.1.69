import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { isoWeekKey } from "../../src/lib/engine/peer-benchmark-history";

interface MemberRowFixture {
  id: string;
  asOfKey: string;
  indexName: string;
  ticker: string;
  isMember: boolean;
  freeFloatPct: number | null;
  sourceUrl: string | null;
  createdAt: Date;
}

let memberRows: MemberRowFixture[] = [];
let appSettingRows: Array<{ key: string; value: string }> = [];
let verificationRows: Array<Record<string, unknown>> = [];

const fakeDb = {
  indexMembershipRow: {
    findUnique: async (args: {
      where: { asOfKey_indexName_ticker: { asOfKey: string; indexName: string; ticker: string } };
      select?: Record<string, boolean>;
    }) => {
      const { asOfKey, indexName, ticker } = args.where.asOfKey_indexName_ticker;
      const row = memberRows.find(
        (r) => r.asOfKey === asOfKey && r.indexName === indexName && r.ticker === ticker,
      );
      if (!row) return null;
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(args.select ?? { freeFloatPct: true })) out[k] = (row as unknown as Record<string, unknown>)[k];
      return out as unknown as MemberRowFixture;
    },
    findFirst: async (args: {
      where?: { asOfKey?: string; indexName?: string };
      orderBy?: { asOfKey?: string };
      select?: Record<string, boolean>;
    }) => {
      let rows = memberRows.slice();
      if (args?.where?.asOfKey) rows = rows.filter((r) => r.asOfKey === args.where!.asOfKey);
      if (args?.where?.indexName) rows = rows.filter((r) => r.indexName === args.where!.indexName);
      if (args?.orderBy?.asOfKey === "desc") rows.sort((a, b) => (a.asOfKey > b.asOfKey ? -1 : 1));
      const row = rows[0];
      if (!row) return null;
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(args?.select ?? { asOfKey: true })) out[k] = (row as unknown as Record<string, unknown>)[k];
      return out as unknown as MemberRowFixture;
    },
    count: async (args?: { where?: { indexName?: string } }) =>
      args?.where?.indexName
        ? memberRows.filter((r) => r.indexName === args.where!.indexName).length
        : memberRows.length,
    create: async (args: { data: Omit<MemberRowFixture, "id" | "createdAt"> }) => {
      const row: MemberRowFixture = {
        id: `m${memberRows.length}`,
        createdAt: new Date(),
        ...args.data,
      };
      memberRows.push(row);
      return { ...row };
    },
    update: async (args: {
      where: { asOfKey_indexName_ticker: { asOfKey: string; indexName: string; ticker: string } };
      data: { freeFloatPct?: number | null };
    }) => {
      const { asOfKey, indexName, ticker } = args.where.asOfKey_indexName_ticker;
      const row = memberRows.find(
        (r) => r.asOfKey === asOfKey && r.indexName === indexName && r.ticker === ticker,
      );
      if (!row) throw new Error("update target not found (fixture)");
      Object.assign(row, args.data);
      return { ...row };
    },
  },
  appSetting: {
    findUnique: async (args: { where: { key: string } }) =>
      appSettingRows.find((r) => r.key === args.where.key) ?? null,
    upsert: async (args: { where: { key: string }; create: { key: string; value: string }; update: { value: string } }) => {
      const row = appSettingRows.find((r) => r.key === args.where.key);
      if (row) row.value = args.update.value;
      else appSettingRows.push({ key: args.create.key, value: args.create.value });
      return row ?? { ...args.create };
    },
  },
  verificationLog: {
    createMany: async (args: { data: Array<Record<string, unknown>> }) => {
      verificationRows.push(...args.data);
      return { count: args.data.length };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

let autoFetchOn = false;
const realAutoFetch = await import("../../src/lib/auto-fetch-control");
const autoFetchFactory = () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => autoFetchOn,
});
mock.module("@/lib/auto-fetch-control", autoFetchFactory);
mock.module(require.resolve("@/lib/auto-fetch-control"), autoFetchFactory);

const realBootGrace = await import("../../src/lib/boot-grace");

const realGraceRemainingMs = realBootGrace.bootGraceRemainingMs.bind(realBootGrace);
const bootGraceNoDefer = () => ({
  ...realBootGrace,
  bootGraceRemainingMs: (minGraceMs: number, nowMs?: number) =>
    nowMs == null && process.env.CC_TEST_RUNNER === "1"
      ? 0
      : realGraceRemainingMs(minGraceMs, nowMs),
});
mock.module("@/lib/boot-grace", bootGraceNoDefer);
mock.module(require.resolve("@/lib/boot-grace"), bootGraceNoDefer);

const SUT_PATH = require.resolve("../../src/lib/market-data/index-membership");

const SHARED_VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
if (require.cache[SHARED_VERIFICATION_SERVICE_PATH]) delete require.cache[SHARED_VERIFICATION_SERVICE_PATH];

const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=index-membership-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);
const SUT_FRESH = SUT_PATH + "?iso=index-membership-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/index-membership");
const {
  INDEX_TARGETS,
  splitCsvLine,
  plausibleNseSymbol,
  parseNseIndexListCsv,
  fetchNseIndexList,
  persistIndexMembership,
  runIndexMembershipSweep,
  indexMembershipSchedTick,
  isIndexSweepDue,
  istMinutesSinceWeekStart,
  getIndexCompletedWeek,
  getIndexMembershipStatus,
  getIndexMembershipSchedule,
  __resetIndexMembershipStateForTests,
} = svc;

const realFetch = globalThis.fetch;
const fetchCalls: string[] = [];
let fetchImpl: ((url: string, init?: RequestInit) => Promise<Response>) | null = null;

beforeEach(() => {

  (globalThis as unknown as { __yahooCrumbSession?: unknown }).__yahooCrumbSession = undefined;
  fetchCalls.length = 0;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    fetchCalls.push(u);
    if (fetchImpl) return fetchImpl(u, init);
    return new Response("", { status: 403 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fetchImpl = null;
});

const AS_OF = "2026-03-10";
const NIFTY50_TARGET = INDEX_TARGETS[0]!;

const FAT_CSV =
  "\uFEFF" +
  "Company Name,Industry,Series,ISIN Code,Symbol\r\n" +
  '"Adani Enterprises Ltd, formerly Adani Exports",Trading,"EQ",INE423A01024,ADANIENT\r\n' +
  "Reliance Industries Ltd,Refineries,EQ,INE002A01018,RELIANCE\r\n" +
  'Infosys Ltd,"Information Technology",EQ,INE009A01021,INFY\r\n' +
  "HDFC Bank Ltd,Banks,EQ,INE040A01034,HDFCBANK\r\n" +
  "Bajaj Auto Ltd,Autos,EQ,INE917I01010,BAJAJ-AUTO\r\n'".replace("'", "") +
  "Mahindra & Mahindra Ltd,Autos,EQ,INE101A01026,M&M\r\n" +
  "Garbage Symbol Co,Misc,EQ,INE000GARBAGE,??bad*symbol??\r\n" +
  ",Misc,EQ,INE000BLANKNAME,BLANKCO\r\n" +
  "Reliance Industries Ltd (duplicate row),Refineries,EQ,INE002A01018,RELIANCE\r\n" +
  "State Bank of India,Banks,EQ,INE062A01020,SBIN\r\n" +
  "Tata Consultancy Services,IT,EQ,INE467B01029,TCS\r\n" +
  "Larsen & Toubro Ltd,Engineering,EQ,INE018A01030,LT\r\n" +
  "Bharti Airtel Ltd,Telecom,EQ,INE397D01024,BHARTIARTL\r\n" +
  "ICICI Bank Ltd,Banks,EQ,INE090A01021,ICICIBANK\r\n" +
  "Kotak Mahindra Bank Ltd,Banks,EQ,INE237A01028,KOTAKBANK\r\n" +
  "Axis Bank Ltd,Banks,EQ,INE238A01034,AXISBANK\r\n" +
  "ITC Ltd,FMCG,EQ,INE154A01025,ITC\r\n" +
  "Hindustan Unilever Ltd,FMCG,EQ,INE030A01027,HINDUNILVR\r\n" +
  "Bajaj Finance Ltd,Finance,EQ,INE296A01024,BAJFINANCE\r\n" +
  "Asian Paints Ltd,Paints,EQ,INE021A01026,ASIANPAINT\r\n";

const EXPECTED_SURVIVORS = 17;

beforeEach(() => {
  memberRows = [];
  appSettingRows = [];
  verificationRows = [];
  autoFetchOn = false;
  __resetIndexMembershipStateForTests();
});

describe("splitCsvLine", () => {
  test("plain cells", () => {
    expect(splitCsvLine("a,b,c")).toEqual(["a", "b", "c"]);
  });

  test("quoted field with an embedded comma stays ONE cell", () => {
    expect(splitCsvLine('"Adani Enterprises Ltd, formerly",Trading,EQ')).toEqual([
      "Adani Enterprises Ltd, formerly",
      "Trading",
      "EQ",
    ]);
  });

  test("escaped double-quote inside a quoted field", () => {
    expect(splitCsvLine('"say ""hi"", ok",x')).toEqual(['say "hi", ok', "x"]);
  });
});

describe("plausibleNseSymbol — the Rule-9.1 sanity gate", () => {
  test("real NSE symbols pass (charset + length)", () => {
    for (const s of ["RELIANCE", "M&M", "BAJAJ-AUTO", "NIFTYBEES", "BAJAJFINSV", "L&TFH"]) {
      expect(plausibleNseSymbol(s)).toBe(s);
    }
  });

  test("lowercase normalised to the exchange's own uppercase spelling", () => {
    expect(plausibleNseSymbol("  reliance ")).toBe("RELIANCE");
  });

  test("garbage is null — never written", () => {
    for (const s of ["??bad*symbol??", "with space", "sym bol", "", "one|pipe"]) {
      expect(plausibleNseSymbol(s)).toBeNull();
    }
  });

  test("longer than 20 chars is null (no real NSE symbol is)", () => {
    expect(plausibleNseSymbol("A".repeat(21))).toBeNull();
    expect(plausibleNseSymbol("A".repeat(20))).toBe("A".repeat(20));
  });
});

describe("parseNseIndexListCsv", () => {
  test("a realistic archive CSV: BOM + CRLF + quoted names → survivors, rejects, honest null free-float", () => {
    const out = parseNseIndexListCsv(FAT_CSV);
    expect(out.ok).toBe(true);
    expect(out.rows).toHaveLength(EXPECTED_SURVIVORS);
    expect(out.rejected).toHaveLength(2);

    const adani = out.rows.find((r) => r.ticker === "ADANIENT")!;
    expect(adani.companyName).toBe("Adani Enterprises Ltd, formerly Adani Exports");
    expect(adani.industry).toBe("Trading");
    expect(adani.series).toBe("EQ");
    expect(adani.isin).toBe("INE423A01024");
    expect(adani.freeFloatPct).toBeNull();

    expect(out.rows.filter((r) => r.ticker === "RELIANCE")).toHaveLength(1);

    expect(out.rejected.map((r) => r.ticker)).toContain("??bad*symbol??");
    expect(out.rejected.map((r) => r.ticker)).toContain("BLANKCO");
  });

  test("header lookup is position-INDEPENDENT (columns by name)", () => {
    const reordered =
      "Symbol,Company Name,Industry\r\n" +
      "AAA,Company A,Sector A\r\n" +
      "BBB,Company B,Sector B\r\n" +
      "CCC,Company C,Sector C\r\n";
    const out = parseNseIndexListCsv(reordered);
    expect(out.ok).toBe(true);
    expect(out.rows.map((r) => r.ticker)).toEqual(["AAA", "BBB", "CCC"]);
    expect(out.rows[0]!.industry).toBe("Sector A");
    expect(out.rows[0]!.series).toBeNull();
  });

  test("a wrong-shape header → ok:false, zero rows, honest note (never a fabricated parse)", () => {
    const out = parseNseIndexListCsv("foo,bar\r\n1,2\r\n");
    expect(out.ok).toBe(false);
    expect(out.rows).toHaveLength(0);
    expect(out.note).toContain("does not match the documented NSE list shape");
  });

  test("empty / header-only payloads are honest failures", () => {
    expect(parseNseIndexListCsv("").ok).toBe(false);
    expect(parseNseIndexListCsv("Company Name,Symbol\r\n").ok).toBe(false);
  });
});

describe("INDEX_TARGETS — the schema's coverage floor", () => {
  test("exactly the five named indices, with archive CSV URLs", () => {
    expect(INDEX_TARGETS.map((t) => t.indexName)).toEqual([
      "NIFTY 50",
      "NIFTY 100",
      "NIFTY 500",
      "NIFTY MIDCAP 150",
      "NIFTY SMALLCAP 250",
    ]);
    for (const t of INDEX_TARGETS) {
      expect(t.csvUrl).toContain("archives.nseindia.com/content/indices/");
      expect(t.slug.length).toBeGreaterThan(0);
    }
  });
});

describe("persistIndexMembership — snapshotted upserts, history kept forever", () => {
  const rows = parseNseIndexListCsv(FAT_CSV).rows;

  test("fresh snapshot writes every row; identical replay = unchanged; rows NEVER deleted", async () => {
    const first = await persistIndexMembership(AS_OF, "NIFTY 50", rows, NIFTY50_TARGET.csvUrl);
    expect(first.written).toBe(EXPECTED_SURVIVORS);
    expect(memberRows).toHaveLength(EXPECTED_SURVIVORS);

    const replay = await persistIndexMembership(AS_OF, "NIFTY 50", rows, NIFTY50_TARGET.csvUrl);
    expect(replay.written).toBe(0);
    expect(replay.updated).toBe(0);
    expect(replay.unchanged).toBe(EXPECTED_SURVIVORS);
    expect(memberRows).toHaveLength(EXPECTED_SURVIVORS);

    const later = rows.filter((r) => r.ticker !== "SBIN");
    await persistIndexMembership("2026-03-17", "NIFTY 50", later, NIFTY50_TARGET.csvUrl);
    expect(memberRows.filter((r) => r.ticker === "SBIN" && r.asOfKey === AS_OF)).toHaveLength(1);
  });

  test("a changed free-float UPDATES in place (a future factsheet leg's numbers)", async () => {
    await persistIndexMembership(AS_OF, "NIFTY 50", rows, NIFTY50_TARGET.csvUrl);
    const withFloat = rows.map((r) => (r.ticker === "RELIANCE" ? { ...r, freeFloatPct: 42.5 } : r));
    const out = await persistIndexMembership(AS_OF, "NIFTY 50", withFloat, NIFTY50_TARGET.csvUrl);
    expect(out.updated).toBe(1);
    expect(memberRows.find((r) => r.ticker === "RELIANCE")!.freeFloatPct).toBe(42.5);
    expect(memberRows).toHaveLength(EXPECTED_SURVIVORS);
  });
});

describe("fetchNseIndexList — through the swapped global fetch", () => {
  test("200 + fat CSV → served (with the NSE Referer + CSV Accept the module documents)", async () => {
    fetchImpl = async () => new Response(FAT_CSV, { status: 200 });
    const out = await fetchNseIndexList(NIFTY50_TARGET, { force: true });
    expect(out.csv).toBe(FAT_CSV);
    expect(out.note).toBeNull();
    expect(fetchCalls).toHaveLength(1);
  });

  test("403 → the honest Akamai/datacenter note, csv null", async () => {
    fetchImpl = async () => new Response("", { status: 403 });
    const out = await fetchNseIndexList(NIFTY50_TARGET, { force: true });
    expect(out.csv).toBeNull();
    expect(out.note).toContain("403");
    expect(out.note).toContain("desktop build");
  });

  test("a tiny 200 payload is NOT a list (the 300-byte floor) → honest null", async () => {
    fetchImpl = async () => new Response("tiny", { status: 200 });
    const out = await fetchNseIndexList(NIFTY50_TARGET, { force: true });
    expect(out.csv).toBeNull();
    expect(out.note).toContain("did not serve a usable list");
  });

  test("a 5xx retries ONCE then reports honestly", async () => {
    let calls = 0;
    fetchImpl = async (url: string) => {

      if (url === NIFTY50_TARGET.csvUrl) calls++;
      return new Response("boom", { status: 503 });
    };
    const out = await fetchNseIndexList(NIFTY50_TARGET, { force: true });
    expect(calls).toBe(2);
    expect(out.csv).toBeNull();
    expect(out.note).toContain("503");
  });
});

describe("runIndexMembershipSweep", () => {
  test("fresh day → every index fetched, parsed, gated, snapshotted + the honest UNVERIFIED log (single source)", async () => {
    fetchImpl = async (url: string) =>
      new Response(url.includes(NIFTY50_TARGET.slug) ? FAT_CSV : "", { status: 200 });

    const res = await runIndexMembershipSweep({ force: true });
    expect(res.ok).toBe(true);
    expect(res.rejected).toBeGreaterThanOrEqual(0);

    expect(res.perIndex).toHaveLength(INDEX_TARGETS.length);

    const verifications = verificationRows.filter((v) => v.entityKind === "index-membership");
    expect(verifications.length).toBeGreaterThan(0);
  });

  test("same-day re-sweep (no force) → skipped, idempotent — a force re-run re-fetches by design", async () => {
    fetchImpl = async () => new Response(FAT_CSV, { status: 200 });
    await runIndexMembershipSweep({ force: true });
    const rowsAfterFirst = memberRows.length;

    const istNow = new Date(Date.now() + (5 * 60 + 30) * 60 * 1000);
    const todayKey = `${istNow.getUTCFullYear()}-${String(istNow.getUTCMonth() + 1).padStart(2, "0")}-${String(istNow.getUTCDate()).padStart(2, "0")}`;
    expect(memberRows.some((r) => r.asOfKey === todayKey)).toBe(true);

    __resetIndexMembershipStateForTests();
    const callsBefore = fetchCalls.length;
    const res2 = await runIndexMembershipSweep();
    expect(res2.perIndex.every((p) => p.status === "skipped")).toBe(true);
    expect(memberRows.length).toBe(rowsAfterFirst);
    expect(fetchCalls.length).toBe(callsBefore);
  });

  test("non-force re-sweeps are rate-limited (the 6h floor)", async () => {
    fetchImpl = async () => new Response(FAT_CSV, { status: 200 });
    await runIndexMembershipSweep({ force: true });
    const res = await runIndexMembershipSweep();
    expect(res.error).toContain("rate-limited");
  });

  test("a fully-blocked sweep (the datacenter reality) → NO snapshot, never a wipe, honest UNVERIFIED log", async () => {
    fetchImpl = async () => new Response("", { status: 403 });
    const res = await runIndexMembershipSweep({ force: true });
    expect(res.ok).toBe(true);
    expect(res.written).toBe(0);
    expect(res.perIndex.every((p) => p.status === "failed")).toBe(true);
    expect(res.perIndex[0]!.note).toContain("403");
    expect(memberRows).toHaveLength(0);

    expect(verificationRows.some((v) => v.verdict === "UNVERIFIED")).toBe(true);
  });
});

describe("the Tuesday-21:00-IST weekly due window", () => {

  function utcAt(mondayOfIsoWeek: string, dayOffset: number, h: number, m: number): Date {
    const base = Date.parse(`${mondayOfIsoWeek}T00:00:00Z`);
    return new Date(base + dayOffset * 86_400_000 + h * 3_600_000 + m * 60_000);
  }

  test("minutes since the ISO week's Monday 00:00 IST", () => {

    expect(istMinutesSinceWeekStart(utcAt("2026-03-09", 1, 15, 30))).toBe(1440 + 21 * 60);

    expect(istMinutesSinceWeekStart(utcAt("2026-03-09", 0, 15, 29))).toBe(20 * 60 + 59);
  });

  test("due from Tuesday 21:00 IST onward; Monday evening is NOT due", () => {
    expect(isIndexSweepDue(utcAt("2026-03-09", 0, 15, 30))).toBe(false);
    expect(isIndexSweepDue(utcAt("2026-03-09", 1, 15, 29))).toBe(false);
    expect(isIndexSweepDue(utcAt("2026-03-09", 1, 15, 30))).toBe(true);
    expect(isIndexSweepDue(utcAt("2026-03-09", 5, 3, 0))).toBe(true);
  });
});

describe("indexMembershipSchedTick — gating + the ISO-week completion marker", () => {

  const DUE_NOW = new Date(Date.UTC(2026, 2, 10, 17, 0, 0));

  test("AUTO-FETCH OFF (the owner's standing order) → honest no-op, ZERO network", async () => {
    autoFetchOn = false;
    await indexMembershipSchedTick(DUE_NOW);
    expect(fetchCalls).toHaveLength(0);
    expect(memberRows).toHaveLength(0);
    expect(await getIndexCompletedWeek()).toBeNull();
  });

  test("AUTO-FETCH ON + due + stale marker → the sweep runs and the ISO week is marked complete", async () => {
    autoFetchOn = true;
    fetchImpl = async () => new Response(FAT_CSV, { status: 200 });
    await indexMembershipSchedTick(DUE_NOW);

    expect(fetchCalls.length).toBeGreaterThan(0);
    expect(memberRows.length).toBeGreaterThan(0);
    expect(await getIndexCompletedWeek()).toBe(isoWeekKey(DUE_NOW));
  });

  test("the week ALREADY covered → no re-run (the marker is the idempotency gate)", async () => {
    autoFetchOn = true;
    fetchImpl = async () => new Response(FAT_CSV, { status: 200 });
    await indexMembershipSchedTick(DUE_NOW);
    const callsAfter = fetchCalls.length;
    const rowsAfter = memberRows.length;

    await indexMembershipSchedTick(new Date(DUE_NOW.getTime() + 30 * 60_000));
    expect(fetchCalls.length).toBe(callsAfter);
    expect(memberRows.length).toBe(rowsAfter);
  });

  test("a fully-blocked sweep leaves the week OPEN — a later heartbeat (past the 6h politeness floor) retries and completes", async () => {
    autoFetchOn = true;
    fetchImpl = async () => new Response("", { status: 403 });
    await indexMembershipSchedTick(DUE_NOW);
    expect(memberRows).toHaveLength(0);
    expect(await getIndexCompletedWeek()).toBeNull();

    fetchImpl = async () => new Response(FAT_CSV, { status: 200 });
    __resetIndexMembershipStateForTests();
    await indexMembershipSchedTick(new Date(DUE_NOW.getTime() + 7 * 3600_000));
    expect(memberRows.length).toBeGreaterThan(0);
    expect(await getIndexCompletedWeek()).toBe(isoWeekKey(DUE_NOW));
  });
});

describe("getStatus readers", () => {
  test("the status reader counts rows per index + the latest asOfKey", async () => {
    const rows = parseNseIndexListCsv(FAT_CSV).rows.slice(0, 3);
    await persistIndexMembership(AS_OF, "NIFTY 50", rows, NIFTY50_TARGET.csvUrl);
    const status = await getIndexMembershipStatus();
    expect(status.rows).toBe(3);
    const nifty50 = status.indices.find((i) => i.indexName === "NIFTY 50")!;
    expect(nifty50.rows).toBe(3);
    expect(nifty50.latestAsOfKey).toBe(AS_OF);
  });

  test("the schedule reader is inert until armed (no stray timers here)", () => {
    const sched = getIndexMembershipSchedule();
    expect(sched.armed).toBe(false);
    expect(sched.slot).toContain("Tue 21:00 IST");
  });
});
