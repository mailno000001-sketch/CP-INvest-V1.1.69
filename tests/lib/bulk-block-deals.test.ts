process.env.CC_DEALS_FETCH_GAP_MS = "0";

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

interface DealRowFixture {
  id: string;
  dateKey: string;
  dealType: string;
  ticker: string | null;
  companyName: string;
  buyerName: string | null;
  sellerName: string | null;
  quantity: bigint | null;
  priceRupees: number | null;
  valueCr: number | null;
  sourceUrl: string | null;
  source: string;
}

let dealRows: DealRowFixture[] = [];
let appSettingRows: Array<{ key: string; value: string }> = [];
let verificationRows: Array<Record<string, unknown>> = [];

const fakeDb = {
  bulkBlockDeal: {
    findMany: async (args: {
      where: { dateKey: { in: string[] }; companyName: { in: string[] } };
      select?: Record<string, boolean>;
    }) => {
      const rows = dealRows.filter(
        (r) => args.where.dateKey.in.includes(r.dateKey) && args.where.companyName.in.includes(r.companyName),
      );
      return rows.map((r) => ({
        dateKey: r.dateKey,
        companyName: r.companyName,
        dealType: r.dealType,
        buyerName: r.buyerName,
        sellerName: r.sellerName,
        priceRupees: r.priceRupees,
        quantity: r.quantity,
      }));
    },
    createMany: async (args: { data: Array<Omit<DealRowFixture, "id">> }) => {
      for (const d of args.data) {
        dealRows.push({ id: `d${dealRows.length}`, ...d });
      }
      return { count: args.data.length };
    },
    count: async (args?: { where?: { dateKey?: string } }) =>
      args?.where?.dateKey ? dealRows.filter((r) => r.dateKey === args.where!.dateKey).length : dealRows.length,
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
    deleteMany: async (args: { where: { key: string } }) => {
      const before = appSettingRows.length;
      appSettingRows = appSettingRows.filter((r) => r.key !== args.where.key);
      return { count: before - appSettingRows.length };
    },
  },
  verificationLog: {
    create: async (args: { data: Record<string, unknown> }) => {
      verificationRows.push(args.data);
      return args.data;
    },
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

const SUT_PATH = require.resolve("../../src/lib/market-data/bulk-block-deals");

const SHARED_VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
if (require.cache[SHARED_VERIFICATION_SERVICE_PATH]) delete require.cache[SHARED_VERIFICATION_SERVICE_PATH];
const SUT_FRESH = SUT_PATH + "?iso=bulk-block-deals-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/bulk-block-deals");
const {
  parseRegisterDateMs,
  mapRegisterJsonRow,
  parseRegisterPayload,
  parseRegisterCsv,
  verifyDealRow,
  runBulkBlockDealsSweep,
  bulkBlockDealsAutoTick,
  getLastBulkBlockSweepMs,
  NSE_BULK_DEALS_URL,
  NSE_BLOCK_DEALS_URL,
  NSE_HOME_URL,
  BSE_BULK_DEALS_URL,
  BSE_BLOCK_DEALS_URL,
  BULK_BLOCK_WINDOW_DAYS,
} = svc;

const realFetch = globalThis.fetch;
const fetchLog: string[] = [];
let fetchImpl: ((url: string) => Promise<Response>) | null = null;

beforeEach(() => {
  fetchLog.length = 0;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    fetchLog.push(u);
    if (fetchImpl) return fetchImpl(u);
    return new Response("", { status: 403 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fetchImpl = null;
});

const NOW = Date.now();
const RECENT_KEY = new Date(NOW - 86_400_000).toISOString().slice(0, 10);

function nseBulkJson(dateKey: string): string {
  return JSON.stringify([
    {
      date: dateKey,
      symbol: "RELIANCE",
      security: "Reliance Industries Ltd",
      clientName: "GOLDMAN SACHS SINGAPORE PTE",
      buySell: "B",
      quantityTraded: 1_500_000,
      tradePrice: 1290.5,
    },
    {
      date: dateKey,
      symbol: "RELIANCE",
      security: "Reliance Industries Ltd",
      clientName: "MORGAN STANLEY ASIA PTE",
      buySell: "S",
      quantityTraded: 1_500_000,
      tradePrice: 1290.5,
    },
    {
      date: dateKey,
      symbol: "TATAPOWER",
      security: "Tata Power Company Ltd",
      clientName: "UNKNOWN CUSTODIAN",
      quantityTraded: 800_000,
      tradePrice: 415.25,

    },
  ]);
}

function bseBulkJson(dateKey: string): string {

  return JSON.stringify({
    Table: [
      {
        tradDt: `${dateKey.split("-")[2]}/${dateKey.split("-")[1]}/${dateKey.split("-")[0]}`,
        securityName: "HDFC Bank Ltd",
        scripCode: "500180",
        clientName: "LIC OF INDIA",
        buySell: "B",
        quantity: 400_000,
        price: 250,
        tradeValue: 1000,
      },
    ],
  });
}

beforeEach(() => {
  dealRows = [];
  appSettingRows = [];
  verificationRows = [];
  autoFetchOn = false;

  (globalThis as unknown as Record<string, unknown>).__ccBulkDealsSweep = {
    sweepInFlight: null,
    lastSweepAtMs: 0,
    timer: null,
    armed: false,
    lastSlotKey: null,
    lastAutoSweepAtMs: null,
  };
});

describe("parseRegisterDateMs — every shape the registers publish", () => {
  test("DMY with month names, month-first, ISO date, ISO datetime", () => {
    expect(parseRegisterDateMs("06-Feb-2026")).toBe(Date.UTC(2026, 1, 6));
    expect(parseRegisterDateMs("06 Feb 2026")).toBe(Date.UTC(2026, 1, 6));
    expect(parseRegisterDateMs("Feb 06, 2026")).toBe(Date.UTC(2026, 1, 6));
    expect(parseRegisterDateMs("2026-02-06")).toBe(Date.UTC(2026, 1, 6));
    expect(parseRegisterDateMs("2026-02-06 16:00:00")).not.toBeNull();
  });

  test("garbage is null — never a guessed date", () => {
    expect(parseRegisterDateMs("")).toBeNull();
    expect(parseRegisterDateMs("whenever")).toBeNull();
    expect(parseRegisterDateMs("99-Zzz-9999")).toBeNull();
  });
});

describe("mapRegisterJsonRow — key-tolerant, side-attributed, null-honest", () => {
  test("a BUY row lands the client as BUYER; a SELL row as SELLER (with both symbol + security present, the SYMBOL row-key wins the company pick — pick is row-key-order)", () => {
    const buy = mapRegisterJsonRow(
      { date: RECENT_KEY, symbol: "RELIANCE", security: "Reliance Industries Ltd", clientName: "GOLDMAN SACHS", buySell: "B", quantityTraded: 150000, tradePrice: 1290.5 },
      "BULK",
      "NSE bulk-deal register",
      null,
      null,
    )!;
    expect(buy.buyerName).toBe("GOLDMAN SACHS");
    expect(buy.sellerName).toBeNull();

    expect(buy.companyName).toBe("RELIANCE");
    expect(buy.ticker).toBeNull();
    expect(buy.quantity).toBe(BigInt(150000));
    expect(buy.priceRupees).toBe(1290.5);

    const sell = mapRegisterJsonRow(
      { date: RECENT_KEY, security: "Reliance Industries Ltd", clientName: "MORGAN STANLEY", buySell: "S", quantityTraded: 1, tradePrice: 2 },
      "BULK",
      "NSE bulk-deal register",
      null,
      null,
    )!;
    expect(sell.sellerName).toBe("MORGAN STANLEY");
    expect(sell.buyerName).toBeNull();
    expect(sell.companyName).toBe("Reliance Industries Ltd");
  });

  test("a BSE-shaped row (securityName + scripCode): the company is the name, the code lands as the ticker", () => {
    const row = mapRegisterJsonRow(
      { securityName: "HDFC Bank Ltd", scripCode: "500180", clientName: "LIC OF INDIA", buySell: "B", quantity: 400000, price: 250 },
      "BULK",
      "BSE bulk-deal register",
      null,
      RECENT_KEY,
    )!;
    expect(row.companyName).toBe("HDFC Bank Ltd");
    expect(row.ticker).toBe("500180");
    expect(row.buyerName).toBe("LIC OF INDIA");
    expect(row.valueCr).toBeNull();
  });

  test("an undisclosed side leaves BOTH parties null — never a guess", () => {
    const row = mapRegisterJsonRow(
      { date: RECENT_KEY, security: "Tata Power Company Ltd", clientName: "UNKNOWN CUSTODIAN", quantityTraded: 5, tradePrice: 10 },
      "BULK",
      "NSE bulk-deal register",
      null,
      null,
    )!;
    expect(row.buyerName).toBeNull();
    expect(row.sellerName).toBeNull();
  });

  test("a row without a company name → null (nothing to key a deal on)", () => {
    expect(mapRegisterJsonRow({ date: RECENT_KEY, clientName: "X", buySell: "B" }, "BULK", "s", null, null)).toBeNull();
  });

  test("a row with no date AND no sweep-day fallback → null", () => {
    expect(mapRegisterJsonRow({ security: "Some Co", clientName: "X", buySell: "B" }, "BULK", "s", null, null)).toBeNull();

    expect(mapRegisterJsonRow({ security: "Some Co", clientName: "X", buySell: "B" }, "BULK", "s", null, RECENT_KEY)).not.toBeNull();
  });
});

describe("parseRegisterPayload — JSON shapes + the CSV fallback", () => {
  test("bare-array JSON (NSE shape)", () => {
    const out = parseRegisterPayload(nseBulkJson(RECENT_KEY), "BULK", "NSE bulk-deal register", null);
    expect(out.format).toBe("json");
    expect(out.rows).toHaveLength(3);
    expect(out.skipped).toBe(0);
  });

  test("{Table:[…]} JSON (BSE shape) — the DD/MM/YYYY date column falls to the sweep-day fallback", () => {
    const out = parseRegisterPayload(bseBulkJson(RECENT_KEY), "BULK", "BSE bulk-deal register", null, RECENT_KEY);
    expect(out.format).toBe("json");
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]!.valueCr).toBe(1000);
    expect(out.rows[0]!.dateKey).toBe(RECENT_KEY);

    const noFallback = parseRegisterPayload(bseBulkJson(RECENT_KEY), "BULK", "BSE bulk-deal register", null, null);
    expect(noFallback.rows).toHaveLength(0);
  });

  test("a CSV body routes to the register-column fallback", () => {
    const csv = [
      "Date,Symbol,Security,Client Name,Buy/Sell,Quantity Traded,Trade Price,Trade Value",
      `${RECENT_KEY},ITC,ITC Ltd,"LIC OF INDIA",B,1000000,412.25,4122500000`,
    ].join("\n");
    const out = parseRegisterPayload(csv, "BULK", "NSE bulk-deal register", null);
    expect(out.format).toBe("csv");
    expect(out.rows).toHaveLength(1);
    expect(out.rows[0]!.buyerName).toBe("LIC OF INDIA");
    expect(out.rows[0]!.quantity).toBe(BigInt(1000000));
  });

  test("non-JSON garbage → format unknown, rows skipped (a shape rotation is a skip, never a fabricated row)", () => {
    const out = parseRegisterPayload("<html>Access Denied</html>", "BULK", "s", null, RECENT_KEY);
    expect(out.format).toBe("unknown");
    expect(out.rows).toHaveLength(0);
  });
});

describe("parseRegisterCsv — the fallback parser directly", () => {
  test("fewer than 2 lines (header only) is parsedAny:false — a lone header is not a recognised register", () => {
    const out = parseRegisterCsv("Date,Symbol,Security\n", "BULK", "s", null);
    expect(out.parsedAny).toBe(false);
    expect(out.rows).toHaveLength(0);
  });

  test("a recognised layout whose only data line is blank → parsedAny:true, the row skipped honestly (a weekend register)", () => {
    const out = parseRegisterCsv("Date,Symbol,Security\n,,\n", "BULK", "s", null);
    expect(out.parsedAny).toBe(true);
    expect(out.rows).toHaveLength(0);
    expect(out.skipped).toBe(1);
  });

  test("an unrecognised header is parsedAny:false", () => {
    expect(parseRegisterCsv("foo,bar\n1,2\n", "BULK", "s", null).parsedAny).toBe(false);
  });
});

describe("verifyDealRow — Rule 9.1, deal-shaped", () => {
  const base = {
    dateKey: RECENT_KEY,
    dealType: "BULK" as const,
    ticker: "RELIANCE",
    companyName: "Reliance Industries Ltd",
    buyerName: "GOLDMAN SACHS",
    sellerName: null,
    quantity: BigInt(1_000_000),
    priceRupees: 1000,
    valueCr: 100,
    sourceUrl: null,
    source: "test",
  };

  test("VERIFIED — a published value agrees with qty × price within 5%", () => {
    const v = verifyDealRow(base, { nowMs: NOW });
    expect(v.verdict).toBe("VERIFIED");
    expect(v.valueCr).toBe(100);
  });

  test("the ₹-units value column is rescaled to crore by agreement", () => {

    const v = verifyDealRow({ ...base, valueCr: 1_000_000_000 }, { nowMs: NOW });
    expect(v.verdict).toBe("VERIFIED");
    expect(v.valueCr).toBeCloseTo(100, 5);
  });

  test("PARTIAL — the value is DERIVED from qty × price (single-source, honestly labelled)", () => {
    const v = verifyDealRow({ ...base, valueCr: null }, { nowMs: NOW });
    expect(v.verdict).toBe("PARTIAL");
    expect(v.valueCr).toBeCloseTo(100, 5);
  });

  test("UNVERIFIED — a row with no numbers at all (company+date+parties beats a fabricated number)", () => {
    const v = verifyDealRow(
      { ...base, quantity: null, priceRupees: null, valueCr: null },
      { nowMs: NOW },
    );
    expect(v.verdict).toBe("UNVERIFIED");
    expect(v.valueCr).toBeNull();
  });

  test("REJECTED — a published value that disagrees with qty × price beyond 5% is never written", () => {
    const v = verifyDealRow({ ...base, valueCr: 55 }, { nowMs: NOW });
    expect(v.verdict).toBe("REJECTED");
    expect(v.valueCr).toBeNull();
    expect(v.checks.some((c) => !c.pass && c.name === "value")).toBe(true);
  });

  test("REJECTED — price outside the (0, ₹1 crore) band", () => {
    const v = verifyDealRow({ ...base, priceRupees: 2e7 }, { nowMs: NOW });
    expect(v.verdict).toBe("REJECTED");
    expect(v.checks.some((c) => !c.pass && c.name === "price")).toBe(true);
  });

  test("REJECTED — non-positive quantity", () => {
    const v = verifyDealRow({ ...base, quantity: BigInt(0) }, { nowMs: NOW });
    expect(v.verdict).toBe("REJECTED");
    expect(v.checks.some((c) => !c.pass && c.name === "quantity")).toBe(true);
  });

  test(`REJECTED — a deal older than the ${BULK_BLOCK_WINDOW_DAYS}-day reach-back window`, () => {
    const ancient = new Date(NOW - (BULK_BLOCK_WINDOW_DAYS + 10) * 86_400_000).toISOString().slice(0, 10);
    const v = verifyDealRow({ ...base, dateKey: ancient }, { nowMs: NOW });
    expect(v.verdict).toBe("REJECTED");
    expect(v.checks.some((c) => !c.pass && c.name === "date-window")).toBe(true);
  });

  test("REJECTED — more than 2 days in the future", () => {
    const future = new Date(NOW + 5 * 86_400_000).toISOString().slice(0, 10);
    const v = verifyDealRow({ ...base, dateKey: future }, { nowMs: NOW });
    expect(v.verdict).toBe("REJECTED");
  });
});

describe("runBulkBlockDealsSweep — the rolling 3-day window × 4 legs", () => {
  test("a reachable NSE day writes honest verdict rows; BSE {Table} lands its value", async () => {
    fetchImpl = async (url: string) => {
      if (url === NSE_HOME_URL) return new Response("<html>ok</html>", { status: 200 });
      if (url.startsWith(NSE_BULK_DEALS_URL)) return new Response(nseBulkJson(RECENT_KEY), { status: 200 });
      if (url.startsWith(NSE_BLOCK_DEALS_URL)) return new Response("[]", { status: 200 });
      if (url.startsWith(BSE_BULK_DEALS_URL)) return new Response(bseBulkJson(RECENT_KEY), { status: 200 });
      if (url.startsWith(BSE_BLOCK_DEALS_URL)) return new Response("[]", { status: 200 });
      return new Response("", { status: 403 });
    };

    const res = await runBulkBlockDealsSweep({ force: true });
    expect(res.ok).toBe(true);
    expect(res.days).toBe(3);
    expect(res.fetched).toBe(12);
    expect(res.written).toBeGreaterThan(0);
    expect(res.blockedDays).toBe(0);

    expect(res.verdicts.verified + res.verdicts.partial + res.verdicts.unverified).toBe(res.parsed - res.rejected);

    const buy = dealRows.find((r) => r.buyerName === "GOLDMAN SACHS SINGAPORE PTE");
    expect(buy).toBeDefined();
    expect(buy!.dealType).toBe("BULK");
    expect(buy!.valueCr).not.toBeNull();
  });

  test("re-sweep → duplicates counted, never re-written (in-process composite-key idempotency)", async () => {
    fetchImpl = async (url: string) => {
      if (url === NSE_HOME_URL) return new Response("<html>ok</html>", { status: 200 });
      if (url.startsWith(NSE_BULK_DEALS_URL)) return new Response(nseBulkJson(RECENT_KEY), { status: 200 });
      if (url.startsWith(BSE_BULK_DEALS_URL)) return new Response(bseBulkJson(RECENT_KEY), { status: 200 });
      return new Response("[]", { status: 200 });
    };
    await runBulkBlockDealsSweep({ force: true });
    const rowsAfterFirst = dealRows.length;
    const res2 = await runBulkBlockDealsSweep({ force: true });
    expect(res2.written).toBe(0);
    expect(res2.duplicates).toBe(res2.parsed);
    expect(dealRows.length).toBe(rowsAfterFirst);
  });

  test("a fully blocked sweep (403 everywhere — the datacenter reality) writes NOTHING and wipes NOTHING", async () => {
    fetchImpl = async () => new Response("", { status: 403 });

    fetchImpl = async (url: string) => {
      if (url === NSE_HOME_URL) return new Response("<html>ok</html>", { status: 200 });
      if (url.startsWith(NSE_BULK_DEALS_URL)) return new Response(nseBulkJson(RECENT_KEY), { status: 200 });
      return new Response("[]", { status: 200 });
    };
    await runBulkBlockDealsSweep({ force: true });
    const rowsBefore = dealRows.length;
    expect(rowsBefore).toBeGreaterThan(0);

    fetchImpl = async () => new Response("", { status: 403 });
    const res = await runBulkBlockDealsSweep({ force: true });
    expect(res.ok).toBe(true);
    expect(res.written).toBe(0);
    expect(res.blockedDays).toBe(3);
    expect(res.legs.every((l) => !l.ok)).toBe(true);
    expect(res.legs[0]!.note).toContain("Akamai");
    expect(dealRows.length).toBe(rowsBefore);
  });

  test("non-force re-sweeps are rate-limited (the 20-min floor)", async () => {
    fetchImpl = async () => new Response("[]", { status: 200 });
    await runBulkBlockDealsSweep({ force: true });
    expect(getLastBulkBlockSweepMs()).toBeGreaterThan(0);
    const res = await runBulkBlockDealsSweep();
    expect(res.error).toContain("rate-limited");
  });
});

describe("bulkBlockDealsAutoTick — the 20:15 IST slot + gating", () => {

  function atUtc(h: number, m: number): number {
    const d = new Date();
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), h, m, 0);
  }

  function armTheTick(): void {
    (globalThis as unknown as Record<string, unknown>).__ccBulkDealsSweep = {
      sweepInFlight: null,
      lastSweepAtMs: 0,
      timer: null,
      armed: true,
      lastSlotKey: null,
      lastAutoSweepAtMs: null,
    };
  }

  test("armed + AUTO-FETCH OFF (the owner's standing order) → no run, zero network", async () => {
    armTheTick();
    autoFetchOn = false;
    const out = await bulkBlockDealsAutoTick(atUtc(14, 45));
    expect(out.ran).toBe(false);
    expect(fetchLog).toHaveLength(0);
  });

  test("not armed → no run (the orchestrator's instrumentation is the only armer)", async () => {
    autoFetchOn = true;
    const out = await bulkBlockDealsAutoTick(atUtc(14, 45));
    expect(out.ran).toBe(false);
  });

  test("ON + armed + inside the slot → the sweep runs; the slot key is consumed (second tick same slot is a no-op)", async () => {
    armTheTick();
    autoFetchOn = true;
    fetchImpl = async (url: string) => {
      if (url === NSE_HOME_URL) return new Response("<html>ok</html>", { status: 200 });
      if (url.startsWith(NSE_BULK_DEALS_URL)) return new Response(nseBulkJson(RECENT_KEY), { status: 200 });
      return new Response("[]", { status: 200 });
    };
    const out1 = await bulkBlockDealsAutoTick(atUtc(14, 45));
    expect(out1.ran).toBe(true);
    expect(dealRows.length).toBeGreaterThan(0);

    const fetchesAfterFirst = fetchLog.length;
    const out2 = await bulkBlockDealsAutoTick(atUtc(15, 0));
    expect(out2.ran).toBe(false);
    expect(fetchLog.length).toBe(fetchesAfterFirst);
  });

  test("OUTSIDE the 4-hour slot window → no run", async () => {
    armTheTick();
    autoFetchOn = true;
    const out = await bulkBlockDealsAutoTick(atUtc(3, 0));
    expect(out.ran).toBe(false);
    expect(fetchLog).toHaveLength(0);
  });
});
