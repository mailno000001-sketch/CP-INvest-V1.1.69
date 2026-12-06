import { beforeEach, describe, expect, mock, test } from "bun:test";

type OiRow = {
  id: string;
  dateKey: string;
  clientType: string;
  indexFutLong: number | null;
  indexFutShort: number | null;
  indexOptLong: number | null;
  indexOptShort: number | null;
  stockFutLong: number | null;
  stockFutShort: number | null;
  stockOptLong: number | null;
  stockOptShort: number | null;
  source: string;
};

let oiRows: OiRow[] = [];

const fakeDb = {
  participantOiRow: {
    upsert: async (args: {
      where: { dateKey_clientType: { dateKey: string; clientType: string } };
      create: Omit<OiRow, "id">;
      update: Partial<Omit<OiRow, "id" | "dateKey" | "clientType">>;
    }) => {
      const w = args.where.dateKey_clientType;
      const existing = oiRows.find((r) => r.dateKey === w.dateKey && r.clientType === w.clientType);
      if (existing) {
        Object.assign(existing, { ...args.create, id: existing.id });
        return { ...existing };
      }
      const row: OiRow = { id: `poi${oiRows.length}`, ...args.create };
      oiRows.push(row);
      return { ...row };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

type StubMode = { kind: "reject" } | { kind: "403" } | { kind: "404" } | { kind: "serve"; body: string };
let stubMode: StubMode = { kind: "403" };
let fetchCalls: string[] = [];

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  fetchCalls.push(url);
  if (stubMode.kind === "reject") throw new Error("NETWORK POISONED — this suite must never reach the live network");
  if (stubMode.kind === "403") return new Response("refused", { status: 403 });
  if (stubMode.kind === "404") return new Response("not found", { status: 404 });
  return new Response(stubMode.body, { status: 200, headers: { "content-type": "text/csv" } });
}) as unknown as typeof fetch;

const SUT_PATH = require.resolve("../../src/lib/market-data/participant-oi");
const SUT_FRESH = SUT_PATH + "?iso=participant-oi-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/participant-oi");

beforeEach(() => {
  oiRows = [];
  stubMode = { kind: "403" };
  fetchCalls = [];
});

const PARTICIPANT_OI_FIXTURE = [
  "Date,Client Type,Index Futures Long Contracts,Index Futures Short Contracts,Index Futures Long Value,Index Futures Short Value,Index Options Long Contracts,Index Options Short Contracts,Index Options Long Value,Index Options Short Value,Stock Futures Long Contracts,Stock Futures Short Contracts,Stock Futures Long Value,Stock Futures Short Value,Stock Options Long Contracts,Stock Options Short Contracts,Stock Options Long Value,Stock Options Short Value",
  "30-Oct-2026,FII/FPI,284456,235891,603277.4,501743.2,90123,88765,102345.6,99876.5,150234,145678,89012.3,86123.4,210345,208765,45012.3,44123.2",
  "30-Oct-2026,DII,51234,49876,98765.4,96123.2,8765,8432,45678.9,44321.0,23456,22987,34567.8,33890.1,12345,12123,8901.2,8765.4",
  "30-Oct-2026,Pro,34210,31890,65432.1,60987.6,15234,14890,23456.7,22901.2,8765,8543,12987.6,12654.3,9876,9698,7654.3,7543.2",
  "30-Oct-2026,Client,487654,512098,912345.6,958765.4,234567,239876,345678.9,354321.0,298765,301234,567890.1,573456.2,312456,315678,67890.1,68543.2",
  "30-Oct-2026,TPL,1234,1198,2345.6,2287.6,987,965,1543.2,1509.8,876,854,1298.7,1265.4,765,754,987.6,967.5",
  "30-Oct-2026,NewParticipantClass,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16",
  "30-Oct-2026,FII/FPI,999999,999998,1,2,3,4,5,6,7,8,9,10,11,12,13,14",
].join("\n");

const ALT_VINTAGE_FIXTURE = [
  "Date,Client Type,Index Futures Contract Long,Index Futures Contract Short,Index Futures Premium Long,Index Futures Premium Short,Index Options Contract Long,Index Options Contract Short,Index Options Premium Long,Index Options Premium Short,Stock Futures Contract Long,Stock Futures Contract Short,Stock Futures Premium Long,Stock Futures Premium Short,Stock Options Contract Long,Stock Options Contract Short,Stock Options Premium Long,Stock Options Premium Short",
  "02-Nov-2026,FII/FPI,280000,230000,590000.1,490000.2,88000,86000,99000.3,97000.4,140000,141000,83000.5,82000.6,200000,199000,43000.7,42000.8",
  "02-Nov-2026,Client,480000,500000,900000.1,940000.2,230000,235000,340000.3,345000.4,290000,295000,560000.5,570000.6,310000,312000,67000.7,68000.8",
].join("\n");

