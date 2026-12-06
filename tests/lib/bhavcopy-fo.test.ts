import { beforeEach, describe, expect, mock, test } from "bun:test";

import { zipSync, strToU8 } from "fflate";

type FoRow = {
  id: string;
  symbol: string;
  instrument: string;
  expiryDateKey: string;
  strikePrice: number | null;
  optionType: string | null;
  openPrice: number | null;
  highPrice: number | null;
  lowPrice: number | null;
  closePrice: number | null;
  settlePrice: number | null;
  openInterest: bigint | null;
  changeInOi: bigint | null;
  contractValue: number | null;
  lotSize: number | null;
  openInterestValue: number | null;
  dateKey: string;
  source: string;
};

let foRows: FoRow[] = [];

let spotRows: Array<{ symbol: string; series: string; dateKey: string; close: number | null }> = [];
let foReadThrows = false;

let fetchResponse: { status: number; buf?: Uint8Array } | null = null;

const foKeyOf = (r: { symbol: string; instrument: string; expiryDateKey: string; strikePrice: number | null; optionType: string | null; dateKey: string }) =>
  `${r.symbol}|${r.instrument}|${r.expiryDateKey}|${r.strikePrice}|${r.optionType}|${r.dateKey}`;

const fakeDb = {
  foBhavcopyRow: {
    upsert: async (args: { where: { symbol_instrument_expiryDateKey_strikePrice_optionType_dateKey: Record<string, unknown> }; create: Omit<FoRow, "id"> }) => {
      const w = args.where.symbol_instrument_expiryDateKey_strikePrice_optionType_dateKey as unknown as Parameters<typeof foKeyOf>[0];
      const existing = foRows.find((r) => foKeyOf(r) === foKeyOf(w));
      if (existing) {
        Object.assign(existing, { ...args.create, id: existing.id });
        return { ...existing };
      }
      const row = { id: `fo${foRows.length}`, ...args.create } as FoRow;
      foRows.push(row);
      return { ...row };
    },
    findMany: async (args?: {
      orderBy?: { dateKey?: "asc" | "desc" };
      take?: number;
      where?: { dateKey?: string; instrument?: { in: string[] } };
      select?: unknown;
    }) => {
      if (foReadThrows) throw new Error("db blip");
      let rows = [...foRows];
      if (args?.where?.dateKey) rows = rows.filter((r) => r.dateKey === args.where!.dateKey);
      if (args?.where?.instrument?.in) rows = rows.filter((r) => args.where!.instrument!.in!.includes(r.instrument));
      if (args?.orderBy?.dateKey === "desc") rows.sort((a, b) => (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : 0));
      if (args?.take != null) rows = rows.slice(0, args.take);
      return rows;
    },
  },
  bhavcopyArchiveRow: {
    findMany: async (args?: { where?: { dateKey?: string; series?: string } }) => {
      if (foReadThrows) throw new Error("db blip");
      let rows = [...spotRows];
      if (args?.where?.dateKey) rows = rows.filter((r) => r.dateKey === args.where!.dateKey);
      if (args?.where?.series) rows = rows.filter((r) => r.series === args.where!.series);
      return rows;
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

globalThis.fetch = (async () => {
  const r = fetchResponse;
  if (r === null) throw new Error("NETWORK POISONED — the F&O bhavcopy module must not fetch in this test");
  return {
    ok: r.status >= 200 && r.status < 300,
    status: r.status,
    arrayBuffer: async () => (r.buf ? r.buf.slice().buffer : new ArrayBuffer(0)),
  } as Response;
}) as unknown as typeof fetch;

const SUT_PATH = require.resolve("../../src/lib/market-data/bhavcopy-fo");
const SUT_FRESH = SUT_PATH + "?iso=bhavcopy-fo-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/bhavcopy-fo");

beforeEach(() => {
  foRows = [];
  spotRows = [];
  foReadThrows = false;
  fetchResponse = null;
});

describe("bhavcopy-fo — the URL builder (the documented NSE convention)", () => {
  test("exact dates: 2026-10-20 → DERIVATIVES/2026/OCT/fo20OCT2026bhav.csv.zip (month UPPERCASE 3-letter)", () => {
    expect(SUT.foCsvUrlFor("2026-10-20")).toBe("https://archives.nseindia.com/content/historical/DERIVATIVES/2026/OCT/fo20OCT2026bhav.csv.zip");

    expect(SUT.foCsvUrlFor("2026-01-05")).toBe("https://archives.nseindia.com/content/historical/DERIVATIVES/2026/JAN/fo05JAN2026bhav.csv.zip");
    expect(SUT.foCsvUrlFor("2027-12-31")).toBe("https://archives.nseindia.com/content/historical/DERIVATIVES/2027/DEC/fo31DEC2027bhav.csv.zip");
  });
});

describe("bhavcopy-fo — mapFoRow (the pure parse contract)", () => {

  const idx: Record<string, number> = {
    INSTRUMENT: 0, SYMBOL: 1, EXPIRY_DT: 2, STRIKE_PR: 3, OPTION_TYPE: 4,
    OPEN_PRICE: 5, HIGH_PRICE: 6, LOW_PRICE: 7, CLOSE_PRICE: 8, SETTLE_PRICE: 9,
    OPEN_INT: 10, CHNG_IN_OI: 11, CONTRACTS: 12, LOT_SIZE: -1, OPEN_INT_VALUE: -1,
  };

  test("a futures row maps to the SENTINEL key pair (SQLite nulls never collide in the unique index)", () => {
    const row = SUT.mapFoRow(["FUTSTK", "RELIANCE", "30-Oct-2026", "-1", "XX", "100", "101", "99", "100.5", "100.6", "1000", "50", "12"], idx);
    expect(row).not.toBeNull();
    expect(row!.symbol).toBe("RELIANCE");
    expect(row!.instrument).toBe("FUTSTK");
    expect(row!.expiryDateKey).toBe("2026-10-30");
    expect(row!.strikePrice).toBe(0);
    expect(row!.optionType).toBe("");
    expect(row!.settlePrice).toBe(100.6);
    expect(row!.openInterest).toBe(BigInt(1000));
  });

  test("an option row keeps its strike + CE/PE; an ISO expiry passes through", () => {
    const row = SUT.mapFoRow(["OPTSTK", "RELIANCE", "2026-10-30", "30000", "CE", "10", "11", "9", "10.2", "10.2", "5000", "100", "40"], idx);
    expect(row!.strikePrice).toBe(30000);
    expect(row!.optionType).toBe("CE");
    expect(row!.expiryDateKey).toBe("2026-10-30");
  });

  test("the honest refusals: bad symbol · unkept instrument · unparseable expiry · option without CE/PE or strike", () => {
    expect(SUT.mapFoRow(["FUTSTK", "bad sym!", "30-Oct-2026", "-1", "XX", "1", "1", "1", "1", "1", "1", "1", "1"], idx)).toBeNull();
    expect(SUT.mapFoRow(["OPTFUT", "XYZ", "30-Oct-2026", "-1", "XX", "1", "1", "1", "1", "1", "1", "1", "1"], idx)).toBeNull();
    expect(SUT.mapFoRow(["FUTSTK", "XYZ", "31-Zzz-2026", "-1", "XX", "1", "1", "1", "1", "1", "1", "1", "1"], idx)).toBeNull();
    expect(SUT.mapFoRow(["OPTSTK", "XYZ", "30-Oct-2026", "30000", "XX", "1", "1", "1", "1", "1", "1", "1", "1"], idx)).toBeNull();
    expect(SUT.mapFoRow(["OPTSTK", "XYZ", "30-Oct-2026", "-1", "CE", "1", "1", "1", "1", "1", "1", "1", "1"], idx)).toBeNull();
  });
});

describe("bhavcopy-fo — the honest-degrade fetch legs", () => {
  test("a 403 from NSE archives ⇒ {ok:false}, the day stays absent (never guessed)", async () => {
    fetchResponse = { status: 403 };
    const r = await SUT.fetchBhavcopyFo("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("refused");
    expect(foRows.length).toBe(0);
  });

  test("a 404 (holiday / ahead of publication) ⇒ {ok:false} with the nothing-stored note", async () => {
    fetchResponse = { status: 404 };
    const r = await SUT.fetchBhavcopyFo("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("holiday");
  });

  test("a 200 with garbage bytes (not a ZIP) ⇒ the unzip is REFUSED rather than mis-stored", async () => {
    fetchResponse = { status: 200, buf: new Uint8Array([1, 2, 3, 4, 5]) };
    const r = await SUT.fetchBhavcopyFo("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("not a readable ZIP");
  });

  test("a malformed CSV header inside a valid ZIP ⇒ parse refused", async () => {

    const zipped = zipSync({ "fo20OCT2026bhav.csv": strToU8("foo,bar\n1,2\n") });
    fetchResponse = { status: 200, buf: zipped };
    const r = await SUT.fetchBhavcopyFo("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("did not match");
  });

  test("a network throw ⇒ {ok:false} with the failure note, never a thrown error", async () => {
    fetchResponse = null;
    const r = await SUT.fetchBhavcopyFo("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("failed");
  });

  test("a good synthetic ZIP: the futures row stored, the per-strike option row counted but NOT stored (D-A), re-fetch idempotent", async () => {

    const csv = [
      "INSTRUMENT,SYMBOL,EXPIRY_DT,STRIKE_PR,OPTION_TYPE,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,CLOSE_PRICE,SETTLE_PRICE,OPEN_INT,CHNG_IN_OI,CONTRACTS",
      "FUTSTK,RELIANCE,30-Oct-2026,-1,XX,100,101,99,100.5,100.6,1000,50,12",
      "OPTSTK,RELIANCE,30-Oct-2026,30000,CE,10,11,9,10.2,10.2,5000,100,40",
      "OPTFUT,OTHERX,30-Oct-2026,-1,XX,1,1,1,1,1,1,1,1",
      "FUTSTK,BADCO,31-Zzz-2026,-1,XX,1,1,1,1,1,1,1,1",
    ].join("\n");
    const zipped = zipSync({ "fo20OCT2026bhav.csv": strToU8(csv) });
    fetchResponse = { status: 200, buf: zipped };
    const r = await SUT.fetchBhavcopyFo("2026-10-20");
    expect(r.ok).toBe(true);
    expect(r.rowsWritten).toBe(1);
    expect(r.rowsSkippedOptions).toBe(1);
    expect(r.note).toContain("D-A");
    const fut = foRows.find((x) => x.instrument === "FUTSTK")!;
    expect(fut.symbol).toBe("RELIANCE");
    expect(fut.strikePrice).toBe(0);
    expect(fut.optionType).toBe("");
    expect(fut.settlePrice).toBeCloseTo(100.6, 9);
    expect(foRows.find((x) => x.instrument === "OPTSTK")).toBeUndefined();

    const again = await SUT.fetchBhavcopyFo("2026-10-20");
    expect(again.ok).toBe(true);
    expect(foRows.length).toBe(1);
  });

  test("an all-options file (no futures at all) ⇒ {ok:false} with the D-A note — nothing stored", async () => {

    const csv = [
      "INSTRUMENT,SYMBOL,EXPIRY_DT,STRIKE_PR,OPTION_TYPE,OPEN_PRICE,HIGH_PRICE,LOW_PRICE,CLOSE_PRICE,SETTLE_PRICE,OPEN_INT,CHNG_IN_OI,CONTRACTS",
      "OPTSTK,RELIANCE,30-Oct-2026,30000,CE,10,11,9,10.2,10.2,5000,100,40",
    ].join("\n");
    const zipped = zipSync({ "fo20OCT2026bhav.csv": strToU8(csv) });
    fetchResponse = { status: 200, buf: zipped };
    const r = await SUT.fetchBhavcopyFo("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.rowsSkippedOptions).toBe(1);
    expect(r.note).toContain("D-A");
    expect(foRows.length).toBe(0);
  });
});

describe("bhavcopy-fo — the basis + rollover reads", () => {
  const mkFo = (over: Partial<FoRow>): FoRow => ({
    id: `x${foRows.length}`,
    symbol: "RELIANCE", instrument: "FUTSTK", expiryDateKey: "2026-10-29",
    strikePrice: 0, optionType: "", openPrice: null, highPrice: null, lowPrice: null,
    closePrice: null, settlePrice: null, openInterest: null, changeInOi: null,
    contractValue: null, lotSize: null, openInterestValue: null,
    dateKey: "2026-10-20", source: "nse-fo-bhavcopy",
    ...over,
  });

  test("the empty table is honest nulls with the FETCH ALL note (never a guessed read)", async () => {
    const basis = await SUT.getFoBasisRead();
    expect(basis.asOfKey).toBeNull();
    expect(basis.rows).toEqual([]);
    expect(basis.note).toContain("no F&O bhavcopy days stored yet");
    const roll = await SUT.getFoRolloverRead();
    expect(roll.asOfKey).toBeNull();
    expect(roll.rows).toEqual([]);
    expect(roll.note).toContain("no F&O bhavcopy days stored yet");
  });

  test("the basis read, hand-derived: near-expiry settle 25250 vs the same-day EQ close 25000 ⇒ +1.0%", async () => {
    foRows.push(mkFo({ symbol: "RELIANCE", expiryDateKey: "2026-10-29", settlePrice: 25250, openInterest: BigInt(1000) }));
    foRows.push(mkFo({ symbol: "RELIANCE", expiryDateKey: "2026-11-26", settlePrice: 25300, openInterest: BigInt(500) }));
    foRows.push(mkFo({ symbol: "NIFTY", instrument: "FUTIDX", expiryDateKey: "2026-10-29", settlePrice: 25100, openInterest: BigInt(9000) }));
    spotRows.push({ symbol: "RELIANCE", series: "EQ", dateKey: "2026-10-20", close: 25000 });
    const r = await SUT.getFoBasisRead();
    expect(r.asOfKey).toBe("2026-10-20");
    expect(r.rows.length).toBe(2);
    const rel = r.rows.find((x) => x.symbol === "RELIANCE")!;
    expect(rel.futPrice).toBe(25250);
    expect(rel.spotClose).toBe(25000);
    expect(rel.basisPct).toBeCloseTo(1.0, 9);
    expect(rel.expiryDateKey).toBe("2026-10-29");
    const nifty = r.rows.find((x) => x.symbol === "NIFTY")!;
    expect(nifty.basisPct).toBeNull();

    expect(r.rows[0]!.symbol).toBe("RELIANCE");
  });

  test("the rollover read, hand-derived: nextShare = nextOI/(nearOI+nextOI) × 100, expiry-week flag", async () => {
    foRows.push(mkFo({ symbol: "RELIANCE", expiryDateKey: "2026-10-29", openInterest: BigInt(1000) }));
    foRows.push(mkFo({ symbol: "RELIANCE", expiryDateKey: "2026-11-26", openInterest: BigInt(500) }));
    foRows.push(mkFo({ symbol: "TCS", expiryDateKey: "2026-10-22", openInterest: BigInt(200) }));
    foRows.push(mkFo({ symbol: "TCS", expiryDateKey: "2026-11-26", openInterest: BigInt(600) }));
    const r = await SUT.getFoRolloverRead();
    expect(r.asOfKey).toBe("2026-10-20");
    const rel = r.rows.find((x) => x.symbol === "RELIANCE")!;
    expect(rel.nextSharePct).toBeCloseTo(500 / 1500 * 100, 9);
    expect(rel.inExpiryWeek).toBe(false);
    const tcs = r.rows.find((x) => x.symbol === "TCS")!;
    expect(tcs.nextSharePct).toBeCloseTo(600 / 800 * 100, 9);
    expect(tcs.inExpiryWeek).toBe(true);
    expect(r.rows[0]!.symbol).toBe("TCS");

    foRows.push(mkFo({ symbol: "LONELY", expiryDateKey: "2026-10-29", openInterest: BigInt(10) }));
    const thin = await SUT.getFoRolloverRead();
    expect(thin.rows.find((x) => x.symbol === "LONELY")!.nextSharePct).toBeNull();
  });

  test("a db throw ⇒ honest nulls (the read abstains, never fabricates)", async () => {
    foRows.push(mkFo({}));
    foReadThrows = true;
    const basis = await SUT.getFoBasisRead();
    expect(basis.asOfKey).toBeNull();
    expect(basis.rows).toEqual([]);
    expect(basis.note).toContain("failed");
    const roll = await SUT.getFoRolloverRead();
    expect(roll.asOfKey).toBeNull();
    expect(roll.note).toContain("failed");
  });
});
