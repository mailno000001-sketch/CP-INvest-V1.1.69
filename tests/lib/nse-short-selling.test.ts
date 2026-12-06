import { beforeEach, describe, expect, mock, test } from "bun:test";

type SiRow = {
  id: string;
  dateKey: string;
  symbol: string;
  shortQty: bigint;
  shortValueCr: number | null;
  pctOfEquity: number | null;
  sourceUrl: string | null;
};

let siRows: SiRow[] = [];

const fakeDb = {
  shortInterestRow: {
    upsert: async (args: {
      where: { dateKey_symbol: { dateKey: string; symbol: string } };
      create: Omit<SiRow, "id">;
      update?: Partial<Omit<SiRow, "id">>;
    }) => {
      const key = `${args.where.dateKey_symbol.dateKey}|${args.where.dateKey_symbol.symbol}`;
      const existing = siRows.find((r) => `${r.dateKey}|${r.symbol}` === key);
      if (existing) {
        Object.assign(existing, { ...args.create, id: existing.id });
        return { ...existing };
      }
      const row = { id: `si${siRows.length}`, ...args.create } as SiRow;
      siRows.push(row);
      return { ...row };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

type StubMode = { kind: "403" } | { kind: "throw" } | { kind: "ok"; body: string };
let stubMode: StubMode = { kind: "403" };
let apiCalls = 0;

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const isApi = url.startsWith("https://www.nseindia.com/api/");
  if (isApi) apiCalls++;
  if (stubMode.kind === "throw") throw new Error("NETWORK POISONED — this suite must never reach the live network");
  if (stubMode.kind === "403") return new Response("refused", { status: 403 });
  if (isApi) return new Response(stubMode.body, { status: 200, headers: { "content-type": "application/json" } });

  return new Response("<html></html>", { status: 200, headers: { "set-cookie": "bm_sv=stub; Path=/" } });
}) as unknown as typeof fetch;

const SUT_PATH = require.resolve("../../src/lib/market-data/nse-short-selling");
const SUT_FRESH = SUT_PATH + "?iso=nse-short-selling-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/nse-short-selling");

beforeEach(() => {
  siRows = [];
  stubMode = { kind: "403" };
  apiCalls = 0;
});

describe("parseShortSellingJson — the documented field vintages (PURE)", () => {
  test("variant A {data:[…]} symbol/shortQty/shortValue/pctOfEquity → the item, exact", () => {
    const items = SUT.parseShortSellingJson(
      { data: [{ symbol: "RELIANCE", shortQty: 120000, shortValue: 15.5, pctOfEquity: 0.02 }] },
      "2026-10-30",
    );
    expect(items).toEqual([{ symbol: "RELIANCE", shortQty: 120000, shortValueCr: 15.5, pctOfEquity: 0.02 }]);
  });

  test("variant B {rows:[…]} Symbol/ShortQty → parsed, the missing fields null-honest", () => {
    const items = SUT.parseShortSellingJson({ rows: [{ Symbol: "TCS", ShortQty: 90000 }] }, "2026-10-30");
    expect(items).toEqual([{ symbol: "TCS", shortQty: 90000, shortValueCr: null, pctOfEquity: null }]);
  });

  test("a bare top-level array + the underscore/long-form vintages + string numbers → parsed", () => {
    const items = SUT.parseShortSellingJson(
      [
        { SYMBOL: "YESBANK", shortQuantity: 150000, valueCr: 22.25, percentOfEquity: 0.31 },
        { symbol: "itc", short_qty: "45,000", short_value: "₹5.5", pct_equity: "0.04%" },
      ],
      "2026-10-30",
    );
    expect(items).toEqual([
      { symbol: "YESBANK", shortQty: 150000, shortValueCr: 22.25, pctOfEquity: 0.31 },
      { symbol: "ITC", shortQty: 45000, shortValueCr: 5.5, pctOfEquity: 0.04 },
    ]);
  });
});