const UNDATED_FIXTURE = [
  "Date,Client Type,Index Futures Long Contracts,Index Futures Short Contracts,Index Options Long Contracts,Index Options Short Contracts,Stock Futures Long Contracts,Stock Futures Short Contracts,Stock Options Long Contracts,Stock Options Short Contracts",
  "30/10/2026,FII/FPI,100,90,80,70,60,50,40,30",
  "30/10/2026,DII,10,9,8,7,6,5,4,3",
].join("\n");

describe("participant-oi — the URL builder (the documented NSE convention)", () => {
  test("exact dates: 2026-10-30 → participant_oi_30102026.csv (DDMMYYYY day-stamped)", () => {
    expect(SUT.participantOiUrlFor("2026-10-30")).toBe("https://archives.nseindia.com/content/fo/participant_oi_30102026.csv");
    expect(SUT.participantOiUrlFor("2027-01-02")).toBe("https://archives.nseindia.com/content/fo/participant_oi_02012027.csv");
    expect(SUT.participantOiUrlFor("2026-11-09")).toBe("https://archives.nseindia.com/content/fo/participant_oi_09112026.csv");
  });
});

describe("parseParticipantOiCsv — the documented modern shape (PURE)", () => {
  test("exactly the five classes land: contracts hand-derived, verbatim classes case-folded (Pro→PRO, Client→CLIENT), the unknown class skipped+counted, the duplicate's first row wins", () => {
    const r = SUT.parseParticipantOiCsv(PARTICIPANT_OI_FIXTURE);
    expect(r.rows.length).toBe(5);
    expect(r.rowsSeen).toBe(7);
    expect(r.skippedUnknownClient).toBe(1);
    expect(r.fileDateKey).toBe("2026-10-30");
    const byType = new Map(r.rows.map((x) => [x.clientType, x]));
    const fii = byType.get("FII/FPI")!;
    expect(fii.indexFutLong).toBe(284456);
    expect(fii.indexFutShort).toBe(235891);
    expect(fii.indexOptLong).toBe(90123);
    expect(fii.indexOptShort).toBe(88765);
    expect(fii.stockFutLong).toBe(150234);
    expect(fii.stockFutShort).toBe(145678);
    expect(fii.stockOptLong).toBe(210345);
    expect(fii.stockOptShort).toBe(208765);
    expect(byType.has("PRO")).toBe(true);
    expect(byType.has("CLIENT")).toBe(true);
    expect(byType.has("TPL")).toBe(true);
    expect(byType.has("DII")).toBe(true);
    expect(byType.has("NEWPARTICIPANTCLASS")).toBe(false);
  });

  test("the ₹ VALUE columns are COUNTED (8) but never stored — the units-unverified decision rides the result", () => {
    const r = SUT.parseParticipantOiCsv(PARTICIPANT_OI_FIXTURE);
    expect(r.valueColumnsFound).toBe(8);

    expect(Object.keys(r.rows[0]!).sort()).toEqual(["clientType", "indexFutLong", "indexFutShort", "indexOptLong", "indexOptShort", "stockFutLong", "stockFutShort", "stockOptLong", "stockOptShort"]);
  });

  test("the alternate vintage (… Contract Long / … Premium …) parses to the same contract map", () => {
    const r = SUT.parseParticipantOiCsv(ALT_VINTAGE_FIXTURE);
    expect(r.rows.length).toBe(2);
    expect(r.valueColumnsFound).toBe(8);
    expect(r.skippedUnknownClient).toBe(0);
    expect(r.fileDateKey).toBe("2026-11-02");
    const fii = r.rows.find((x) => x.clientType === "FII/FPI")!;
    expect(fii.indexFutLong).toBe(280000);
    expect(fii.indexFutShort).toBe(230000);
    expect(fii.indexOptLong).toBe(88000);
    expect(fii.indexOptShort).toBe(86000);
    expect(fii.stockFutLong).toBe(140000);
    expect(fii.stockFutShort).toBe(141000);
    expect(fii.stockOptLong).toBe(200000);
    expect(fii.stockOptShort).toBe(199000);
  });

  test("blank/'-' contract cells are null-honest (never 0, never a guess)", () => {
    const csv = [
      "Date,Client Type,Index Futures Long Contracts,Index Futures Short Contracts,Index Options Long Contracts,Index Options Short Contracts,Stock Futures Long Contracts,Stock Futures Short Contracts,Stock Options Long Contracts,Stock Options Short Contracts",
      "30-Oct-2026,DII,100,-,,,50,,70,80",
    ].join("\n");
    const r = SUT.parseParticipantOiCsv(csv);
    expect(r.rows.length).toBe(1);
    const dii = r.rows[0]!;
    expect(dii.indexFutLong).toBe(100);
    expect(dii.indexFutShort).toBeNull();
    expect(dii.indexOptLong).toBeNull();
    expect(dii.indexOptShort).toBeNull();
    expect(dii.stockFutLong).toBe(50);
    expect(dii.stockFutShort).toBeNull();
    expect(dii.stockOptLong).toBe(70);
    expect(dii.stockOptShort).toBe(80);
  });

  test("a short row skips whole (positional integrity — never a shifted read)", () => {
    const csv = [
      "Date,Client Type,Index Futures Long Contracts,Index Futures Short Contracts,Index Options Long Contracts,Index Options Short Contracts,Stock Futures Long Contracts,Stock Futures Short Contracts,Stock Options Long Contracts,Stock Options Short Contracts",
      "30-Oct-2026,Pro,100,90",
      "30-Oct-2026,Client,1,2,3,4,5,6,7,8",
    ].join("\n");
    const r = SUT.parseParticipantOiCsv(csv);
    expect(r.rows.length).toBe(1);
    expect(r.rows[0]!.clientType).toBe("CLIENT");
  });

  test("empty/garbage bodies and unrecognised headers ⇒ parse refused (never mis-stored)", () => {
    expect(SUT.parseParticipantOiCsv("").rows).toEqual([]);
    expect(SUT.parseParticipantOiCsv("Date,Client Type\n30-Oct-2026,FII/FPI\n").rows).toEqual([]);
    expect(SUT.parseParticipantOiCsv("Foo,Bar,Baz\n1,2,3\n").note).toContain("did not match");

    expect(SUT.parseParticipantOiCsv("Date,Index Futures Long Contracts\n30-Oct-2026,100\n").note).toContain("did not match");
  });
});

