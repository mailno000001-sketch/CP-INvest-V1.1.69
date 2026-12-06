import { beforeEach, describe, expect, mock, test } from "bun:test";

type DelRow = {
  ticker: string;
  dateKey: string;
  deliveryPct: number | null;
  deliveryQty: bigint | null;
  totalTradedQty: bigint | null;
  avgPrice: number | null;
};

let delRows: DelRow[] = [];
let fetchResponse: { status: number; body: string } | null = null;

const fakeDb = {
  deliveryStatRow: {
    upsert: async (args: {
      where: { ticker_dateKey: { ticker: string; dateKey: string } };
      create: Omit<DelRow, never>;
    }) => {
      const key = `${args.where.ticker_dateKey.ticker}|${args.where.ticker_dateKey.dateKey}`;
      const existing = delRows.find((r) => `${r.ticker}|${r.dateKey}` === key);
      if (existing) Object.assign(existing, args.create);
      else delRows.push({ ...args.create });
      return args.create;
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/bhavcopy-delivery");

beforeEach(() => {
  delRows = [];
  fetchResponse = null;
  globalThis.fetch = (async () => {
    if (fetchResponse === null) throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
    return new Response(fetchResponse.body, { status: fetchResponse.status, headers: { "content-type": "text/csv" } });
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
});

const SUT = (await import(SUT_PATH + "?iso=lint-clean-fresh")) as typeof import("../../src/lib/market-data/bhavcopy-delivery");

const CSV = [
  "TradDt,Sym,ISIN,TckrSymbol,Ser,PrevClose,OpenPric,HghPric,LwPric,ClsPric,LastPric,AvgPric,TTLTrdVol,TOTTRDVAL,TOTTRDQTY,TOTTXEXE,TotalTrades,QTYPERTRD,DELIVQTY,DELIVPER,DEFTRM",
  "12-NOV-2026,RELIANCE,INE002A01018,,EQ,1288.4,1290.5,1300.75,1285.2,1298.1,1298.1,1294.66,8500000,11033850000,8500000,152000,152000,55,4250000,50.00,N",
  "12-NOV-2026,TCS,INE467B01017,,EQ,4090.15,4085,4110.25,4070.9,4102.3,4102.3,4090.4,1250000,5127875000,1250000,42000,42000,29,500000,40.00,N",

  "12-NOV-2026,SMALLBE,INE123A00001,,BE,12.35,12.4,12.85,12.1,12.7,12.7,12.65,350000,4452500,350000,2100,2100,166,175000,50.00,N",

  "12-NOV-2026,SMEONLY,INE124A00002,,SM,10,10,10.5,9.9,10.2,10.2,10.1,100000,1020000,100000,50,50,2000,50000,50.00,N",

  "12-NOV-2026,NODELIV,INE125A00003,,EQ,100,100,101,99,100.5,100.5,100.2,200000,20100000,200000,900,900,222,-, -,N",

  "12-NOV-2026,BADPCT,INE126A00004,,EQ,100,100,101,99,100.5,100.5,100.2,200000,20100000,200000,900,900,222,150000,150.00,N",

  "12-NOV-2026,BAD SYMB OL!,INE127A00005,,EQ,100,100,101,99,100.5,100.5,100.2,200000,20100000,200000,900,900,222,100000,50.00,N",
].join("\n");

describe("bhavcopy-delivery · csvUrlFor (the ONE URL builder)", () => {
  test("the documented archives URL shape (DDMMMMYYYY uppercase)", () => {
    expect(SUT.csvUrlFor("2026-11-12")).toBe(
      "https://archives.nseindia.com/products/content/sec_bhavdata_full_12NOVEMBER2026.csv"
    );
    expect(SUT.csvUrlFor("2026-01-05")).toBe(
      "https://archives.nseindia.com/products/content/sec_bhavdata_full_05JANUARY2026.csv"
    );
  });
});

describe("bhavcopy-delivery · fetchBhavcopyDelivery (stubbed)", () => {
  test("the ok path: EQ/BE/BZ upserted with the exact cells; SM skipped; '-' % null; bad % and bad symbols skipped", async () => {
    fetchResponse = { status: 200, body: CSV };
    const r = await SUT.fetchBhavcopyDelivery("2026-11-12");
    expect(r.ok).toBe(true);

    expect(r.rowsSeen).toBe(4);
    expect(r.rowsWritten).toBe(4);
    expect(delRows.length).toBe(4);

    const rel = delRows.find((x) => x.ticker === "RELIANCE")!;
    expect(rel.deliveryPct).toBe(50.0);
    expect(rel.deliveryQty).toBe(BigInt(4250000));
    expect(rel.totalTradedQty).toBe(BigInt(8500000));
    expect(rel.avgPrice).toBeCloseTo(1294.66, 2);

    const nodel = delRows.find((x) => x.ticker === "NODELIV")!;
    expect(nodel.deliveryPct).toBeNull();
    expect(nodel.deliveryQty).toBeNull();

    expect(delRows.find((x) => x.ticker === "SMEONLY")).toBeUndefined();

    expect(delRows.find((x) => x.ticker === "BADPCT")).toBeUndefined();
    expect(r.note).toContain("EQ/BE/BZ");
  });

  test("a re-fetch CORRECTS values, never duplicates (the value-upsert law)", async () => {
    fetchResponse = { status: 200, body: CSV };
    await SUT.fetchBhavcopyDelivery("2026-11-12");
    const revised = CSV.replace("4250000,50.00", "5000000,58.82");
    fetchResponse = { status: 200, body: revised };
    await SUT.fetchBhavcopyDelivery("2026-11-12");
    expect(delRows.length).toBe(4);
    expect(delRows.find((x) => x.ticker === "RELIANCE")!.deliveryPct).toBe(58.82);
  });

  test("the Akamai 403 wall degrades honestly", async () => {
    fetchResponse = { status: 403, body: "" };
    const r = await SUT.fetchBhavcopyDelivery("2026-11-12");
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.note).toContain("refused the request");
  });

  test("a 404 is a holiday / ahead of publication — nothing stored, nothing guessed", async () => {
    fetchResponse = { status: 404, body: "" };
    const r = await SUT.fetchBhavcopyDelivery("2026-11-12");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("holiday or ahead of publication");
  });

  test("a header that does not match the documented format → the parse is REFUSED", async () => {
    fetchResponse = { status: 200, body: "a,b,c\n1,2,3" };
    const r = await SUT.fetchBhavcopyDelivery("2026-11-12");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("did not match the documented bhavcopy format");
  });

  test("an empty body → no data rows", async () => {
    fetchResponse = { status: 200, body: "only,a,header" };
    const r = await SUT.fetchBhavcopyDelivery("2026-11-12");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("no data rows");
  });
});