describe("parseShortSellingCsv — the comma/whitespace-tolerant fallback (PURE)", () => {
  test("the documented fixture → 1 item exact; junk rows (empty symbol, qty 0, negative) skipped", () => {
    const csv = "Symbol,Short Qty,Value,Pct\nRELIANCE,120000,15.5,0.02\n,0,0,0\nZEROQTY,0,1,1\nNEGBODY,-500,1,1\n";
    expect(SUT.parseShortSellingCsv(csv)).toEqual([{ symbol: "RELIANCE", shortQty: 120000, shortValueCr: 15.5, pctOfEquity: 0.02 }]);
  });

  test("whitespace-padded comma cells AND a whitespace-separated file both parse", () => {
    const padded = "Symbol , Short Qty , Value , Pct\n TCS , 90000 , 9.25 , 0.01 \n";
    expect(SUT.parseShortSellingCsv(padded)).toEqual([{ symbol: "TCS", shortQty: 90000, shortValueCr: 9.25, pctOfEquity: 0.01 }]);
    const spaced = "Symbol Short Qty Value Pct\nHDFCBANK 45000 5.5 0.03\n";
    expect(SUT.parseShortSellingCsv(spaced)).toEqual([{ symbol: "HDFCBANK", shortQty: 45000, shortValueCr: 5.5, pctOfEquity: 0.03 }]);
  });
});

describe("the pure gates — never a guessed row or field", () => {
  test("pctOfEquity outside [0,100] → null (the 0 boundary stays); a non-positive value → null", () => {
    const items = SUT.parseShortSellingJson(
      {
        data: [
          { symbol: "A", shortQty: 100, pctOfEquity: 150 },
          { symbol: "B", shortQty: 100, pctOfEquity: -1 },
          { symbol: "C", shortQty: 100, pctOfEquity: 0 },
          { symbol: "D", shortQty: 100, shortValue: -5 },
        ],
      },
      "2026-10-30",
    );
    expect(items.length).toBe(4);
    expect(items[0]!.pctOfEquity).toBeNull();
    expect(items[1]!.pctOfEquity).toBeNull();
    expect(items[2]!.pctOfEquity).toBe(0);
    expect(items[3]!.shortValueCr).toBeNull();
  });

  test("shortQty 0 / negative / beyond the 1e10 guard / non-numeric → the ROW is skipped", () => {
    const items = SUT.parseShortSellingJson(
      [
        { symbol: "ZERO", shortQty: 0 },
        { symbol: "NEG", shortQty: -100 },
        { symbol: "HUGE", shortQty: 1e11 },
        { symbol: "NOTNUM", shortQty: "n/a" },
        { symbol: "OK", shortQty: 1 },
      ],
      "2026-10-30",
    );
    expect(items.map((i) => i.symbol)).toEqual(["OK"]);
  });
});

describe("dedupe — the FIRST occurrence per symbol wins", () => {
  test("three RELIANCE rows (mixed case/vintages) → only the first survives", () => {
    const items = SUT.parseShortSellingJson(
      {
        data: [
          { symbol: "RELIANCE", shortQty: 120000, shortValue: 15.5 },
          { symbol: "reliance", shortQty: 999999 },
          { Symbol: "RELIANCE", ShortQty: 1 },
        ],
      },
      "2026-10-30",
    );
    expect(items.length).toBe(1);
    expect(items[0]!.shortQty).toBe(120000);
    expect(items[0]!.shortValueCr).toBe(15.5);
  });
});

