import { describe, expect, test } from "bun:test";
import { orderTimeline } from "../../src/lib/engine/order-impact";
import {
  BIG_ORDER_PCT,
  BY_DAY_WINDOW_DAYS,
  DAY_MS,
  MEGA_ORDER_PCT,
  ORDER_MONTH_MS,
  ORDER_STATUS_RANK,
  buildTrackedOrder,
  computeSweepPlan,
  computeTrackerStats,
  istDateKey,
  sortOrderWins,
  trackingStatus,
  winLifecycle,
  type TrackedOrder,
} from "../../src/lib/engine/order-tracking";

const NOW = Date.parse("2026-03-30T12:00:00Z");
const DAY = DAY_MS;
const MONTH = ORDER_MONTH_MS;

function mkWin(partial: Partial<TrackedOrder> & Pick<TrackedOrder, "id">): TrackedOrder {
  const o: TrackedOrder = {
    ticker: "TEST",
    companyName: "Test Engineering",
    title: "Test Engineering bags ₹100 crore order",
    clientName: null,
    orderValueCr: 100,
    occurredMs: NOW - 2 * DAY,
    executionMonths: 12,
    dueMs: null,
    marketCapCr: 1000,
    valueToMcapPct: 10,
    sector: "Capital Goods",
    sourceUrl: "https://example.com/order",
    completedAtMs: null,
    importedAtMs: NOW,
    ...partial,
  };
  o.dueMs =
    o.executionMonths != null && o.executionMonths > 0
      ? o.occurredMs + o.executionMonths * ORDER_MONTH_MS
      : null;
  return o;
}

describe("istDateKey — IST calendar boundary (UTC+5:30, fixed offset)", () => {
  test("18:29 UTC = 23:59 IST same day", () => {
    expect(istDateKey(Date.parse("2026-03-30T18:29:00Z"))).toBe("2026-03-30");
  });
  test("18:31 UTC = 00:01 IST next day", () => {
    expect(istDateKey(Date.parse("2026-03-30T18:31:00Z"))).toBe("2026-03-31");
  });
  test("UTC midnight = 05:30 IST same day", () => {
    expect(istDateKey(Date.parse("2026-03-30T00:00:00Z"))).toBe("2026-03-30");
  });
});

