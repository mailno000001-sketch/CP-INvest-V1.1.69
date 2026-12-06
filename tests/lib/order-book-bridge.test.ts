import { beforeEach, describe, expect, mock, test } from "bun:test";
import {
  fyOfDateKey,
  classifyCustomerType,
  classifyOrderType,
  roundExecutionMonthsHalfAwayFromZero,
} from "../../src/lib/market-data/order-tracker";

describe("fyOfDateKey — Indian FY mapping (Apr 1 → next March)", () => {
  test("Apr 1 starts the NEXT fiscal year", () => {
    expect(fyOfDateKey("2024-04-01")).toEqual({ year: 2025, fiscalYear: "FY2025" });
  });
  test("Dec 31 still belongs to the FY ending next March", () => {
    expect(fyOfDateKey("2024-12-31")).toEqual({ year: 2025, fiscalYear: "FY2025" });
  });
  test("a mid-year date belongs to the FY ending next March", () => {
    expect(fyOfDateKey("2024-08-15")).toEqual({ year: 2025, fiscalYear: "FY2025" });
  });
  test("Jan 1 belongs to the FY ending THAT March", () => {
    expect(fyOfDateKey("2025-01-01")).toEqual({ year: 2025, fiscalYear: "FY2025" });
  });
  test("Feb / Mar dates belong to the FY ending THAT March", () => {
    expect(fyOfDateKey("2024-02-29")).toEqual({ year: 2024, fiscalYear: "FY2024" });
    expect(fyOfDateKey("2024-03-31")).toEqual({ year: 2024, fiscalYear: "FY2024" });
  });
  test("FY rollover: Mar 31 → Apr 1 crosses the boundary", () => {
    expect(fyOfDateKey("2025-03-31").fiscalYear).toBe("FY2025");
    expect(fyOfDateKey("2025-04-01").fiscalYear).toBe("FY2026");
    expect(fyOfDateKey("2025-03-31").year).toBe(2025);
    expect(fyOfDateKey("2025-04-01").year).toBe(2026);
  });
});

describe("classifyCustomerType — government → PSU → export → private", () => {
  test("ministry / department / government → government", () => {
    expect(classifyCustomerType("Ministry of Defence", "wins order")).toBe("government");
    expect(classifyCustomerType("Department of Telecommunications", "bags order")).toBe("government");
    expect(classifyCustomerType("Government of Kerala", "order worth ₹100 crore")).toBe("government");
  });
  test("Indian Railways → government (a GoI department, not a PSU)", () => {
    expect(classifyCustomerType("Indian Railways", "wins work order")).toBe("government");
  });
  test("government keywords found in the TITLE classify too (clientName null)", () => {
    expect(classifyCustomerType(null, "bags order from Indian Railways worth ₹500 crore")).toBe("government");
    expect(classifyCustomerType(null, "wins order from the state electricity department")).toBe("government");
  });
  test("PSU markers → PSU", () => {
    expect(classifyCustomerType("Rail Vikas Nigam", "wins order")).toBe("PSU");
    expect(classifyCustomerType("National Highways Authority of India", "order")).toBe("PSU");
    expect(classifyCustomerType(null, "navratna PSU bags order")).toBe("PSU");
    expect(classifyCustomerType("Bihar State Electricity Board", "order")).toBe("PSU");
  });
  test("export / international markers → export", () => {
    expect(classifyCustomerType(null, "wins export order from Europe")).toBe("export");
    expect(classifyCustomerType("Acme Middle East FZE", "order")).toBe("export");
    expect(classifyCustomerType(null, "overseas order from Singapore client")).toBe("export");
  });
  test("no markers → private (the honest default)", () => {
    expect(classifyCustomerType("Bosch", "wins order worth ₹250 crore")).toBe("private");
    expect(classifyCustomerType(null, "bags order worth ₹500 crore")).toBe("private");
  });
  test("a plain PSU name without markers honestly falls to private (documented limitation)", () => {
    expect(classifyCustomerType("Bharat Electronics", "wins order")).toBe("private");
  });
});

describe("classifyOrderType — EPC / turnkey vs Maintenance vs Supply contract", () => {
  test("EPC and turnkey wording → EPC / turnkey", () => {
    expect(classifyOrderType("wins ₹1,200 crore EPC contract")).toBe("EPC / turnkey");
    expect(classifyOrderType("bags turnkey project order")).toBe("EPC / turnkey");
    expect(classifyOrderType("engineering, procurement and construction order")).toBe("EPC / turnkey");
  });
  test("maintenance / AMC / service-contract wording → Maintenance", () => {
    expect(classifyOrderType("wins annual maintenance contract")).toBe("Maintenance");
    expect(classifyOrderType("secures AMC order worth ₹50 crore")).toBe("Maintenance");
    expect(classifyOrderType("bags service contract from client")).toBe("Maintenance");
    expect(classifyOrderType("maintenance order for signalling system")).toBe("Maintenance");
  });
  test("anything else → the honest Supply contract default", () => {
    expect(classifyOrderType("wins ₹250 crore supply order")).toBe("Supply contract");
    expect(classifyOrderType("bags order worth ₹500 crore")).toBe("Supply contract");
  });
});

