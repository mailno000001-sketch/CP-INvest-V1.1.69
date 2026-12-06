import { describe, expect, test } from "bun:test";
import {
  extractOrderDateMs,
  ORDER_DATE_MAX_FUTURE_DAYS,
  ORDER_DATE_MAX_PAST_DAYS,
  ORDER_DATE_MAX_FULL_PAST_DAYS,
} from "../../src/lib/engine/order-tracking";

const NOW = Date.UTC(2026, 2, 30);
const DAY = 86_400_000;

describe("extractOrderDateMs — explicit formats (clock 2026-03-30 UTC)", () => {
  test("ISO date inside the title", () => {
    expect(extractOrderDateMs("KVIL bags ₹254 crore order announced on 2026-03-15", NOW)).toBe(Date.UTC(2026, 2, 15));
  });

  test("ISO date is also picked out of a longer timestamp string", () => {
    expect(extractOrderDateMs("filing published 2026-03-18T09:30:00Z", NOW)).toBe(Date.UTC(2026, 2, 18));
  });

  test('"5 January 2026" — day month-name year', () => {
    expect(extractOrderDateMs("Raycon bags order on 5 January 2026", NOW)).toBe(Date.UTC(2026, 0, 5));
  });

  test('"January 5, 2026" — US style month day, year', () => {
    expect(extractOrderDateMs("Order win reported January 5, 2026 by the company", NOW)).toBe(Date.UTC(2026, 0, 5));
  });

  test('"5 Jan 2026" — abbreviated month, day first', () => {
    expect(extractOrderDateMs("5 Jan 2026 — company secures work order", NOW)).toBe(Date.UTC(2026, 0, 5));
  });

  test("ordinal suffixes (5th/1st) are tolerated", () => {
    expect(extractOrderDateMs("order won 5th February 2026 per company update", NOW)).toBe(Date.UTC(2026, 1, 5));
  });

  test('"05.01.2026" — dotted DAY.MONTH.YEAR (Indian convention, day-first)', () => {
    expect(extractOrderDateMs("announcement dated 05.01.2026 on the exchange", NOW)).toBe(Date.UTC(2026, 0, 5));
  });

  test("full month names are case-insensitive with a year present", () => {
    expect(extractOrderDateMs("order wOn oN 12 MARCH 2026 per filing", NOW)).toBe(Date.UTC(2026, 2, 12));
  });
});

describe("extractOrderDateMs — year-less 'Jan 5' (current year assumed)", () => {
  test('"Mar 12" → current year, in window', () => {
    expect(extractOrderDateMs("order update Mar 12: company bags contract", NOW)).toBe(Date.UTC(2026, 2, 12));
  });

  test('"12 Mar" → day-first year-less form', () => {
    expect(extractOrderDateMs("12 Mar order update", NOW)).toBe(Date.UTC(2026, 2, 12));
  });

  test('"Jan 5" lands 84 days in the past → accepted (≤120d)', () => {
    expect(extractOrderDateMs("order won Jan 5, regulator filing follows", NOW)).toBe(Date.UTC(2026, 0, 5));
  });

  test('"Dec 25" of the current year is ~270 days in the FUTURE → rejected (never re-guessed to last year)', () => {
    expect(extractOrderDateMs("order update Dec 25", NOW)).toBeNull();
  });

  test('"Nov 15" of the current year is ~135 days in the PAST → rejected', () => {
    expect(extractOrderDateMs("order update Nov 15", NOW)).toBeNull();
  });

  test('lowercase "may 5" is the English verb, NOT a month → null (case guard)', () => {
    expect(extractOrderDateMs("the order may 5 units of equipment be delayed", NOW)).toBeNull();
  });
});