describe("winLifecycle — the legacy row-shape join (delegates to orderTimeline)", () => {
  test("returns exactly the orderTimeline fields (fresh at read time)", () => {
    const r = { occurredAt: new Date(Date.parse("2025-01-15T09:00:00Z")), executionMonths: 18 };
    const lc = winLifecycle(r);
    const tl = orderTimeline(r.occurredAt.getTime(), 18);
    expect(lc).toEqual({ status: tl.status, dueOn: tl.dueOn, monthsRemaining: tl.monthsRemaining });
  });

  test("disclosed period, far from deadline → EXECUTING (deterministic for any clock before 2045)", () => {
    const lc = winLifecycle({ occurredAt: new Date(Date.parse("2026-01-15T00:00:00Z")), executionMonths: 240 });
    expect(lc.status).toBe("EXECUTING");
    expect(lc.dueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(lc.monthsRemaining).toBeGreaterThan(200);
  });

  test("undisclosed period → PERIOD UNDISCLOSED with honest nulls (never guessed)", () => {
    const lc = winLifecycle({ occurredAt: new Date(Date.parse("2026-01-15T00:00:00Z")), executionMonths: null });
    expect(lc.status).toBe("PERIOD UNDISCLOSED");
    expect(lc.dueOn).toBeNull();
    expect(lc.monthsRemaining).toBeNull();
  });

  test("long-past deadline → OVERDUE, months remaining clamped to 0 (deterministic)", () => {
    const lc = winLifecycle({ occurredAt: new Date(Date.parse("2024-01-01T00:00:00Z")), executionMonths: 12 });
    expect(lc.status).toBe("OVERDUE");
    expect(lc.monthsRemaining).toBe(0);
  });

  test("v4.16.8: the clock is INJECTABLE — a fixed nowMs pins the status without Date.now()", () => {
    const received = Date.parse("2026-01-15T00:00:00Z");
    const now = Date.parse("2026-07-15T00:00:00Z");

    const executing = winLifecycle({ occurredAt: new Date(received), executionMonths: 12 }, now);
    expect(executing.status).toBe("EXECUTING");
    expect(executing.monthsRemaining).toBeGreaterThan(5);

    expect(winLifecycle({ occurredAt: new Date(received), executionMonths: 12 }, now)).toEqual(executing);

    const overdue = winLifecycle({ occurredAt: new Date(received), executionMonths: 3 }, now);
    expect(overdue.status).toBe("OVERDUE");
    expect(overdue.monthsRemaining).toBe(0);
  });
});

describe("buildTrackedOrder — DB-ish row → plain TrackedOrder", () => {
  test("full row: derived dueMs = occurredMs + months × 30.44d, stored ratio preferred", () => {
    const occurredAt = new Date(Date.parse("2026-01-10T06:00:00Z"));
    const t = buildTrackedOrder({
      id: "ow-1", ticker: "KEC", companyName: "KEC International", title: "KEC bags ₹3,243 crore order",
      clientName: "SAIL", valueCr: 3243, occurredAt, executionMonths: 18,
      marketCapCr: 23506, valueToMcapPct: 13.8, sector: "Engineering & Construction", url: "https://example.com/kec",
    });
    expect(t.id).toBe("ow-1");
    expect(t.ticker).toBe("KEC");
    expect(t.orderValueCr).toBe(3243);
    expect(t.occurredMs).toBe(occurredAt.getTime());
    expect(t.dueMs).toBe(occurredAt.getTime() + 18 * ORDER_MONTH_MS);
    expect(t.valueToMcapPct).toBe(13.8);
    expect(t.sourceUrl).toBe("https://example.com/kec");
  });

  test("missing stored ratio but value + m-cap known → derived fresh (1dp)", () => {
    const t = buildTrackedOrder({
      id: "ow-2", companyName: "Texmaco Rail", valueCr: 500, occurredAt: NOW, marketCapCr: 4000,
    });
    expect(t.valueToMcapPct).toBe(12.5);
  });

  test("NULL order value → NULL ratio — never 0 (null-honesty)", () => {
    const t = buildTrackedOrder({ id: "ow-3", companyName: "Undisclosed Value Co", valueCr: null, occurredAt: NOW, marketCapCr: 5000 });
    expect(t.orderValueCr).toBeNull();
    expect(t.valueToMcapPct).toBeNull();
  });

  test("null / zero / negative market cap → NULL ratio (never Infinity, never guessed)", () => {
    for (const marketCapCr of [null, 0, -100] as const) {
      const t = buildTrackedOrder({ id: "ow-4", companyName: "X", valueCr: 100, occurredAt: NOW, marketCapCr });
      expect(t.valueToMcapPct).toBeNull();
    }
  });

  test("undisclosed or non-positive execution period → NULL dueMs", () => {
    for (const executionMonths of [null, 0, -3] as const) {
      const t = buildTrackedOrder({ id: "ow-5", companyName: "X", occurredAt: NOW, executionMonths });
      expect(t.dueMs).toBeNull();
    }
  });

  test("occurredAt accepts Date, number and ISO string (same ms)", () => {
    const ms = Date.parse("2026-02-01T09:30:00Z");
    const a = buildTrackedOrder({ id: "a", companyName: "X", occurredAt: new Date(ms) });
    const b = buildTrackedOrder({ id: "b", companyName: "X", occurredAt: ms });
    const c = buildTrackedOrder({ id: "c", companyName: "X", occurredAt: "2026-02-01T09:30:00Z" });
    expect(a.occurredMs).toBe(b.occurredMs);
    expect(b.occurredMs).toBe(c.occurredMs);
  });

  test("V4: importedAt accepts Date, number and ISO string (same ms, distinct from occurredAt)", () => {
    const occurred = Date.parse("2026-02-01T09:30:00Z");
    const imported = Date.parse("2026-03-05T04:00:00Z");
    const a = buildTrackedOrder({ id: "ia", companyName: "X", occurredAt: new Date(occurred), importedAt: new Date(imported) });
    const b = buildTrackedOrder({ id: "ib", companyName: "X", occurredAt: occurred, importedAt: imported });
    const c = buildTrackedOrder({ id: "ic", companyName: "X", occurredAt: occurred, importedAt: "2026-03-05T04:00:00Z" });
    expect(a.importedAtMs).toBe(imported);
    expect(b.importedAtMs).toBe(imported);
    expect(c.importedAtMs).toBe(imported);
    expect(a.occurredMs).toBe(occurred);
  });

  test("V4: absent / null / unparseable importedAt defaults to occurredMs (legacy rows)", () => {
    const occurred = Date.parse("2026-02-01T09:30:00Z");
    const absent = buildTrackedOrder({ id: "la", companyName: "X", occurredAt: occurred });
    const nulled = buildTrackedOrder({ id: "lb", companyName: "X", occurredAt: occurred, importedAt: null });
    const garbage = buildTrackedOrder({ id: "lc", companyName: "X", occurredAt: occurred, importedAt: "not-a-date" });
    expect(absent.importedAtMs).toBe(occurred);
    expect(nulled.importedAtMs).toBe(occurred);
    expect(garbage.importedAtMs).toBe(occurred);
  });

  test("optional fields default honestly (title falls back to company name)", () => {
    const t = buildTrackedOrder({ id: "ow-6", companyName: "Bare Bones Ltd", occurredAt: NOW });
    expect(t.title).toBe("Bare Bones Ltd");
    expect(t.ticker).toBeNull();
    expect(t.clientName).toBeNull();
    expect(t.sector).toBeNull();
    expect(t.sourceUrl).toBeNull();
    expect(t.executionMonths).toBeNull();
    expect(t.dueMs).toBeNull();
  });
});

describe("trackingStatus — lifecycle + watch flags at an injected moment", () => {
  test("EXECUTING: months remaining well beyond the 90-day window", () => {
    const s = trackingStatus(mkWin({ id: "t1", occurredMs: NOW - 2 * DAY, executionMonths: 24 }), NOW);
    expect(s.status).toBe("EXECUTING");
    expect(s.isDueSoon).toBe(false);
    expect(s.isOverdue).toBe(false);
    expect(s.monthsRemaining).toBeGreaterThan(20);
    expect(s.dueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  test("DUE SOON boundary: exactly 90 days left → DUE SOON; 91 days → EXECUTING", () => {
    const dueIn = (days: number) => mkWin({ id: "b", occurredMs: NOW + days * DAY - 12 * MONTH, executionMonths: 12 });
    expect(trackingStatus(dueIn(90), NOW).status).toBe("DUE SOON");
    expect(trackingStatus(dueIn(90), NOW).isDueSoon).toBe(true);
    expect(trackingStatus(dueIn(91), NOW).status).toBe("EXECUTING");
  });

  test("DUE SOON at the deadline itself (0 days left) — still not overdue", () => {
    const s = trackingStatus(mkWin({ id: "b0", occurredMs: NOW - 12 * MONTH, executionMonths: 12 }), NOW);
    expect(s.status).toBe("DUE SOON");
    expect(s.isOverdue).toBe(false);
  });

  test("OVERDUE: one day past the disclosed deadline — completion never assumed", () => {
    const s = trackingStatus(mkWin({ id: "t2", occurredMs: NOW - 12 * MONTH - DAY, executionMonths: 12 }), NOW);
    expect(s.status).toBe("OVERDUE");
    expect(s.isOverdue).toBe(true);
    expect(s.monthsRemaining).toBe(0);
  });

  test("PERIOD UNDISCLOSED → honest nulls, no flags", () => {
    const s = trackingStatus(mkWin({ id: "t3", executionMonths: null }), NOW);
    expect(s.status).toBe("PERIOD UNDISCLOSED");
    expect(s.dueOn).toBeNull();
    expect(s.monthsRemaining).toBeNull();
    expect(s.isDueSoon).toBe(false);
    expect(s.isOverdue).toBe(false);
  });

  test("MEGA / BIG size flags at the exact thresholds", () => {
    const at = (pct: number | null) => trackingStatus(mkWin({ id: "f", valueToMcapPct: pct, marketCapCr: 1000, orderValueCr: pct == null ? null : pct * 10 }), NOW);
    expect(MEGA_ORDER_PCT).toBe(20);
    expect(BIG_ORDER_PCT).toBe(5);
    expect(at(20).isMega).toBe(true);
    expect(at(20).isBig).toBe(true);
    expect(at(19.9).isMega).toBe(false);
    expect(at(19.9).isBig).toBe(true);
    expect(at(5).isBig).toBe(true);
    expect(at(5).isMega).toBe(false);
    expect(at(4.9).isBig).toBe(false);
    expect(at(4.9).isMega).toBe(false);
    expect(at(null).isBig).toBe(false);
    expect(at(null).isMega).toBe(false);
  });
});

describe("computeTrackerStats — dashboard aggregation (injected clock)", () => {
  test("empty window: zero totals, no largest, but the full 30-day zero-filled byDay", () => {
    const st = computeTrackerStats([], NOW);
    expect(st.totalWins).toBe(0);
    expect(st.totalValueCr).toBe(0);
    expect(st.todayCount).toBe(0);
    expect(st.largestWin).toBeNull();
    expect(st.unresolvedCount).toBe(0);
    expect(st.megaCount).toBe(0);
    expect(st.byDay).toHaveLength(BY_DAY_WINDOW_DAYS);
    expect(st.byDay.every((d) => d.count === 0 && d.valueCr === 0)).toBe(true);
    expect(st.byDay[0]?.dateKey).toBe("2026-03-01");
    expect(st.byDay[BY_DAY_WINDOW_DAYS - 1]?.dateKey).toBe("2026-03-30");
    expect(st.topCompanies).toEqual([]);
    expect(st.topSectors).toEqual([]);
  });

  test("totals: null values count as wins but never as ₹ (never fabricated 0s)", () => {
    const st = computeTrackerStats(
      [
        mkWin({ id: "a", orderValueCr: 100 }),
        mkWin({ id: "b", orderValueCr: 250.5 }),
        mkWin({ id: "c", orderValueCr: null }),
      ],
      NOW,
    );
    expect(st.totalWins).toBe(3);
    expect(st.totalValueCr).toBe(350.5);
  });

  test("today count follows the IST calendar day of the injected clock", () => {

    const win = mkWin({ id: "ist", occurredMs: Date.parse("2026-03-30T18:28:00Z") });

    expect(computeTrackerStats([win], Date.parse("2026-03-30T18:29:30Z")).todayCount).toBe(1);

    expect(computeTrackerStats([win], Date.parse("2026-03-30T18:31:00Z")).todayCount).toBe(0);
  });

  test("largest win is the biggest DISCLOSED value; all-null → null", () => {
    const st = computeTrackerStats(
      [
        mkWin({ id: "s1", orderValueCr: 100, title: "small" }),
        mkWin({ id: "s2", orderValueCr: 6450, title: "huge" }),
        mkWin({ id: "s3", orderValueCr: null, title: "undisclosed" }),
      ],
      NOW,
    );
    expect(st.largestWin?.id).toBe("s2");
    expect(st.largestWin?.orderValueCr).toBe(6450);
    expect(computeTrackerStats([mkWin({ id: "n", orderValueCr: null })], NOW).largestWin).toBeNull();
  });

  test("byDay: continuous 30-IST-day window, gaps zero-filled, older wins excluded", () => {
    const st = computeTrackerStats(
      [
        mkWin({ id: "d0", occurredMs: NOW - 5 * DAY, orderValueCr: 100 }),
        mkWin({ id: "d1", occurredMs: NOW - 5 * DAY, orderValueCr: 50 }),
        mkWin({ id: "d2", occurredMs: NOW, orderValueCr: 200 }),
        mkWin({ id: "d3", occurredMs: NOW - 29 * DAY, orderValueCr: 75 }),
        mkWin({ id: "out", occurredMs: NOW - 30 * DAY, orderValueCr: 9999 }),
      ],
      NOW,
    );
    expect(st.byDay).toHaveLength(30);
    const byKey = new Map(st.byDay.map((d) => [d.dateKey, d]));
    expect(byKey.get("2026-03-30")).toEqual({ dateKey: "2026-03-30", count: 1, valueCr: 200 });
    expect(byKey.get("2026-03-25")).toEqual({ dateKey: "2026-03-25", count: 2, valueCr: 150 });
    expect(byKey.get("2026-03-01")).toEqual({ dateKey: "2026-03-01", count: 1, valueCr: 75 });
    expect(byKey.has("2026-02-28")).toBe(false);
    expect(st.byDay).toEqual([...st.byDay].sort((a, b) => (a.dateKey < b.dateKey ? -1 : 1)));

    expect(byKey.get("2026-03-15")).toEqual({ dateKey: "2026-03-15", count: 0, valueCr: 0 });
  });

  test("lifecycle + size counts over the window (computed fresh at the injected clock)", () => {
    const st = computeTrackerStats(
      [
        mkWin({ id: "ex", occurredMs: NOW - DAY, executionMonths: 24 }),
        mkWin({ id: "ds", occurredMs: NOW - 12 * MONTH + 45 * DAY, executionMonths: 12 }),
        mkWin({ id: "od", occurredMs: NOW - 13 * MONTH, executionMonths: 12 }),
        mkWin({ id: "pu", executionMonths: null }),

        mkWin({ id: "mega", valueToMcapPct: 25, orderValueCr: 250, marketCapCr: 1000 }),
        mkWin({ id: "big", valueToMcapPct: 6, orderValueCr: 60, marketCapCr: 1000 }),
      ],
      NOW,
    );
    expect(st.executingCount).toBe(3);
    expect(st.dueSoonCount).toBe(1);
    expect(st.overdueCount).toBe(1);
    expect(st.periodUnknownCount).toBe(1);
    expect(st.megaCount).toBe(1);
  });

  test("topCompanies: aggregation by ticker, honest null ratio without m-cap, unresolved keyed by name", () => {
    const st = computeTrackerStats(
      [
        mkWin({ id: "c1", ticker: "KEC", companyName: "KEC International", orderValueCr: 300, marketCapCr: 20000, sector: "E&C" }),
        mkWin({ id: "c2", ticker: "KEC", companyName: "KEC International", orderValueCr: 100, marketCapCr: 20000, sector: "E&C" }),
        mkWin({ id: "c3", ticker: null, companyName: "Unknown Contractor", orderValueCr: 500, marketCapCr: null }),
        mkWin({ id: "c4", ticker: "LT", companyName: "Larsen & Toubro", orderValueCr: 90, marketCapCr: 500000, sector: "E&C" }),
      ],
      NOW,
    );
    expect(st.topCompanies).toHaveLength(3);

    const kec = st.topCompanies.find((c) => c.ticker === "KEC");
    expect(kec).toMatchObject({ companyName: "KEC International", count: 2, totalValueCr: 400, totalVsMcapPct: 2 });

    expect(st.topCompanies[0]?.companyName).toBe("Unknown Contractor");

    expect(st.topCompanies[0]?.totalVsMcapPct).toBeNull();
    expect(st.unresolvedCount).toBe(1);
  });

  test("topSectors: null sector excluded, ordered by disclosed value, capped at 8", () => {
    const many = Array.from({ length: 10 }, (_, i) =>
      mkWin({ id: `sec${i}`, sector: i % 2 === 0 ? null : `Sector ${i}`, orderValueCr: 100 + i }),
    );
    const st = computeTrackerStats(many, NOW);
    expect(st.topSectors.length).toBeLessThanOrEqual(8);
    expect(st.topSectors.every((s) => s.sector != null)).toBe(true);
    for (let i = 1; i < st.topSectors.length; i++) {
      expect(st.topSectors[i - 1]!.valueCr >= st.topSectors[i]!.valueCr).toBe(true);
    }
  });
});

describe("computeSweepPlan — the AUTO sweep schedule brain (09:30 + 19:30 IST)", () => {

  test("before the first slot → next run is 09:30 IST today, no catch-up due", () => {
    const now = Date.parse("2026-03-30T03:00:00Z");
    const p = computeSweepPlan(now, now - 3600_000);
    expect(p.nextRunAtMs).toBe(Date.parse("2026-03-30T04:00:00Z"));
    expect(p.nextSlotLabel).toBe("09:30 IST");
    expect(p.catchUpDue).toBe(false);
    expect(p.slots).toEqual(["09:30 IST", "19:30 IST"]);
  });

  test("exactly AT 09:30 IST → next run is 19:30 today, slot catch-up window OPEN", () => {
    const now = Date.parse("2026-03-30T04:00:00Z");
    const p = computeSweepPlan(now, null);
    expect(p.nextRunAtMs).toBe(Date.parse("2026-03-30T14:00:00Z"));
    expect(p.nextSlotLabel).toBe("19:30 IST");
    expect(p.catchUpDue).toBe(true);
  });

  test("inside the 2-hour catch-up window (10:30 IST) → catch-up due", () => {
    const now = Date.parse("2026-03-30T05:00:00Z");
    const p = computeSweepPlan(now, now - 3600_000);
    expect(p.catchUpDue).toBe(true);
    expect(p.nextRunAtMs).toBe(Date.parse("2026-03-30T14:00:00Z"));
  });

  test("outside the catch-up window (11:31 IST) → no catch-up, next is 19:30", () => {
    const now = Date.parse("2026-03-30T06:01:00Z");
    const p = computeSweepPlan(now, now - 3600_000);
    expect(p.catchUpDue).toBe(false);
    expect(p.nextSlotLabel).toBe("19:30 IST");
  });

  test("after the evening slot (20:30 IST) → next run is 09:30 IST TOMORROW, evening catch-up open", () => {
    const now = Date.parse("2026-03-30T15:00:00Z");
    const p = computeSweepPlan(now, now - 3600_000);
    expect(p.nextRunAtMs).toBe(Date.parse("2026-03-31T04:00:00Z"));
    expect(p.nextSlotLabel).toBe("09:30 IST");
    expect(p.catchUpDue).toBe(true);
  });

  test("staleness: never swept → stale; >12h → stale; exactly 12h → fresh", () => {
    const now = Date.parse("2026-03-30T12:00:00Z");
    expect(computeSweepPlan(now, null)).toMatchObject({ stale: true, msSinceLastSweep: null });
    const at12h = computeSweepPlan(now, now - 12 * 3600_000);
    expect(at12h.stale).toBe(false);
    expect(at12h.msSinceLastSweep).toBe(12 * 3600_000);
    const over12h = computeSweepPlan(now, now - 12 * 3600_000 - 1);
    expect(over12h.stale).toBe(true);
    const fresh = computeSweepPlan(now, now - 11 * 3600_000);
    expect(fresh.stale).toBe(false);
    expect(fresh.msSinceLastSweep).toBe(11 * 3600_000);
  });

  test("a last-sweep in the future (clock skew) clamps msSinceLastSweep to 0, no negative staleness", () => {
    const now = Date.parse("2026-03-30T12:00:00Z");
    const p = computeSweepPlan(now, now + 5 * 60_000);
    expect(p.msSinceLastSweep).toBe(0);
    expect(p.stale).toBe(false);
  });
});

describe("sortOrderWins — pure feed sorting (nulls last in BOTH directions, nothing thrown away)", () => {
  const wins: TrackedOrder[] = [
    mkWin({ id: "w-old", occurredMs: NOW - 10 * DAY, orderValueCr: 50, valueToMcapPct: 1 }),
    mkWin({ id: "w-big", occurredMs: NOW - 3 * DAY, orderValueCr: 900, valueToMcapPct: 30 }),
    mkWin({ id: "w-null", occurredMs: NOW - DAY, orderValueCr: null, valueToMcapPct: null }),
    mkWin({ id: "w-mid", occurredMs: NOW - 5 * DAY, orderValueCr: 300, valueToMcapPct: 8 }),
  ];

  test('"date" → newest first (default dir)', () => {
    const ids = sortOrderWins(wins, "date").map((w) => w.id);
    expect(ids).toEqual(["w-null", "w-big", "w-mid", "w-old"]);
  });

  test('"value" → biggest ₹ first, undisclosed values LAST (never dropped)', () => {
    const ids = sortOrderWins(wins, "value").map((w) => w.id);
    expect(ids).toEqual(["w-big", "w-mid", "w-old", "w-null"]);
  });

  test('"ratio" → biggest value÷m-cap first, null ratios LAST', () => {
    const ids = sortOrderWins(wins, "ratio").map((w) => w.id);
    expect(ids).toEqual(["w-big", "w-mid", "w-old", "w-null"]);
  });

  test("equal values tie-break to the newest first (deterministic)", () => {
    const tied = [
      mkWin({ id: "tie-old", occurredMs: NOW - 9 * DAY, orderValueCr: 100 }),
      mkWin({ id: "tie-new", occurredMs: NOW - DAY, orderValueCr: 100 }),
    ];
    expect(sortOrderWins(tied, "value").map((w) => w.id)).toEqual(["tie-new", "tie-old"]);
  });

  test('"date" asc → OLDEST order first (order-received date, never the import date)', () => {
    const ids = sortOrderWins(wins, "date", "asc").map((w) => w.id);
    expect(ids).toEqual(["w-old", "w-mid", "w-big", "w-null"]);
  });

  test('"value" asc → smallest ₹ first, undisclosed STILL LAST (null ≠ small)', () => {
    const ids = sortOrderWins(wins, "value", "asc").map((w) => w.id);
    expect(ids).toEqual(["w-old", "w-mid", "w-big", "w-null"]);
  });

  test('"ratio" asc → smallest % first, null ratios STILL LAST', () => {
    const ids = sortOrderWins(wins, "ratio", "asc").map((w) => w.id);
    expect(ids).toEqual(["w-old", "w-mid", "w-big", "w-null"]);
  });

  const completionWins: TrackedOrder[] = [
    mkWin({ id: "c-open-recent", occurredMs: NOW - DAY, completedAtMs: null }),
    mkWin({ id: "c-early", occurredMs: NOW - 40 * DAY, completedAtMs: NOW - 30 * DAY }),
    mkWin({ id: "c-late", occurredMs: NOW - 20 * DAY, completedAtMs: NOW - 5 * DAY }),
    mkWin({ id: "c-open-old", occurredMs: NOW - 200 * DAY, completedAtMs: null }),
  ];

  test('"completion" desc → latest completion first; uncompleted rows LAST (an open order is not an old completion)', () => {
    const ids = sortOrderWins(completionWins, "completion", "desc").map((w) => w.id);
    expect(ids).toEqual(["c-late", "c-early", "c-open-recent", "c-open-old"]);
  });

  test('"completion" asc → earliest completion first; uncompleted rows STILL LAST', () => {
    const ids = sortOrderWins(completionWins, "completion", "asc").map((w) => w.id);
    expect(ids).toEqual(["c-early", "c-late", "c-open-recent", "c-open-old"]);
  });

  test("completion ties (both uncompleted) fall back to the newest order first", () => {
    const ids = sortOrderWins(completionWins.filter((w) => w.completedAtMs == null), "completion", "asc").map((w) => w.id);
    expect(ids).toEqual(["c-open-recent", "c-open-old"]);
  });

  const dueWins: TrackedOrder[] = [
    mkWin({ id: "d-none", occurredMs: NOW - DAY, executionMonths: null }),
    mkWin({ id: "d-far", occurredMs: NOW - 2 * DAY, executionMonths: 24 }),
    mkWin({ id: "d-near", occurredMs: NOW - 350 * DAY, executionMonths: 12 }),
  ];

  test('"due" desc → latest due date first; undisclosed periods LAST', () => {
    const ids = sortOrderWins(dueWins, "due", "desc").map((w) => w.id);
    expect(ids).toEqual(["d-far", "d-near", "d-none"]);
  });

  test('"due" asc → earliest due date first; undisclosed periods STILL LAST', () => {
    const ids = sortOrderWins(dueWins, "due", "asc").map((w) => w.id);
    expect(ids).toEqual(["d-near", "d-far", "d-none"]);
  });

  const companyWins: TrackedOrder[] = [
    mkWin({ id: "co-z", companyName: "Zenith Infra" }),
    mkWin({ id: "co-a", companyName: "Alpha Cements" }),
    mkWin({ id: "co-m", companyName: "Mid Electro" }),
  ];

  test('"company" asc → A→Z', () => {
    expect(sortOrderWins(companyWins, "company", "asc").map((w) => w.id)).toEqual(["co-a", "co-m", "co-z"]);
  });

  test('"company" desc → Z→A', () => {
    expect(sortOrderWins(companyWins, "company", "desc").map((w) => w.id)).toEqual(["co-z", "co-m", "co-a"]);
  });

  const clientWins: TrackedOrder[] = [
    mkWin({ id: "cl-z", clientName: "Zeta Rail" }),
    mkWin({ id: "cl-a", clientName: "Adani Power" }),
    mkWin({ id: "cl-none", clientName: null }),
    mkWin({ id: "cl-blank", clientName: "   " }),
  ];

  test('v1.7.10 "client" asc → A→Z, undisclosed/blank LAST', () => {
    expect(sortOrderWins(clientWins, "client", "asc").map((w) => w.id)).toEqual(["cl-a", "cl-z", "cl-blank", "cl-none"]);
  });

  test('v1.7.10 "client" desc → Z→A, undisclosed/blank STILL LAST', () => {
    expect(sortOrderWins(clientWins, "client", "desc").map((w) => w.id)).toEqual(["cl-z", "cl-a", "cl-blank", "cl-none"]);
  });

  const sectorWins: TrackedOrder[] = [
    mkWin({ id: "se-z", sector: "Textiles" }),
    mkWin({ id: "se-a", sector: "Aerospace" }),
    mkWin({ id: "se-none", sector: null }),
  ];

  test('v1.7.10 "sector" asc → A→Z, undisclosed LAST', () => {
    expect(sortOrderWins(sectorWins, "sector", "asc").map((w) => w.id)).toEqual(["se-a", "se-z", "se-none"]);
  });

  test('v1.7.10 "sector" desc → Z→A, undisclosed STILL LAST', () => {
    expect(sortOrderWins(sectorWins, "sector", "desc").map((w) => w.id)).toEqual(["se-z", "se-a", "se-none"]);
  });

  const statusWins: TrackedOrder[] = [
    mkWin({ id: "st-period", executionMonths: null, occurredMs: NOW - DAY }),
    mkWin({ id: "st-overdue", occurredMs: NOW - 400 * DAY, executionMonths: 12 }),
    mkWin({ id: "st-completed", completedAtMs: NOW - DAY, occurredMs: NOW - 40 * DAY }),
    mkWin({ id: "st-due-soon", occurredMs: NOW - 350 * DAY, executionMonths: 12 }),
    mkWin({ id: "st-executing", occurredMs: NOW - DAY, executionMonths: 24 }),
  ];

  test("ORDER_STATUS_RANK defines the honest lifecycle progression", () => {
    expect(ORDER_STATUS_RANK["COMPLETED"]).toBe(0);
    expect(ORDER_STATUS_RANK["EXECUTING"]).toBe(1);
    expect(ORDER_STATUS_RANK["DUE SOON"]).toBe(2);
    expect(ORDER_STATUS_RANK["OVERDUE"]).toBe(3);
    expect(ORDER_STATUS_RANK["PERIOD UNDISCLOSED"]).toBe(4);
    for (const w of statusWins) {
      expect(ORDER_STATUS_RANK[trackingStatus(w, NOW).status]).toBeGreaterThanOrEqual(0);
    }
  });

  test('"status" asc → COMPLETED → EXECUTING → DUE SOON → OVERDUE → PERIOD UNDISCLOSED', () => {
    const ids = sortOrderWins(statusWins, "status", "asc", NOW).map((w) => w.id);
    expect(ids).toEqual(["st-completed", "st-executing", "st-due-soon", "st-overdue", "st-period"]);
  });

  test('"status" desc → the exact reverse rank order', () => {
    const ids = sortOrderWins(statusWins, "status", "desc", NOW).map((w) => w.id);
    expect(ids).toEqual(["st-period", "st-overdue", "st-due-soon", "st-executing", "st-completed"]);
  });

  test("status ties break to the newest order first (deterministic)", () => {
    const tied = [
      mkWin({ id: "tie-old", occurredMs: NOW - 9 * DAY, executionMonths: 24 }),
      mkWin({ id: "tie-new", occurredMs: NOW - DAY, executionMonths: 24 }),
    ];
    expect(sortOrderWins(tied, "status", "asc", NOW).map((w) => w.id)).toEqual(["tie-new", "tie-old"]);
  });

  test("the input array is never mutated (pure)", () => {
    const original = [...wins];
    sortOrderWins(wins, "value");
    sortOrderWins(wins, "ratio");
    sortOrderWins(wins, "date");
    sortOrderWins(wins, "completion", "asc");
    sortOrderWins(wins, "due", "desc");
    sortOrderWins(wins, "company", "asc");
    sortOrderWins(wins, "status", "asc", NOW);
    expect(wins).toEqual(original);
  });

  test("empty input → empty output on every key", () => {
    expect(sortOrderWins([], "date")).toEqual([]);
    expect(sortOrderWins([], "value")).toEqual([]);
    expect(sortOrderWins([], "completion", "asc")).toEqual([]);
    expect(sortOrderWins([], "due", "desc")).toEqual([]);
    expect(sortOrderWins([], "company", "asc")).toEqual([]);
    expect(sortOrderWins([], "status", "asc", NOW)).toEqual([]);
  });
});

describe("buildCompanyOrderTimeline — IST date keys (v4.16.5)", () => {
  const row = (over: Partial<import("../../src/lib/engine/order-tracking").CompanyOrderRowLite> & { id: string }) =>
    ({
      dateKey: istDateKey(over.occurredMs ?? 0),
      occurredMs: 0,
      valueCr: null,
      clientName: null,
      completedAtMs: null,
      completionNote: null,
      ...over,
    }) as import("../../src/lib/engine/order-tracking").CompanyOrderRowLite;

  test("a 21:00 UTC win (= 02:30 IST next day) reports the IST day, not the UTC day", async () => {
    const { buildCompanyOrderTimeline } = await import("../../src/lib/engine/order-tracking");
    const occurred = Date.UTC(2026, 0, 5, 21, 0, 0);
    const r = row({ id: "w1", occurredMs: occurred, valueCr: 100 });
    expect(r.dateKey).toBe("2026-01-06");
    const t = buildCompanyOrderTimeline([r]);
    expect(t.firstDate).toBe("2026-01-06");
    expect(t.lastDate).toBe("2026-01-06");
    expect(t.received).toBe("2026-01-06");
  });

  test("daytime UTC wins are unchanged (both conventions agree before 18:30 IST)", async () => {
    const { buildCompanyOrderTimeline } = await import("../../src/lib/engine/order-tracking");
    const occurred = Date.UTC(2026, 0, 5, 10, 0, 0);
    const t = buildCompanyOrderTimeline([row({ id: "w1", occurredMs: occurred })]);
    expect(t.firstDate).toBe("2026-01-05");
  });

  test("empty input → all-null timeline (never a fabricated date)", async () => {
    const { buildCompanyOrderTimeline } = await import("../../src/lib/engine/order-tracking");
    const t = buildCompanyOrderTimeline([]);
    expect(t.firstDate).toBeNull();
    expect(t.lastDate).toBeNull();
    expect(t.received).toBeNull();
  });
});