describe("roundExecutionMonthsHalfAwayFromZero — Float? → Int?", () => {
  test("integer-valued months pass through", () => {
    expect(roundExecutionMonthsHalfAwayFromZero(18)).toBe(18);
    expect(roundExecutionMonthsHalfAwayFromZero(30)).toBe(30);
  });
  test("halves round AWAY FROM ZERO (never banker's rounding)", () => {
    expect(roundExecutionMonthsHalfAwayFromZero(17.5)).toBe(18);
    expect(roundExecutionMonthsHalfAwayFromZero(2.5)).toBe(3);
    expect(roundExecutionMonthsHalfAwayFromZero(-2.5)).toBe(-3);
  });
  test("null / non-finite stays null (an undisclosed period is never guessed)", () => {
    expect(roundExecutionMonthsHalfAwayFromZero(null)).toBeNull();
    expect(roundExecutionMonthsHalfAwayFromZero(Number.NaN)).toBeNull();
  });
});

interface BridgeWinRow {
  id: string;
  ticker: string | null;
  companyName: string;
  dateKey: string;
  occurredAt: Date;
  valueCr: number | null;
  clientName: string | null;
  title: string;
  executionMonths: number | null;
  dueDateKey: string | null;
  [k: string]: unknown;
}

const winRows: BridgeWinRow[] = [];
const companyRows: Array<{ id: string; ticker: string; name: string }> = [];
const companyOrderRows: Array<Record<string, unknown>> = [];
const obYearRows: Array<Record<string, unknown>> = [];

