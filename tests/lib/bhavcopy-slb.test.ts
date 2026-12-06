import { beforeEach, describe, expect, mock, test } from "bun:test";

type SlbRow = {
  id: string;
  symbol: string;
  lendableQty: bigint | null;
  borrowedQty: bigint | null;
  demandQty: bigint | null;
  lendingFeePct: number | null;
  dateKey: string;
  source: string;
};

let slbRows: SlbRow[] = [];
let slbReadThrows = false;

let fetchResponse: { status: number; body: string } | null = null;

const fakeDb = {
  slbBhavcopyRow: {
    upsert: async (args: { where: { symbol_dateKey: { symbol: string; dateKey: string } }; create: Omit<SlbRow, "id"> }) => {
      const key = `${args.where.symbol_dateKey.symbol}|${args.where.symbol_dateKey.dateKey}`;
      const existing = slbRows.find((r) => `${r.symbol}|${r.dateKey}` === key);
      if (existing) {
        Object.assign(existing, { ...args.create, id: existing.id });
        return { ...existing };
      }
      const row = { id: `slb${slbRows.length}`, ...args.create } as SlbRow;
      slbRows.push(row);
      return { ...row };
    },
    findMany: async (args?: {
      orderBy?: { dateKey?: "asc" | "desc"; borrowedQty?: "asc" | "desc"; lendingFeePct?: "asc" | "desc" };
      take?: number;
      where?: { dateKey?: string; borrowedQty?: { not: null }; lendingFeePct?: { not: null } };
      select?: unknown;
    }) => {
      if (slbReadThrows) throw new Error("db blip");
      let rows = [...slbRows];
      if (args?.where?.dateKey) rows = rows.filter((r) => r.dateKey === args.where!.dateKey);
      if (args?.where?.borrowedQty) rows = rows.filter((r) => r.borrowedQty !== null);
      if (args?.where?.lendingFeePct) rows = rows.filter((r) => r.lendingFeePct !== null);
      const ord = args?.orderBy?.borrowedQty === "desc" ? "borrowedQty" : args?.orderBy?.lendingFeePct === "desc" ? "lendingFeePct" : args?.orderBy?.dateKey === "desc" ? "dateKey" : null;
      if (ord) {
        rows.sort((a, b) => {
          const va = a[ord as "borrowedQty" | "lendingFeePct" | "dateKey"];
          const vb = b[ord as "borrowedQty" | "lendingFeePct" | "dateKey"];
          const cmp =
            typeof va === "bigint" || typeof vb === "bigint"
              ? Number(va as bigint | null ?? BigInt(-1)) - Number(vb as bigint | null ?? BigInt(-1))
              : typeof va === "number" && typeof vb === "number"
                ? va - vb
                : String(va ?? "").localeCompare(String(vb ?? ""));

          return -cmp;
        });
      }
      if (args?.take != null) rows = rows.slice(0, args.take);
      return rows;
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

globalThis.fetch = (async () => {
  const r = fetchResponse;
  if (r === null) throw new Error("NETWORK POISONED — the SLB module must not fetch in this test");
  return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.body } as Response;
}) as unknown as typeof fetch;

const SUT_PATH = require.resolve("../../src/lib/market-data/bhavcopy-slb");
const SUT_FRESH = SUT_PATH + "?iso=bhavcopy-slb-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/bhavcopy-slb");

beforeEach(() => {
  slbRows = [];
  slbReadThrows = false;
  fetchResponse = null;
});

describe("bhavcopy-slb — the candidate URL builder", () => {
  test("2026-10-20 → the documented ncr-family candidate (compact DDMMYYYY)", () => {
    expect(SUT.slbCsvUrlFor("2026-10-20")).toBe("https://archives.nseindia.com/content/ncr/slb_20102026.csv");
    expect(SUT.slbCsvUrlFor("2026-01-05")).toBe("https://archives.nseindia.com/content/ncr/slb_05012026.csv");
  });
});

describe("bhavcopy-slb — mapSlbRow (the defensive header contract)", () => {
  test("a full row maps every column; a bad symbol is refused", () => {
    const idx = { symbol: 0, lendable: 1, borrowed: 2, demand: 3, fee: 4 };
    const row = SUT.mapSlbRow(["RELIANCE", "12,00,000", "34,000", "5,000", "12.5"], idx);
    expect(row!.symbol).toBe("RELIANCE");
    expect(row!.lendableQty).toBe(BigInt(1200000));
    expect(row!.borrowedQty).toBe(BigInt(34000));
    expect(row!.demandQty).toBe(BigInt(5000));
    expect(row!.lendingFeePct).toBe(12.5);
    expect(SUT.mapSlbRow(["bad sym!", "1", "1", "1", "1"], idx)).toBeNull();
  });

  test("blank cells map null (never guessed), symbol lower-cased up", () => {
    const idx = { symbol: 0, lendable: 1, borrowed: 2, demand: 3, fee: 4 };
    const row = SUT.mapSlbRow(["tcs", "-", "", "", ""], idx);
    expect(row!.symbol).toBe("TCS");
    expect(row!.lendableQty).toBeNull();
    expect(row!.borrowedQty).toBeNull();
    expect(row!.demandQty).toBeNull();
    expect(row!.lendingFeePct).toBeNull();
  });
});

describe("bhavcopy-slb — the honest-degrade fetch legs", () => {
  test("a 403 from NSE archives ⇒ {ok:false}, the session stays absent (never guessed)", async () => {
    fetchResponse = { status: 403, body: "" };
    const r = await SUT.fetchBhavcopySlb("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("refused");
    expect(slbRows.length).toBe(0);
  });

  test("a 404 ⇒ the candidate-not-confirmed note (the live-probe-first law, stated plainly)", async () => {
    fetchResponse = { status: 404, body: "" };
    const r = await SUT.fetchBhavcopySlb("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("candidate URL");
    expect(r.note).toContain("live-probe");
  });

  test("a malformed header (no SYMBOL and no qty column) ⇒ parse refused rather than mis-stored", async () => {
    fetchResponse = { status: 200, body: "foo,bar\n1,2\n" };
    const r = await SUT.fetchBhavcopySlb("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("did not match");
  });

  test("a network throw ⇒ {ok:false} with the failure note, never a thrown error", async () => {
    fetchResponse = null;
    const r = await SUT.fetchBhavcopySlb("2026-10-20");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("failed");
  });

  test("a good synthetic session CSV (the documented column set): rows stored, bad symbol skipped, re-fetch idempotent", async () => {
    const csv = [
      "SYMBOL,LENDABLE_QTY,BORROWED_QTY,DEMAND_QTY,LENDING_FEE_PCT",
      "RELIANCE,1200000,34000,5000,12.5",
      "TCS,900000,90000,12000,4.5",
      "bad sym!,1,1,1,1",
    ].join("\n");
    fetchResponse = { status: 200, body: csv };
    const r = await SUT.fetchBhavcopySlb("2026-10-20");
    expect(r.ok).toBe(true);
    expect(r.rowsWritten).toBe(2);
    expect(slbRows[0]!.symbol).toBe("RELIANCE");
    expect(slbRows[0]!.borrowedQty).toBe(BigInt(34000));

    const again = await SUT.fetchBhavcopySlb("2026-10-20");
    expect(again.ok).toBe(true);
    expect(slbRows.length).toBe(2);
  });
});

describe("bhavcopy-slb — the top borrowed/fee read", () => {
  const mk = (symbol: string, borrowed: bigint | null, fee: number | null, dateKey = "2026-10-20"): Omit<SlbRow, "id"> => ({
    symbol,
    lendableQty: BigInt(1000000),
    borrowedQty: borrowed,
    demandQty: BigInt(100),
    lendingFeePct: fee,
    dateKey,
    source: "nse-slb-bhavcopy",
  });

  test("the empty table is honest nulls with the FETCH ALL note", async () => {
    const r = await SUT.getSlbRead();
    expect(r.asOfKey).toBeNull();
    expect(r.topBorrowed).toEqual([]);
    expect(r.topFees).toEqual([]);
    expect(r.note).toContain("no SLB sessions stored yet");
  });

  test("the read: the LATEST session only, top borrowed desc + top fees desc", async () => {
    slbRows.push({ id: "a", ...mk("RELIANCE", BigInt(34000), 12.5, "2026-10-19") });
    slbRows.push({ id: "b", ...mk("TCS", BigInt(90000), 4.5) });
    slbRows.push({ id: "c", ...mk("YESBANK", BigInt(150000), 25) });
    slbRows.push({ id: "d", ...mk("NOCARRY", null, 1.0) });
    const r = await SUT.getSlbRead();
    expect(r.asOfKey).toBe("2026-10-20");
    expect(r.topBorrowed.map((x) => x.symbol)).toEqual(["YESBANK", "TCS"]);
    expect(r.topFees.map((x) => x.symbol)).toEqual(["YESBANK", "TCS", "NOCARRY"]);
  });

  test("a db throw ⇒ honest nulls (the read abstains, never fabricates)", async () => {
    slbRows.push({ id: "x", ...mk("RELIANCE", BigInt(1), 1) });
    slbReadThrows = true;
    const r = await SUT.getSlbRead();
    expect(r.asOfKey).toBeNull();
    expect(r.topBorrowed).toEqual([]);
    expect(r.note).toContain("failed");
  });
});
