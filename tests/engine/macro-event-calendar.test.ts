import { describe, expect, test } from "bun:test";
import {
  macroEventCalendar,
  MACRO_MPC_DATED_ENTRIES,
  CPI_TYPICAL_DAY,
  IIP_TYPICAL_DAY,
  GDP_TYPICAL_END_MONTHS,
} from "../../src/lib/engine/macro-event-calendar";

describe("macroEventCalendar — the recurring conventions (hand-derived)", () => {
  test("mid-month as-of (2026-11-15): the 12th has passed → CPI/IIP surface at the NEXT month's 12th (2026-12-12, 27 days away)", () => {
    const r = macroEventCalendar("2026-11-15");

    const cpi = r.upcoming.find((e) => e.kind === "CPI");
    const iip = r.upcoming.find((e) => e.kind === "IIP");
    expect(cpi?.dateKey).toBe("2026-12-12");
    expect(cpi?.daysAway).toBe(27);
    expect(iip?.dateKey).toBe("2026-12-12");

    const gdp = r.upcoming.find((e) => e.kind === "GDP");
    expect(gdp?.dateKey).toBe("2026-11-30");
    expect(gdp?.daysAway).toBe(15);

    expect(r.next?.dateKey).toBe("2026-11-30");
    expect(r.next?.kind).toBe("GDP");
  });

  test("early-month as-of (2026-12-01): the 12th is still AHEAD → CPI/IIP surface THIS month (11 days away); GDP rolls to the NEXT quarter-end month", () => {
    const r = macroEventCalendar("2026-12-01");
    const cpi = r.upcoming.find((e) => e.kind === "CPI");
    expect(cpi?.dateKey).toBe("2026-12-12");
    expect(cpi?.daysAway).toBe(11);

    const gdp = r.upcoming.find((e) => e.kind === "GDP");
    expect(gdp?.dateKey).toBe("2027-02-28");

    expect(gdp?.daysAway).toBe(89);
    expect(r.next?.dateKey).toBe("2026-12-12");
    expect(r.next?.kind).toBe("CPI");
  });

  test("the 12th ITSELF: daysAway 0 (today); the NEXT month's copies stay in the list, the past never surfaces", () => {
    const r = macroEventCalendar("2026-12-12");
    const cpi = r.upcoming.find((e) => e.kind === "CPI");
    expect(cpi?.daysAway).toBe(0);
    expect(cpi?.dateKey).toBe("2026-12-12");

    for (const e of r.upcoming) expect(e.daysAway).toBeGreaterThanOrEqual(0);
  });

  test("February's GDP end honours the leap year (2027-02-28 vs a leap 2028-02-29)", () => {
    const r = macroEventCalendar("2028-01-05");
    const gdp = r.upcoming.find((e) => e.kind === "GDP");
    expect(gdp?.dateKey).toBe("2028-02-29");
    const r2 = macroEventCalendar("2027-01-05");
    expect(r2.upcoming.find((e) => e.kind === "GDP")?.dateKey).toBe("2027-02-28");
  });

  test("every label carries its basis; the note names the conventions AND the empty MPC list honestly", () => {
    const r = macroEventCalendar("2026-11-15");
    for (const e of r.upcoming) expect(e.label).toMatch(/typically|owner-typed/);
    expect(r.note).toContain("typically the 12th");
    expect(r.note).toContain("MPC list is EMPTY");
    expect(MACRO_MPC_DATED_ENTRIES.length).toBe(0);
  });

  test("the exported convention constants are the documented ones (12 · 12 · Feb/May/Aug/Nov)", () => {
    expect(CPI_TYPICAL_DAY).toBe(12);
    expect(IIP_TYPICAL_DAY).toBe(12);
    expect([...GDP_TYPICAL_END_MONTHS]).toEqual([2, 5, 8, 11]);
  });

  test("a malformed as-of abstains with the reason — never a guessed event", () => {
    const r = macroEventCalendar("not-a-date");
    expect(r.next).toBeNull();
    expect(r.upcoming).toHaveLength(0);
    expect(r.note).toContain("malformed");
  });

  test("the upcoming list is date-ordered and capped at 6 entries; the next is its head", () => {
    const r = macroEventCalendar("2026-12-01");
    expect(r.upcoming.length).toBeLessThanOrEqual(6);
    expect(r.upcoming.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < r.upcoming.length; i++) {
      expect(r.upcoming[i]!.dateKey >= r.upcoming[i - 1]!.dateKey).toBe(true);
    }
    expect(r.next).toBe(r.upcoming[0]);
  });
});