const db = {
  orderWin: {

    findMany: async (args?: { where?: Record<string, unknown>; orderBy?: unknown }) => {
      const where = (args?.where ?? {}) as Record<string, unknown>;
      let rows = [...winRows] as Array<Record<string, unknown>>;
      if (where.ticker && typeof where.ticker === "object") {
        const { not } = where.ticker as { not?: string | null };
        if (not === null) rows = rows.filter((r) => r.ticker != null);
      }
      return rows as BridgeWinRow[];
    },
  },
  company: {

    findUnique: async ({ where }: { where: { ticker: string } }) =>
      companyRows.find((c) => c.ticker === where.ticker) ?? null,
  },
  companyOrder: {

    findFirst: async ({ where }: { where: { sourceRef?: string } }) =>
      companyOrderRows.find((r) => r.sourceRef === where.sourceRef) ?? null,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const row = { ...data, id: `co-${companyOrderRows.length + 1}` };
      companyOrderRows.push(row);
      return row;
    },

    findMany: async (args?: { select?: unknown }) => {
      const select = (args?.select ?? {}) as Record<string, true>;
      return companyOrderRows.map((r) =>
        Object.keys(select).length > 0 ? Object.fromEntries(Object.entries(r).filter(([k]) => k in select)) : { ...r },
      );
    },
  },
  orderBookYear: {

    upsert: async (args: {
      where: { companyId_year: { companyId: string; year: number } };
      create: Record<string, unknown>;
      update: Record<string, unknown>;
    }) => {
      const { companyId, year } = args.where.companyId_year;
      const existing = obYearRows.find((r) => r.companyId === companyId && r.year === year);
      if (existing) {
        Object.assign(existing, args.update);
        return existing;
      }
      const row = { ...args.create, id: `oby-${obYearRows.length + 1}` };
      obYearRows.push(row);
      return row;
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const SERVICE_PATH = require.resolve("../../src/lib/market-data/order-tracker");
if (require.cache[SERVICE_PATH]) delete require.cache[SERVICE_PATH];

const { bridgeOrderWinsToCompanyOrders, rebuildOrderBookIntakeYears } = (await import(
  SERVICE_PATH + "?iso=order-book-bridge-test"
)) as typeof import("../../src/lib/market-data/order-tracker");

beforeEach(() => {
  winRows.length = 0;
  companyRows.length = 0;
  companyOrderRows.length = 0;
  obYearRows.length = 0;
});

describe("bridgeOrderWinsToCompanyOrders — one CompanyOrder per resolved+valued win", () => {
  test("writes exactly one row per win with the full field mapping", async () => {
    companyRows.push({ id: "company-hal", ticker: "HAL", name: "Hindustan Aeronautics" });
    winRows.push({
      id: "win-1",
      ticker: "HAL",
      companyName: "Hindustan Aeronautics",
      dateKey: "2026-02-10",
      occurredAt: new Date("2026-02-10T05:00:00Z"),
      valueCr: 1200,
      clientName: "  Ministry of Defence  ",
      title: "HAL bags ₹1,200 crore order from Ministry of Defence",
      executionMonths: 17.5,
      dueDateKey: "2027-07-10",
    });
    const res = await bridgeOrderWinsToCompanyOrders();
    expect(res).toEqual({
      resolved: 1,
      written: 1,
      skippedExisting: 0,
      skippedUnresolved: 0,
      skippedNoValue: 0,
      error: null,
    });
    expect(companyOrderRows).toHaveLength(1);
    const row = companyOrderRows[0];
    expect(row.companyId).toBe("company-hal");
    expect(row.announcedOn).toBe("2026-02-10");
    expect(row.orderValueCr).toBe(1200);
    expect(row.customer).toBe("Ministry of Defence");
    expect(row.customerType).toBe("government");
    expect(row.orderType).toBe("Supply contract");
    expect(row.executionMonths).toBe(18);
    expect(row.expectedCompletion).toBe("2027-07-10");
    expect(row.source).toBe("order-tracker bridge");
    expect(row.sourceRef).toBe("orderwin:win-1");
    expect(row.note).toBe("HAL bags ₹1,200 crore order from Ministry of Defence");
    expect(row.flaggedEstimate).toBe(false);
  });

  test("an unnamed client becomes 'Undisclosed' (never a fabricated name)", async () => {
    companyRows.push({ id: "company-ircon", ticker: "IRCON", name: "Ircon International" });
    winRows.push({
      id: "win-2",
      ticker: "IRCON",
      companyName: "Ircon International",
      dateKey: "2026-03-02",
      occurredAt: new Date("2026-03-02T05:00:00Z"),
      valueCr: 400,
      clientName: null,
      title: "Ircon wins ₹400 crore EPC contract",
      executionMonths: null,
      dueDateKey: null,
    });
    const res = await bridgeOrderWinsToCompanyOrders();
    expect(res.written).toBe(1);
    expect(companyOrderRows[0].customer).toBe("Undisclosed");
    expect(companyOrderRows[0].customerType).toBe("private");
    expect(companyOrderRows[0].orderType).toBe("EPC / turnkey");
    expect(companyOrderRows[0].executionMonths).toBeNull();
    expect(companyOrderRows[0].expectedCompletion).toBeNull();
  });

  test("unresolved tickers and valueless wins are HONEST SKIPS (never guessed, never written)", async () => {
    companyRows.push({ id: "company-hal", ticker: "HAL", name: "Hindustan Aeronautics" });
    winRows.push(
      {
        id: "win-ok", ticker: "HAL", companyName: "HAL", dateKey: "2026-01-05",
        occurredAt: new Date("2026-01-05T05:00:00Z"), valueCr: 100, clientName: null,
        title: "HAL wins ₹100 crore order", executionMonths: null, dueDateKey: null,
      },
      {
        id: "win-no-company", ticker: "NOTLISTED", companyName: "Some Unlisted Co", dateKey: "2026-01-06",
        occurredAt: new Date("2026-01-06T05:00:00Z"), valueCr: 200, clientName: null,
        title: "Some Unlisted Co wins ₹200 crore order", executionMonths: null, dueDateKey: null,
      },
      {
        id: "win-no-value", ticker: "HAL", companyName: "HAL", dateKey: "2026-01-07",
        occurredAt: new Date("2026-01-07T05:00:00Z"), valueCr: null, clientName: null,
        title: "HAL wins order (value undisclosed)", executionMonths: null, dueDateKey: null,
      },
      {
        id: "win-zero-value", ticker: "HAL", companyName: "HAL", dateKey: "2026-01-08",
        occurredAt: new Date("2026-01-08T05:00:00Z"), valueCr: 0, clientName: null,
        title: "HAL wins ₹0 crore order", executionMonths: null, dueDateKey: null,
      },
      {
        id: "win-null-ticker", ticker: null, companyName: "Cable manufacturer", dateKey: "2026-01-09",
        occurredAt: new Date("2026-01-09T05:00:00Z"), valueCr: 300, clientName: null,
        title: "Cable manufacturer bags ₹300 crore order", executionMonths: null, dueDateKey: null,
      },
    );
    const res = await bridgeOrderWinsToCompanyOrders();
    expect(res.written).toBe(1);
    expect(res.resolved).toBe(1);
    expect(res.skippedUnresolved).toBe(1);
    expect(res.skippedNoValue).toBe(2);
    expect(res.error).toBeNull();

    expect(companyOrderRows).toHaveLength(1);
    expect(companyOrderRows[0].sourceRef).toBe("orderwin:win-ok");
  });

  test("DEDUPE-IDEMPOTENCE: a second run skips every already-bridged win as existing", async () => {
    companyRows.push({ id: "company-hal", ticker: "HAL", name: "Hindustan Aeronautics" });
    winRows.push(
      {
        id: "win-a", ticker: "HAL", companyName: "HAL", dateKey: "2026-01-05",
        occurredAt: new Date("2026-01-05T05:00:00Z"), valueCr: 100, clientName: null,
        title: "HAL wins ₹100 crore order", executionMonths: null, dueDateKey: null,
      },
      {
        id: "win-b", ticker: "HAL", companyName: "HAL", dateKey: "2026-01-06",
        occurredAt: new Date("2026-01-06T05:00:00Z"), valueCr: 200, clientName: null,
        title: "HAL wins ₹200 crore order", executionMonths: null, dueDateKey: null,
      },
    );
    const first = await bridgeOrderWinsToCompanyOrders();
    expect(first.written).toBe(2);
    expect(first.skippedExisting).toBe(0);
    expect(first.resolved).toBe(2);
    const second = await bridgeOrderWinsToCompanyOrders();
    expect(second.written).toBe(0);
    expect(second.skippedExisting).toBe(2);
    expect(second.resolved).toBe(2);
    expect(second.error).toBeNull();
    expect(companyOrderRows).toHaveLength(2);
  });
});

describe("rebuildOrderBookIntakeYears — news-announced intake per Indian FY", () => {
  test("orders across the FY boundary land in the correct FYs (Mar 31 vs Apr 1)", async () => {
    companyOrderRows.push(
      { id: "co-1", companyId: "company-hal", announcedOn: "2024-03-31", orderValueCr: 100 },
      { id: "co-2", companyId: "company-hal", announcedOn: "2024-04-01", orderValueCr: 200 },
      { id: "co-3", companyId: "company-hal", announcedOn: "2024-09-15", orderValueCr: 300 },
      { id: "co-4", companyId: "company-hal", announcedOn: "2025-01-10", orderValueCr: 50 },

      { id: "co-5", companyId: "company-bel", announcedOn: "2024-11-01", orderValueCr: 75 },
    );
    const res = await rebuildOrderBookIntakeYears();
    expect(res).toEqual({ companies: 2, yearsUpserted: 3, error: null });
    const fy2024 = obYearRows.find((r) => r.companyId === "company-hal" && r.year === 2024);
    const fy2025 = obYearRows.find((r) => r.companyId === "company-hal" && r.year === 2025);
    const belFy2025 = obYearRows.find((r) => r.companyId === "company-bel" && r.year === 2025);
    expect(fy2024).toBeDefined();
    expect(fy2024!.orderIntakeCr).toBe(100);
    expect(fy2024!.fiscalYear).toBe("FY2024");
    expect(fy2025).toBeDefined();
    expect(fy2025!.orderIntakeCr).toBe(550);
    expect(fy2025!.fiscalYear).toBe("FY2025");
    expect(belFy2025!.orderIntakeCr).toBe(75);

    expect(fy2024!.orderBookCr).toBeNull();
    expect(fy2025!.orderBookCr).toBeNull();
    expect(fy2025!.source).toBe("order-tracker bridge (news-announced intake)");
  });

  test("conflict update NEVER touches a disclosed orderBookCr (levels are sacred) and never deletes", async () => {
    companyOrderRows.push(

      { id: "co-1", companyId: "company-bdl", announcedOn: "2023-06-01", orderValueCr: 250 },
      { id: "co-2", companyId: "company-bdl", announcedOn: "2025-02-01", orderValueCr: 120 },
    );

    obYearRows.push({
      id: "oby-seed",
      companyId: "company-bdl",
      year: 2024,
      fiscalYear: "FY2024",
      orderBookCr: 23000,
      orderIntakeCr: 12000,
      source: "Investor presentation (order-book disclosure)",
    });
    const res = await rebuildOrderBookIntakeYears();
    expect(res.companies).toBe(1);
    expect(res.yearsUpserted).toBe(2);
    const fy2024 = obYearRows.find((r) => r.companyId === "company-bdl" && r.year === 2024)!;
    expect(fy2024.orderBookCr).toBe(23000);
    expect(fy2024.source).toBe("Investor presentation (order-book disclosure)");
    expect(fy2024.fiscalYear).toBe("FY2024");
    expect(fy2024.orderIntakeCr).toBe(250);
    const fy2025 = obYearRows.find((r) => r.companyId === "company-bdl" && r.year === 2025)!;
    expect(fy2025.orderBookCr).toBeNull();
    expect(fy2025.orderIntakeCr).toBe(120);
    expect(obYearRows).toHaveLength(2);
  });

  test("an empty CompanyOrder table is an honest no-op", async () => {
    const res = await rebuildOrderBookIntakeYears();
    expect(res).toEqual({ companies: 0, yearsUpserted: 0, error: null });
    expect(obYearRows).toHaveLength(0);
  });
});