describe("istTradingDateKeys — the IST weekday candidate dates (PURE)", () => {
  test("a 7-calendar-day window (UTC 18:45 = IST 00:15 the NEXT day) → exactly 5 weekday keys, newest first, the weekend skipped", () => {
    const keys = SUT.istTradingDateKeys(7, new Date("2026-11-04T18:45:00Z"));
    expect(keys).toEqual(["2026-11-05", "2026-11-04", "2026-11-03", "2026-11-02", "2026-10-30"]);
    for (const k of keys) expect(k).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("a weekend \"today\": days=1 yields no candidate; days=2 reaches back to Friday", () => {
    expect(SUT.istTradingDateKeys(1, new Date("2026-10-31T10:00:00Z"))).toEqual([]);
    expect(SUT.istTradingDateKeys(2, new Date("2026-10-31T10:00:00Z"))).toEqual(["2026-10-30"]);
  });
});

describe("empty/garbage inputs → [] (never a throw)", () => {
  test("the JSON half", () => {
    expect(SUT.parseShortSellingJson("", "2026-10-30")).toEqual([]);
    expect(SUT.parseShortSellingJson(null, "2026-10-30")).toEqual([]);
    expect(SUT.parseShortSellingJson(42, "2026-10-30")).toEqual([]);
    expect(SUT.parseShortSellingJson({}, "2026-10-30")).toEqual([]);
    expect(SUT.parseShortSellingJson({ data: null }, "2026-10-30")).toEqual([]);
    expect(SUT.parseShortSellingJson({ data: [null, 42, "x", [], { symbol: "" }] }, "2026-10-30")).toEqual([]);
  });

  test("the CSV half", () => {
    expect(SUT.parseShortSellingCsv("")).toEqual([]);
    expect(SUT.parseShortSellingCsv("garbage")).toEqual([]);
    expect(SUT.parseShortSellingCsv("Symbol,Short Qty,Value,Pct\n")).toEqual([]);
    expect(SUT.parseShortSellingCsv("a,b\n1,2\n")).toEqual([]);
  });
});

describe("syncNseShortSelling — the honest-degrade fetch half (fetch STUBBED, never live)", () => {
  test("the 403 wall (this datacenter's lived reality) ⇒ {ok:false}, the documented note, zero rows", async () => {
    stubMode = { kind: "403" };
    const r = await SUT.syncNseShortSelling(3);
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.dateKey).toBeNull();
    expect(r.note).toContain("NSE 403 from this datacenter — runs on the owner's machine");
    expect(siRows.length).toBe(0);
    expect(apiCalls).toBeGreaterThanOrEqual(1);
  }, 15_000);

  test("an unreachable NSE (network throw) ⇒ {ok:false} with the failure note, never a thrown error", async () => {
    stubMode = { kind: "throw" };
    const r = await SUT.syncNseShortSelling(3);
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.note).toContain("unreachable");
    expect(siRows.length).toBe(0);
  }, 15_000);

  test("a served report (the owner's desktop) ⇒ upserts with BigInt shortQty, the FILE'S own dateKey winning, idempotent", async () => {
    stubMode = {
      kind: "ok",
      body: JSON.stringify({
        date: "28-10-2026",
        data: [
          { symbol: "RELIANCE", shortQty: 120000, shortValue: 15.5, pctOfEquity: 0.02 },
          { Symbol: "tcs", ShortQty: 90000 },
        ],
      }),
    };
    const candidates = SUT.istTradingDateKeys(3, new Date());
    const r = await SUT.syncNseShortSelling(3);
    expect(apiCalls).toBe(candidates.length);
    expect(r.ok).toBe(true);
    expect(r.dateKey).toBe("2026-10-28");
    expect(r.rowsWritten).toBe(2 * candidates.length);
    expect(siRows.length).toBe(2);
    expect(siRows[0]!.symbol).toBe("RELIANCE");
    expect(siRows[0]!.shortQty).toBe(BigInt(120000));
    expect(siRows[0]!.shortValueCr).toBe(15.5);
    expect(siRows[0]!.pctOfEquity).toBe(0.02);
    expect(siRows[0]!.sourceUrl).toBe("https://www.nseindia.com/api/reporting?reportType=short_selling");
    expect(siRows.find((x) => x.symbol === "TCS")!.shortQty).toBe(BigInt(90000));

    const again = await SUT.syncNseShortSelling(3);
    expect(again.ok).toBe(true);
    expect(siRows.length).toBe(2);
  }, 30_000);

  test("a served CSV body (the fallback shape) ⇒ rows stored under the CANDIDATE dates", async () => {
    stubMode = { kind: "ok", body: "Symbol,Short Qty,Value,Pct\nRELIANCE,120000,15.5,0.02\n" };
    const candidates = SUT.istTradingDateKeys(3, new Date());
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    const r = await SUT.syncNseShortSelling(3);
    expect(r.ok).toBe(true);
    expect(r.rowsWritten).toBe(candidates.length);
    expect(r.dateKey).toBe(candidates[0]);
    expect(siRows.length).toBe(candidates.length);
    expect(siRows.every((x) => x.shortQty === BigInt(120000))).toBe(true);
  }, 15_000);

  test("a served but EMPTY report ⇒ the honest empty note, zero rows (never a fabricated row)", async () => {
    stubMode = { kind: "ok", body: JSON.stringify({ date: "30-10-2026", data: [] }) };
    const r = await SUT.syncNseShortSelling(3);
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.note).toContain("no short-selling rows");
    expect(siRows.length).toBe(0);
  }, 15_000);
});
