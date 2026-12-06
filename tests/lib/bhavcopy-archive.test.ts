import { beforeEach, describe, expect, mock, test } from "bun:test";

type ArchiveRow = {
  id: string;
  symbol: string;
  series: string;
  dateKey: string;
  isin: string | null;
  prevClose: number | null;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number | null;
  lastPrice: number | null;
  avgPrice: number | null;
  totalTradedQty: bigint | null;
  totalTradedValue: number | null;
  totalTrades: bigint | null;
  deliverableQty: bigint | null;
  deliveryPct: number | null;
  source: string;
};

let archiveRows: ArchiveRow[] = [];
let companyTickers: string[] = [];
let archiveReadThrows = false;

let priceDateKeys: string[] = [];

let fetchResponse: { status: number; body: string } | null = null;

const fakeDb = {
  bhavcopyArchiveRow: {
    upsert: async (args: { where: { symbol_series_dateKey: { symbol: string; series: string; dateKey: string } }; create: Omit<ArchiveRow, "id"> }) => {
      const key = `${args.where.symbol_series_dateKey.symbol}|${args.where.symbol_series_dateKey.series}|${args.where.symbol_series_dateKey.dateKey}`;
      const existing = archiveRows.find((r) => `${r.symbol}|${r.series}|${r.dateKey}` === key);
      if (existing) {
        Object.assign(existing, { ...args.create, id: existing.id });
        return { ...existing };
      }
      const row = { id: `ar${archiveRows.length}`, ...args.create } as ArchiveRow;
      archiveRows.push(row);
      return { ...row };
    },
    count: async () => {
      if (archiveReadThrows) throw new Error("db blip");
      return archiveRows.length;
    },
    groupBy: async (args: { by: string[]; where?: { dateKey?: { gte?: string; in?: string[] } } }) => {
      if (archiveReadThrows) throw new Error("db blip");
      const by = args.by[0] as "dateKey" | "symbol";
      let keys = [...new Set(archiveRows.map((r) => r[by]))];
      const gte = args?.where?.dateKey?.gte;
      const inList = args?.where?.dateKey?.in;
      if (by === "dateKey") {
        if (typeof gte === "string") keys = keys.filter((k) => k >= gte);
        if (Array.isArray(inList)) keys = keys.filter((k) => inList.includes(k));
      }
      return keys.map((k) => ({ [by]: k }));
    },
    findMany: async (args?: { where?: { series?: { in: string[] } }; select?: unknown; orderBy?: unknown }) => {
      if (archiveReadThrows) throw new Error("db blip");
      const seriesIn = args?.where?.series?.in;
      const rows = archiveRows
        .filter((r) => (seriesIn ? seriesIn.includes(r.series) : true))
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      return rows.map((r) => ({ symbol: r.symbol, series: r.series, dateKey: r.dateKey }));
    },
  },
  company: {
    findMany: async (args?: { where?: { ticker?: { in: string[] } }; select?: unknown }) => {
      const inList = args?.where?.ticker?.in;
      return companyTickers.filter((t) => (inList ? inList.includes(t) : true)).map((ticker) => ({ ticker }));
    },
  },
  stockPricePoint: {
    groupBy: async (args: { by: string[]; where?: { dateKey?: { gte?: string } } }) => {
      if (archiveReadThrows) throw new Error("db blip");
      let keys = [...new Set(priceDateKeys)];
      const gte = args?.where?.dateKey?.gte;
      if (typeof gte === "string") keys = keys.filter((k) => k >= gte);
      return keys.map((k) => ({ dateKey: k }));
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

globalThis.fetch = (async () => {

  const r = fetchResponse;
  if (r === null) throw new Error("NETWORK POISONED — the archive module must not fetch in this test");
  return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.body } as Response;
}) as unknown as typeof fetch;

const SUT_PATH = require.resolve("../../src/lib/market-data/bhavcopy-archive");
const SUT_FRESH = SUT_PATH + "?iso=bhavcopy-archive-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/bhavcopy-archive");

beforeEach(() => {
  archiveRows = [];
  companyTickers = [];
  priceDateKeys = [];
  archiveReadThrows = false;
  fetchResponse = null;
});

describe("bhavcopy-archive — the honest-degrade fetch legs", () => {
  test("a 403 from NSE archives ⇒ {ok:false}, the day stays absent (never guessed)", async () => {
    fetchResponse = { status: 403, body: "" };
    const r = await SUT.fetchBhavcopyArchive("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("refused");
    expect(archiveRows.length).toBe(0);
  });

  test("a 404 (holiday / ahead of publication) ⇒ {ok:false} with the nothing-stored note", async () => {
    fetchResponse = { status: 404, body: "" };
    const r = await SUT.fetchBhavcopyArchive("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("holiday");
  });

  test("a malformed CSV header ⇒ the parse is REFUSED rather than mis-archived", async () => {
    fetchResponse = { status: 200, body: "foo,bar\n1,2\n" };
    const r = await SUT.fetchBhavcopyArchive("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("did not match");
  });

  test("a network throw ⇒ {ok:false} with the failure note, never a thrown error", async () => {
    fetchResponse = null;
    const r = await SUT.fetchBhavcopyArchive("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("failed");
  });
});

describe("bhavcopy-archive — the status + delisted ledger reads", () => {
  const mk = (symbol: string, series: string, dateKey: string): Omit<ArchiveRow, "id"> => ({
    symbol,
    series,
    dateKey,
    isin: null,
    prevClose: 100,
    open: 100,
    high: 105,
    low: 99,
    close: 102,
    lastPrice: 102,
    avgPrice: 101,
    totalTradedQty: BigInt(1000),
    totalTradedValue: 101000,
    totalTrades: BigInt(50),
    deliverableQty: BigInt(400),
    deliveryPct: 40,
    source: "nse-bhavcopy-archive",
  });

  test("the empty archive is honest zeros with the FETCH ALL planting note", async () => {
    const s = await SUT.getArchiveStatus();
    expect(s.dayCount).toBe(0);
    expect(s.rows).toBe(0);
    expect(s.note).toContain("FETCH ALL");
    const d = await SUT.getDelistedLedger();
    expect(d.vanished).toEqual([]);
    expect(d.note).toContain("plant days first");
  });

  test("the status read counts rows / distinct days / distinct symbols over the span", async () => {

    for (let i = 1; i <= 5; i++) {
      const d = `2026-10-${String(i).padStart(2, "0")}`;
      archiveRows.push({ id: `x${i}a`, ...mk("RELIANCE", "EQ", d) });
      archiveRows.push({ id: `x${i}b`, ...mk("ODDLOT", "BE", d) });
      if (i <= 3) archiveRows.push({ id: `x${i}c`, ...mk("BONDY", "N1", d) });
    }
    const s = await SUT.getArchiveStatus();
    expect(s.rows).toBe(13);
    expect(s.dayCount).toBe(5);
    expect(s.symbolCount).toBe(3);
    expect(s.firstDay).toBe("2026-10-01");
    expect(s.lastDay).toBe("2026-10-05");
  });

  test("the delisted ledger: an equity symbol absent from the recent 10-day window VANISHES; a tracked one stays; a debt series stays out of scope", async () => {

    for (let i = 1; i <= 15; i++) {
      const d = `2026-10-${String(i).padStart(2, "0")}`;
      archiveRows.push({ id: `x${i}a`, ...mk("RELIANCE", "EQ", d) });
      if (i === 1) archiveRows.push({ id: `x1b`, ...mk("DEADCO", "BE", d) });
      if (i <= 12) archiveRows.push({ id: `x${i}c`, ...mk("BONDY", "N1", d) });
    }
    companyTickers = ["RELIANCE"];
    const read = await SUT.getDelistedLedger();
    const bySym = new Map(read.ledger.entries.map((e) => [e.symbol, e.verdict]));
    expect(bySym.get("RELIANCE")).toBe("STILL_TRACKED");
    expect(bySym.get("DEADCO")).toBe("VANISHED_FROM_EXCHANGE");
    expect(bySym.has("BONDY")).toBe(false);
    expect(read.vanished.map((v) => v.symbol)).toEqual(["DEADCO"]);
  });

  test("a db throw ⇒ honest zeros / the abstaining ledger (never fabricated)", async () => {
    archiveRows.push({ id: "x1", ...mk("RELIANCE", "EQ", "2026-10-01") });
    archiveReadThrows = true;
    const s = await SUT.getArchiveStatus();
    expect(s.rows).toBe(0);
    expect(s.note).toContain("failed");
    const d = await SUT.getDelistedLedger();
    expect(d.vanished).toEqual([]);
    expect(d.note).toContain("abstains");
  });
});

describe("bhavcopy-archive — the Wave 2.5 H/L coverage priority lane", () => {
  test("the planner: holes are the MISSING weekdays, NEWEST-FIRST (Nov 2026 vector — Nov 7 is a Saturday)", () => {
    const priceDays = [
      "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06",
      "2026-11-07", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12",
      "2026-11-13", "2026-11-16", "2026-12-25", "not-a-date",
    ];
    const plan = SUT.planBhavcopyCoverageBackfill(priceDays, ["2026-11-02", "2026-11-03", "2026-11-04"], "2026-11-16", 5);
    expect(plan).toEqual(["2026-11-16", "2026-11-13", "2026-11-12", "2026-11-11", "2026-11-10"]);
  });

  test("the planner: already-archived, weekend, future and malformed keys NEVER enter an unbounded plan", () => {
    const priceDays = ["2026-11-02", "2026-11-03", "2026-11-05", "2026-11-07", "2026-11-16", "2026-12-25", "garbage"];
    const plan = SUT.planBhavcopyCoverageBackfill(priceDays, ["2026-11-02"], "2026-11-16", 100);

    expect(plan).toEqual(["2026-11-16", "2026-11-05", "2026-11-03"]);
  });

  test("the planner: maxDays 0 ⇒ an empty plan (the bound is respected, holes stay known)", () => {
    const plan = SUT.planBhavcopyCoverageBackfill(["2026-11-05"], [], "2026-11-16", 0);
    expect(plan).toEqual([]);
  });

  test("the executor: no stored-price days yet ⇒ nothing to cover, the honest status note", async () => {
    const r = await SUT.backfillBhavcopyCoverage({ windowDays: 30, maxDays: 5 });
    expect(r.attempted).toBe(0);
    expect(r.okDays).toBe(0);
    expect(r.note).toContain("no stored-price days");
  });

  test("the executor: the newest missing weekdays are fetched and archived (the priority close)", async () => {

    const today = new Date();
    const weekdays: string[] = [];
    for (let i = 0; i < 14 && weekdays.length < 10; i++) {
      const d = new Date(today.getTime() - i * 86_400_000);
      if (d.getUTCDay() === 0 || d.getUTCDay() === 6) continue;
      weekdays.push(d.toISOString().slice(0, 10));
    }
    priceDateKeys = [...weekdays];
    for (const day of weekdays.slice(2)) {
      archiveRows.push({ id: `c${day}`, symbol: "RELIANCE", series: "EQ", dateKey: day, isin: null, prevClose: 100, open: 100, high: 105, low: 99, close: 102, lastPrice: 102, avgPrice: 101, totalTradedQty: BigInt(1000), totalTradedValue: 101000, totalTrades: BigInt(50), deliverableQty: BigInt(400), deliveryPct: 40, source: "nse-bhavcopy-archive" });
    }
    fetchResponse = {
      status: 200,
      body: "SYMBOL,SER,ISIN,PREVCLOSE,OPENPRIC,HGHPRIC,LWPRIC,CLSPRIC,LASTPRIC,AVGPRIC,TOTTRDQTY,TOTTRDVAL,TOTALTRADES,DELIVQTY,DELIVPER\nRELIANCE,EQ,INE002A01018,100,101,105,99,102,102,101,1000,101000,50,400,40\n",
    };
    const r = await SUT.backfillBhavcopyCoverage({ windowDays: 30, maxDays: 5 });
    expect(r.attempted).toBe(2);
    expect(r.okDays).toBe(2);
    expect(r.scripRows).toBe(2);
    expect(r.remainingHoles).toBe(0);
    expect(r.note).toContain("closed 2 hole day(s)");

    const covered = new Set(archiveRows.map((a) => a.dateKey));
    for (const day of weekdays) expect(covered.has(day)).toBe(true);

    const r2 = await SUT.backfillBhavcopyCoverage({ windowDays: 30, maxDays: 5 });
    expect(r2.attempted).toBe(0);
    expect(r2.note).toContain("every one of the 10 stored-price trading day(s)");
  });

  test("the executor: the exchange refuses (403) ⇒ the holes stay absent, the note names the refusal", async () => {

    const today = new Date();
    const hole = new Date(today.getTime() - 2 * 86_400_000);
    while (hole.getUTCDay() === 0 || hole.getUTCDay() === 6) {
      hole.setTime(hole.getTime() - 86_400_000);
    }
    priceDateKeys = [hole.toISOString().slice(0, 10)];
    fetchResponse = { status: 403, body: "" };
    const r = await SUT.backfillBhavcopyCoverage({ windowDays: 30, maxDays: 5 });
    expect(r.attempted).toBe(1);
    expect(r.okDays).toBe(0);
    expect(r.remainingHoles).toBe(1);
    expect(r.note).toContain("none archived");
    expect(archiveRows.length).toBe(0);
  });

  test("the executor: a db throw ⇒ the honest degrade note, nothing fetched", async () => {
    priceDateKeys = ["2026-11-05"];
    archiveReadThrows = true;
    const r = await SUT.backfillBhavcopyCoverage({ windowDays: 30, maxDays: 5 });
    expect(r.attempted).toBe(0);
    expect(r.note).toContain("unreadable");
    expect(r.note).toContain("honest degrade");
  });
});