describe("fetchParticipantOi — the honest-degrade fetch half (fetch STUBBED, never live)", () => {
  test("the 403 wall (this datacenter's lived reality, live-probe 2026-11-03) ⇒ {ok:false}, the Akamai note, zero writes", async () => {
    stubMode = { kind: "403" };
    const r = await SUT.fetchParticipantOi("2026-10-30");
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.note).toContain("HTTP 403");
    expect(r.note).toContain("the desktop build fetches this leg");
    expect(r.note).toContain("the day stays honestly absent");
    expect(oiRows.length).toBe(0);
    expect(fetchCalls).toEqual([SUT.participantOiUrlFor("2026-10-30")]);
  });

  test("a 404 (weekend/holiday/ahead of publication) ⇒ the nothing-stored note", async () => {
    stubMode = { kind: "404" };
    const r = await SUT.fetchParticipantOi("2026-10-31");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("no participant-OI file");
    expect(r.note).toContain("nothing stored, nothing guessed");
  });

  test("a REJECTING fetch ⇒ {ok:false} with the failure note, never a thrown error", async () => {
    stubMode = { kind: "reject" };
    const r = await SUT.fetchParticipantOi("2026-10-30");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("fetch failed");
  });

  test("a served file ⇒ five class rows upserted under the FILE's own date, the honest skips/value notes riding along, idempotent", async () => {
    stubMode = { kind: "serve", body: PARTICIPANT_OI_FIXTURE };

    const r = await SUT.fetchParticipantOi("2026-10-29");
    expect(r.ok).toBe(true);
    expect(r.storedDateKey).toBe("2026-10-30");
    expect(r.rowsWritten).toBe(5);
    expect(r.rowsSeen).toBe(7);
    expect(r.skippedUnknownClient).toBe(1);
    expect(r.valueColumnsFound).toBe(8);
    expect(r.note).toContain("the file's own date");
    expect(r.note).toContain("1 unknown-class row(s) skipped");
    expect(r.note).toContain("NOT stored (units unverified");
    expect(oiRows.length).toBe(5);
    expect(oiRows.every((x) => x.dateKey === "2026-10-30")).toBe(true);
    expect(oiRows.find((x) => x.clientType === "FII/FPI")!.source).toBe("nse-participant-oi");
    expect(oiRows.find((x) => x.clientType === "PRO")!.indexFutLong).toBe(34210);

    const again = await SUT.fetchParticipantOi("2026-10-29");
    expect(again.ok).toBe(true);
    expect(oiRows.length).toBe(5);
  });

  test("a served file with NO parsable date ⇒ the REQUESTED date stamped, LABELLED in the note", async () => {
    stubMode = { kind: "serve", body: UNDATED_FIXTURE };
    const r = await SUT.fetchParticipantOi("2026-10-30");
    expect(r.ok).toBe(true);
    expect(r.storedDateKey).toBe("2026-10-30");
    expect(r.note).toContain("stamped and labelled");
    expect(oiRows.length).toBe(2);
    expect(oiRows.every((x) => x.dateKey === "2026-10-30")).toBe(true);
  });
});
