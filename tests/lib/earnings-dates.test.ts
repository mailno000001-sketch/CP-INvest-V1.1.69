import { beforeEach, describe, expect, mock, test } from "bun:test";

interface QRow {
  id: string;
  ticker: string;
  fy: number;
  quarter: number;
  periodLabel: string;
  periodEndKey: string;
  announcementDate: Date | null;
}
interface ARow {
  ticker: string;
  dateKey: string;
  title: string;
  category: string;
}
interface CRow {
  ticker: string;
  name: string;
  nextResultsDate: Date | null;
}
interface ERow {
  ticker: string;
  expectedDate: Date;
  quarterLabel: string | null;
  confirmed: boolean;
}

let qRows: QRow[] = [];
let aRows: ARow[] = [];
let cRows: CRow[] = [];
let eRows: ERow[] = [];

const db = {
  quarterlyResult: {
    findMany: async ({ where: _where }: { where: { announcementDate: null } }) =>
      qRows.filter((q) => q.announcementDate === null),
    update: async ({ where, data }: { where: { id: string }; data: { announcementDate: Date } }) => {
      const row = qRows.find((q) => q.id === where.id);
      if (row) row.announcementDate = data.announcementDate;
      return row;
    },
  },
  announcement: {
    findMany: async ({ where }: { where: { ticker: { in: string[] } } }) =>
      aRows.filter((a) => where.ticker.in.includes(a.ticker)),
  },
  company: {
    findMany: async () => cRows,
  },
  earningsDate: {
    findMany: async () => eRows,
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const ED_PATH = require.resolve("../../src/lib/market-data/earnings-dates");
const {
  matchesResultsAnnouncement,
  linkQuarterAnnouncementDates,
  getUpcomingEarnings,
  detectUpcomingEarningsAlert,
  ANNOUNCEMENT_LINK_WINDOW_DAYS,
} = (await import(ED_PATH + "?iso=earnings-dates-test")) as typeof import("../../src/lib/market-data/earnings-dates");

const DAY_MS = 86_400_000;

const istToday = (offsetDays = 0): string =>
  new Date(Date.now() + 5.5 * 3600_000 + offsetDays * DAY_MS).toISOString().slice(0, 10);

const dtFrom = (offsetDays: number): Date => new Date(`${istToday(offsetDays)}T00:00:00Z`);

let idSeq = 0;
const qrow = (ticker: string, periodEndKey: string, fy: number, quarter: number): QRow => ({
  id: `q${idSeq++}`,
  ticker,
  fy,
  quarter,
  periodLabel: `${periodEndKey.slice(5, 7)}/${periodEndKey.slice(2, 4)}`,
  periodEndKey,
  announcementDate: null,
});

beforeEach(() => {
  qRows = [];
  aRows = [];
  cRows = [];
  eRows = [];
  idSeq = 0;
});

describe("matchesResultsAnnouncement — the results keyword list", () => {
  test("results titles match", () => {
    expect(matchesResultsAnnouncement("Board Meeting Outcome – Financial Results for the quarter ended June 30, 2025")).toBe(true);
    expect(matchesResultsAnnouncement("Outcome of Board Meeting - Unaudited Financial Results Q1 FY26")).toBe(true);
    expect(matchesResultsAnnouncement("Results of Board Meeting held on 12th July, 2025")).toBe(true);
    expect(matchesResultsAnnouncement("Quarterly Results - Sep 2025")).toBe(true);
    expect(matchesResultsAnnouncement("Q2 FY25 results announcement")).toBe(true);
    expect(matchesResultsAnnouncement("Audited Results for the year ended March 31, 2025")).toBe(true);
    expect(matchesResultsAnnouncement("Half-yearly results September 2025")).toBe(true);
  });

  test("non-results titles never match (no false links)", () => {
    expect(matchesResultsAnnouncement("Order Win - bags ₹185 crore order from Ministry of Defence")).toBe(false);
    expect(matchesResultsAnnouncement("Outcome of Board Meeting - Buyback of shares")).toBe(false);
    expect(matchesResultsAnnouncement("Result of Postal Ballot")).toBe(false);
    expect(matchesResultsAnnouncement("Dividend Declaration - ₹12 per share")).toBe(false);
    expect(matchesResultsAnnouncement("New Plant Commissioned at Gujarat")).toBe(false);
    expect(matchesResultsAnnouncement("")).toBe(false);
    expect(matchesResultsAnnouncement(null)).toBe(false);
    expect(matchesResultsAnnouncement(undefined)).toBe(false);
  });
});

describe("linkQuarterAnnouncementDates — announcement → quarter linking", () => {
  test("links a matching announcement 0–45 days AFTER the quarter end (earliest wins)", async () => {

    qRows = [qrow("TESTCO", "2025-06-30", 2026, 1)];
    aRows = [
      { ticker: "TESTCO", dateKey: "2025-07-25", title: "Outcome of Board Meeting - Financial Results", category: "result" },
      { ticker: "TESTCO", dateKey: "2025-07-12", title: "Unaudited Financial Results for Q1 FY26", category: "result" },
    ];
    const r = await linkQuarterAnnouncementDates();
    expect(r.linked).toBe(1);
    expect(r.scanned).toBe(1);
    expect(qRows[0]!.announcementDate).toEqual(new Date("2025-07-12T00:00:00Z"));
  });

  test("the window is [quarter end, +45 days]: before the quarter end and 46+ days after never link", async () => {
    qRows = [
      qrow("EARLY", "2025-06-30", 2026, 1),
      qrow("LATE", "2025-06-30", 2026, 1),
    ];
    aRows = [

      { ticker: "EARLY", dateKey: "2025-05-20", title: "Financial Results for Q4 FY25", category: "result" },

      { ticker: "LATE", dateKey: "2025-08-15", title: "Financial Results for Q1 FY26", category: "result" },
    ];
    const r = await linkQuarterAnnouncementDates();
    expect(r.linked).toBe(0);
    expect(qRows[0]!.announcementDate).toBeNull();
    expect(qRows[1]!.announcementDate).toBeNull();

    qRows = [qrow("EDGE0", "2025-06-30", 2026, 1), qrow("EDGE45", "2025-06-30", 2026, 1)];
    aRows = [
      { ticker: "EDGE0", dateKey: "2025-06-30", title: "Financial Results", category: "result" },
      { ticker: "EDGE45", dateKey: "2025-08-14", title: "Financial Results", category: "result" },
    ];
    const r2 = await linkQuarterAnnouncementDates();
    expect(r2.linked).toBe(2);
    expect(ANNOUNCEMENT_LINK_WINDOW_DAYS).toBe(45);
  });

  test("an announcement is NEVER linked to a quarter it cannot belong to (windows do not overlap)", async () => {

    qRows = [qrow("TESTCO", "2025-03-31", 2025, 4), qrow("TESTCO", "2025-06-30", 2026, 1)];
    aRows = [{ ticker: "TESTCO", dateKey: "2025-07-12", title: "Unaudited Financial Results for Q1 FY26", category: "result" }];
    const r = await linkQuarterAnnouncementDates();
    expect(r.linked).toBe(1);
    expect(qRows[0]!.announcementDate).toBeNull();
    expect(qRows[1]!.announcementDate).toEqual(new Date("2025-07-12T00:00:00Z"));
  });

  test("non-results announcements never link (the order/buyback guard)", async () => {
    qRows = [qrow("ORDCO", "2025-06-30", 2026, 1)];
    aRows = [
      { ticker: "ORDCO", dateKey: "2025-07-10", title: "Order Win - ₹185 crore defence order", category: "order" },
      { ticker: "ORDCO", dateKey: "2025-07-11", title: "Outcome of Board Meeting - Buyback", category: "corporate-action" },
    ];
    const r = await linkQuarterAnnouncementDates();
    expect(r.linked).toBe(0);
    expect(r.scanned).toBe(1);
    expect(r.notes[0]).toContain("no stored announcement matches");
  });

  test("only null-date quarters are scanned; an existing date is never overwritten (idempotent)", async () => {
    qRows = [{ ...qrow("DONE", "2025-06-30", 2026, 1), announcementDate: new Date("2025-07-01T00:00:00Z") }];
    aRows = [{ ticker: "DONE", dateKey: "2025-07-20", title: "Financial Results", category: "result" }];
    const r = await linkQuarterAnnouncementDates();
    expect(r.scanned).toBe(0);
    expect(r.linked).toBe(0);
    expect(qRows[0]!.announcementDate).toEqual(new Date("2025-07-01T00:00:00Z"));
  });

  test("a second pass is a no-op (all rows now carry dates)", async () => {
    qRows = [qrow("ONCE", "2025-06-30", 2026, 1)];
    aRows = [{ ticker: "ONCE", dateKey: "2025-07-12", title: "Financial Results", category: "result" }];
    await linkQuarterAnnouncementDates();
    const r2 = await linkQuarterAnnouncementDates();
    expect(r2.linked).toBe(0);
    expect(r2.scanned).toBe(0);
    expect(r2.notes[0]).toContain("nothing to link");
  });

  test("announcements for OTHER tickers never link", async () => {
    qRows = [qrow("AAA", "2025-06-30", 2026, 1)];
    aRows = [{ ticker: "BBB", dateKey: "2025-07-12", title: "Financial Results", category: "result" }];
    const r = await linkQuarterAnnouncementDates();
    expect(r.linked).toBe(0);
    expect(qRows[0]!.announcementDate).toBeNull();
  });
});

describe("getUpcomingEarnings — the upcoming-results calendar", () => {
  test("reads Company.nextResultsDate within the window; past and beyond-horizon dates excluded", async () => {
    cRows = [
      { ticker: "INTCOCO", name: "In-Window Co", nextResultsDate: dtFrom(3) },
      { ticker: "PASTCO", name: "Past Co", nextResultsDate: dtFrom(-2) },
      { ticker: "FARCO", name: "Far Co", nextResultsDate: dtFrom(30) },
    ];
    const items = await getUpcomingEarnings(14);
    expect(items).toHaveLength(1);
    expect(items[0]!.ticker).toBe("INTCOCO");
    expect(items[0]!.companyName).toBe("In-Window Co");
    expect(items[0]!.dateKey).toBe(istToday(3));
    expect(items[0]!.daysAway).toBe(3);
    expect(items[0]!.source).toBe("company.nextResultsDate");
    expect(items[0]!.confirmed).toBe(false);
  });

  test("reads EarningsDate rows with quarter labels + confirmed flags, sorted ascending", async () => {
    cRows = [{ ticker: "AAA", name: "A Co", nextResultsDate: null }];
    eRows = [
      { ticker: "BBB", expectedDate: dtFrom(9), quarterLabel: "Q2 FY27", confirmed: true },
      { ticker: "AAA", expectedDate: dtFrom(2), quarterLabel: null, confirmed: false },
    ];
    const items = await getUpcomingEarnings(14);
    expect(items.map((i) => i.ticker)).toEqual(["AAA", "BBB"]);
    expect(items[0]!.source).toBe("earnings-date row");
    expect(items[0]!.companyName).toBe("A Co");
    expect(items[1]!.quarterLabel).toBe("Q2 FY27");
    expect(items[1]!.confirmed).toBe(true);
  });

  test("dedupe per ticker: earliest date wins; a confirmed row beats an unconfirmed one on the SAME date", async () => {
    cRows = [{ ticker: "DUPCO", name: "Dup Co", nextResultsDate: dtFrom(7) }];
    eRows = [
      { ticker: "DUPCO", expectedDate: dtFrom(7), quarterLabel: "Q2 FY27", confirmed: true },
      { ticker: "DUPCO", expectedDate: dtFrom(11), quarterLabel: null, confirmed: false },
    ];
    const items = await getUpcomingEarnings(14);
    expect(items).toHaveLength(1);
    expect(items[0]!.dateKey).toBe(istToday(7));
    expect(items[0]!.source).toBe("earnings-date row");
    expect(items[0]!.confirmed).toBe(true);

    cRows[0]!.nextResultsDate = dtFrom(2);
    const items2 = await getUpcomingEarnings(14);
    expect(items2).toHaveLength(1);
    expect(items2[0]!.dateKey).toBe(istToday(2));
    expect(items2[0]!.source).toBe("company.nextResultsDate");
  });

  test("empty storage → honest empty list (never an error)", async () => {
    expect(await getUpcomingEarnings(14)).toEqual([]);
  });
});

describe("detectUpcomingEarningsAlert — the pure alert filter", () => {
  const mk = (ticker: string, daysAway: number) => ({
    ticker,
    companyName: ticker,
    dateKey: istToday(daysAway),
    daysAway,
    quarterLabel: null,
    confirmed: false,
    source: "company.nextResultsDate" as const,
  });

  test("keeps only rows within the alert horizon (default 7 days), sorted by date", () => {
    const items = [mk("FAR", 12), mk("SOON", 2), mk("TOMORROW", 1), mk("PAST", -1)];
    const alerts = detectUpcomingEarningsAlert(items);
    expect(alerts.map((a) => a.ticker)).toEqual(["TOMORROW", "SOON"]);
    expect(alerts.every((a) => a.daysAway >= 0 && a.daysAway <= 7)).toBe(true);
  });

  test("custom horizon and boundary inclusivity (0 and `days` both alert)", () => {
    const items = [mk("TODAY", 0), mk("EDGE", 3), mk("OUT", 4)];
    const alerts = detectUpcomingEarningsAlert(items, 3);
    expect(alerts.map((a) => a.ticker)).toEqual(["TODAY", "EDGE"]);
    expect(detectUpcomingEarningsAlert(items, 0).map((a) => a.ticker)).toEqual(["TODAY"]);
  });

  test("garbage input → empty (never throws)", () => {
    expect(detectUpcomingEarningsAlert([])).toEqual([]);
    expect(detectUpcomingEarningsAlert(undefined as unknown as [])).toEqual([]);
  });
});