describe("extractOrderDateMs — rejection bounds (fixed injected clock)", () => {
  test("exactly +45 days in the future → ACCEPTED (boundary is inclusive)", () => {
    expect(ORDER_DATE_MAX_FUTURE_DAYS).toBe(45);
    expect(extractOrderDateMs("due by 2026-05-14", NOW)).toBe(Date.UTC(2026, 4, 14));
  });

  test("+46 days in the future → rejected as noise", () => {
    expect(extractOrderDateMs("due by 2026-05-15", NOW)).toBeNull();
  });

  test("exactly 120 days in the past, FULL date → ACCEPTED (3-year window, boundary far beyond)", () => {
    expect(ORDER_DATE_MAX_PAST_DAYS).toBe(120);
    expect(ORDER_DATE_MAX_FULL_PAST_DAYS).toBe(1095);
    expect(extractOrderDateMs("announced 2025-11-30", NOW)).toBe(Date.UTC(2025, 10, 30));
  });

  test("v1.7.2: a FULL date ~583 days back (the live Marble City false-loss) is accepted", () => {

    expect(extractOrderDateMs("Marble City India receives order worth Rs 10 crore (2024-08-24)", NOW)).toBe(Date.UTC(2024, 7, 24));
  });

  test("v1.7.2: a FULL date exactly 1095 days back → ACCEPTED (boundary is inclusive)", () => {
    const d = NOW - 1095 * DAY;
    expect(extractOrderDateMs(`announced ${new Date(d).toISOString().slice(0, 10)}`, NOW)).toBe(Date.UTC(new Date(d).getUTCFullYear(), new Date(d).getUTCMonth(), new Date(d).getUTCDate()));
  });

  test("v1.7.2: a FULL date 1096+ days back → rejected (outside the 3-year order-history window)", () => {
    const d = NOW - 1096 * DAY;
    expect(extractOrderDateMs(`announced ${new Date(d).toISOString().slice(0, 10)}`, NOW)).toBeNull();
  });

  test("year-less forms KEEP the tight leash: 'Nov 15' (~135d past, current year assumed) → null", () => {
    expect(extractOrderDateMs("order update Nov 15", NOW)).toBeNull();
  });

  test("an ancient date ('founded 1990-05-04') never becomes an order date", () => {
    expect(extractOrderDateMs("Company founded 1990-05-04 bags ₹120 crore order", NOW)).toBeNull();
  });

  test("when ALL explicit dates are out of the 3-year window, the year is never re-guessed", () => {

    expect(extractOrderDateMs("order won on 5 January 2021, company says", NOW)).toBeNull();
  });

  test("v1.7.2: an explicit full date ~449 days back IS accepted (in the 3-year window)", () => {

    expect(extractOrderDateMs("order won on 5 January 2025, company says", NOW)).toBe(Date.UTC(2025, 0, 5));
  });

  test("multiple dates: out-of-window noise is skipped, the in-window date wins", () => {
    const text = "founded 1990-04-01, the company won the order on 2026-03-22";
    expect(extractOrderDateMs(text, NOW)).toBe(Date.UTC(2026, 2, 22));
  });

  test("a full date beats a year-less fragment in the same text", () => {
    const text = "Order update Jan 15: KEC bags order, filing dated 2026-03-20";
    expect(extractOrderDateMs(text, NOW)).toBe(Date.UTC(2026, 2, 20));
  });
});

describe("extractOrderDateMs — calendar honesty", () => {
  test("invalid calendar dates round-trip to null (Feb 30 does not exist)", () => {
    expect(extractOrderDateMs("order dated 30 February 2026", NOW)).toBeNull();
    expect(extractOrderDateMs("order dated 2026-02-30", NOW)).toBeNull();
  });

  test("'sept' 4-letter abbreviation parses (with its own fixed clock)", () => {
    const septNow = Date.UTC(2026, 8, 30);
    expect(extractOrderDateMs("order won 5 Sept 2026", septNow)).toBe(Date.UTC(2026, 8, 5));
    expect(extractOrderDateMs("September 5, 2026 order win", septNow)).toBe(Date.UTC(2026, 8, 5));
  });

  test("month+year alone ('May 2026') is NOT a date — no day, no guess", () => {
    expect(extractOrderDateMs("expansion planned May 2026", NOW)).toBeNull();
  });
});

describe("extractOrderDateMs — null-honesty on no date / garbage", () => {
  test("a plain order-win headline with no date → null (never 'now')", () => {
    expect(extractOrderDateMs("KPIT Technologies bags ₹250 crore order from Bosch", NOW)).toBeNull();
  });

  test("bare numbers, versions and junk never parse", () => {
    expect(extractOrderDateMs("₹1,200 crore order", NOW)).toBeNull();
    expect(extractOrderDateMs("v2.0.1 release notes", NOW)).toBeNull();
    expect(extractOrderDateMs("2026", NOW)).toBeNull();
    expect(extractOrderDateMs("Q3 FY26 results", NOW)).toBeNull();
  });

  test("empty / whitespace text → null", () => {
    expect(extractOrderDateMs("", NOW)).toBeNull();
    expect(extractOrderDateMs("   ", NOW)).toBeNull();
  });

  test("the returned ms is always UTC midnight of the parsed calendar day", () => {
    const ms = extractOrderDateMs("announced 2026-03-15", NOW);
    expect(ms).toBe(Date.UTC(2026, 2, 15));
    const d = new Date(ms as number);
    expect(d.getUTCHours()).toBe(0);
    expect(d.getUTCMinutes()).toBe(0);
    expect(d.getUTCSeconds()).toBe(0);
  });

  test("extraction is stable across the IST day boundary (UTC clock only)", () => {

    const text = "order won on 2026-03-16 per exchange filing";
    expect(extractOrderDateMs(text, NOW)).toBe(extractOrderDateMs(text, NOW - 18 * 3600_000));
  });
});
