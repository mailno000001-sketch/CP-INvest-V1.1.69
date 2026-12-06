import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { fyEndPrices } from "../../src/lib/market-data/live-import";
import { phaseCountToday, phaseRanToday } from "../../src/lib/research/daily-engine";
import { MAX_PLAUSIBLE_PRICE, saneTrackedClose } from "../../src/lib/market-data/price-history-tracker";
import { fetchMoneycontrolNews } from "../../src/lib/market-data/moneycontrol-news";
import { planHealActions, type ProblemInput } from "../../src/lib/engine/self-heal";
import type { ChartPoint } from "../../src/lib/market-data/yahoo";

const YAHOO_PATH = require.resolve("../../src/lib/market-data/yahoo");
const { ensureCrumb } = (await import(YAHOO_PATH + "?iso=crumb-contract-test")) as typeof import(
  "../../src/lib/market-data/yahoo"
);

describe("fyEndPrices — the FY-end close comes from the MARCH-stamped bar (v4.16.1)", () => {
  test("March bar wins over April: the April-1 STAMP is 1 day from Mar 31 but its close is Apr 30", () => {

    const points: ChartPoint[] = [
      { date: "2026-01-01", close: 100, volume: null },
      { date: "2026-02-01", close: 110, volume: null },
      { date: "2026-03-01", close: 120, volume: null },
      { date: "2026-04-01", close: 130, volume: null },
      { date: "2026-05-01", close: 140, volume: null },
    ];
    const m = fyEndPrices(points);
    expect(m.get(2026)).toBe(120);
  });

  test("year attribution follows the bar's own year (Jan–Mar bars belong to that FY)", () => {
    const points: ChartPoint[] = [
      { date: "2025-03-01", close: 80, volume: null },
      { date: "2025-04-01", close: 82, volume: null },
      { date: "2026-03-01", close: 120, volume: null },
      { date: "2026-04-01", close: 130, volume: null },
    ];
    const m = fyEndPrices(points);
    expect(m.get(2025)).toBe(80);
    expect(m.get(2026)).toBe(120);
  });

  test("gap guard: a year with no bar within ~100 days of its Mar 31 is honestly absent", () => {
    const points: ChartPoint[] = [
      { date: "2024-03-01", close: 50, volume: null },
      { date: "2026-03-01", close: 120, volume: null },
    ];
    const m = fyEndPrices(points);
    expect(m.has(2025)).toBe(false);
    expect(m.get(2024)).toBe(50);
    expect(m.get(2026)).toBe(120);
  });

  test("full-listing-history series (range=max, Task 17 batch 1 2026-10-03): EVERY listed year maps — no row cap", () => {

    const points: ChartPoint[] = [];
    for (let y = 2000; y <= 2026; y++) {
      points.push({ date: `${y}-03-01`, close: y, volume: null });
    }
    const m = fyEndPrices(points);
    expect(m.size).toBe(27);
    expect(m.get(2000)).toBe(2000);
    expect(m.get(2013)).toBe(2013);
    expect(m.get(2026)).toBe(2026);
  });
});

describe("ensureCrumb — HTTP status is part of the crumb contract (v4.16.1)", () => {
  const realFetch = globalThis.fetch;
  let fetchCalls: string[] = [];

  beforeEach(() => {
    fetchCalls = [];

    (globalThis as unknown as { __yahooCrumbSession?: unknown }).__yahooCrumbSession = undefined;
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      const u = String(url);
      fetchCalls.push(u);
      if (u.includes("getcrumb")) {
        return new Response("Too Many Requests", { status: 429 });
      }

      return new Response("", { status: 404 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    (globalThis as unknown as { __yahooCrumbSession?: unknown }).__yahooCrumbSession = undefined;
  });

  test("429 body is NOT a crumb → cooldown → recovery → cached", async () => {

    await expect(ensureCrumb(true)).rejects.toThrow(/HTTP 429/);
    expect(fetchCalls.some((u) => u.includes("getcrumb"))).toBe(true);

    const callsAfterFailure = fetchCalls.length;
    await expect(ensureCrumb()).rejects.toThrow(/cooling down/);
    await expect(ensureCrumb(true)).rejects.toThrow(/cooling down/);
    expect(fetchCalls.length).toBe(callsAfterFailure);

    const realNow = Date.now;
    let fakeNow = realNow() + 6 * 60_000;
    Date.now = () => fakeNow;
    try {
      globalThis.fetch = (async (url: RequestInfo | URL) => {
        const u = String(url);
        fetchCalls.push(u);
        if (u.includes("getcrumb")) return new Response("validCrumb42", { status: 200 });
        return new Response("", { status: 404 });
      }) as typeof fetch;
      const crumb = await ensureCrumb(true);
      expect(crumb).toBe("validCrumb42");

      const callsAfterRecovery = fetchCalls.length;
      fakeNow += 60_000;
      expect(await ensureCrumb()).toBe("validCrumb42");
      expect(fetchCalls.length).toBe(callsAfterRecovery);
    } finally {
      Date.now = realNow;
    }
  });
});

describe("phaseRanToday / phaseCountToday — the degraded-run retry guard (v4.16.1)", () => {
  const G = globalThis as unknown as {
    __ccDailyResearch?: { autoPhases: Map<string, { lastRunAt: number; lastCount: number; lastError: string | null }> };
  };
  const PHASE = "4d-order-sweep-test-probe";

  test("a phase that ran successfully TODAY is skipped on a scheduled retry", () => {
    G.__ccDailyResearch ??= { autoPhases: new Map() } as never;

    G.__ccDailyResearch.autoPhases.set(PHASE, { lastRunAt: Date.now(), lastCount: 7, lastError: null });
    expect(phaseRanToday(PHASE)).toBe(true);
    expect(phaseCountToday(PHASE)).toBe(7);
    G.__ccDailyResearch.autoPhases.delete(PHASE);
  });

  test("a phase that FAILED today re-runs on the retry (errors are never 'done')", () => {
    G.__ccDailyResearch ??= { autoPhases: new Map() } as never;
    G.__ccDailyResearch.autoPhases.set(PHASE, { lastRunAt: Date.now(), lastCount: 0, lastError: "boom" });
    expect(phaseRanToday(PHASE)).toBe(false);
    G.__ccDailyResearch.autoPhases.delete(PHASE);
  });

  test("yesterday's success does not count as today (the new day re-runs)", () => {
    G.__ccDailyResearch ??= { autoPhases: new Map() } as never;
    G.__ccDailyResearch.autoPhases.set(PHASE, { lastRunAt: Date.now() - 26 * 3600_000, lastCount: 3, lastError: null });
    expect(phaseRanToday(PHASE)).toBe(false);
    G.__ccDailyResearch.autoPhases.delete(PHASE);
  });

  test("no entry → not ran, count 0", () => {
    expect(phaseRanToday("4n-nothing")).toBe(false);
    expect(phaseCountToday("4n-nothing")).toBe(0);
  });
});

describe("planHealActions — the improvement-pass repair is actually planned (v4.16.1)", () => {
  test("check-19's stalled improvement chain routes to a REAL plan step", () => {
    const problems: ProblemInput[] = [
      {
        kind: "engine-error",
        where: "check:improvement-heartbeat",
        detail: "the improvement engine's hourly chain looks stalled; the repair re-runs a pass now",
        routine: "improvement-pass",
      },
    ];
    const steps = planHealActions(problems);

    const step = steps.find((s) => s.routine === "improvement-pass");
    expect(step).toBeDefined();
    expect(step?.label).toBeTruthy();
    expect(step?.reason).toContain("the improvement engine's hourly chain looks stalled");
  });
});

describe("saneTrackedClose — junk never becomes today's close (v4.16.1)", () => {
  test("₹0 / negative / NaN / absurd magnitudes are rejected", () => {
    expect(saneTrackedClose(0, 100, 200)).toBe(false);
    expect(saneTrackedClose(-5, 100, 200)).toBe(false);
    expect(saneTrackedClose(Number.NaN, 100, 200)).toBe(false);
    expect(saneTrackedClose(Number.POSITIVE_INFINITY, 100, 200)).toBe(false);

    expect(saneTrackedClose(3_567_000_060, null, null)).toBe(false);
    expect(saneTrackedClose(1_318_365_950, null, null)).toBe(false);
    expect(saneTrackedClose(MAX_PLAUSIBLE_PRICE + 1, null, null)).toBe(false);
  });

  test("a normal price inside the 52-week range is accepted (bounds null → absolute checks only)", () => {
    expect(saneTrackedClose(150, 100, 200)).toBe(true);
    expect(saneTrackedClose(150, null, null)).toBe(true);

    expect(saneTrackedClose(140_000, null, null)).toBe(true);
  });

  test("quotes far outside the known 52-week range are rejected (±20% band)", () => {
    expect(saneTrackedClose(50, 100, 200)).toBe(false);
    expect(saneTrackedClose(100 / 1.2, 100, 200)).toBe(true);
    expect(saneTrackedClose(250, 100, 200)).toBe(false);
    expect(saneTrackedClose(200 * 1.2, 100, 200)).toBe(true);
  });
});

describe("fetchMoneycontrolNews — deduped + cached (v4.16.1)", () => {
  const realFetch = globalThis.fetch;
  let feedFetches = 0;

  const MC_GLOBAL = globalThis as typeof globalThis & { __ccMcNews?: unknown };

  const item = (title: string, link: string) =>
    `<item><title>${title}</title><link>${link}</link><description>d</description><pubDate>Wed, 10 Sep 2026 10:00:00 +0530</pubDate></item>`;

  beforeEach(() => {
    feedFetches = 0;
    MC_GLOBAL.__ccMcNews = undefined;
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("moneycontrol.com/rss/business.xml")) {
        feedFetches++;
        return new Response(
          `<rss><channel>${item("Story A", "https://m.com/a")}${item("Story B", "https://m.com/b")}</channel></rss>`,
          { status: 200 },
        );
      }
      if (u.includes("moneycontrol.com/rss/latest.xml")) {
        feedFetches++;

        return new Response(
          `<rss><channel>${item("Story A", "https://m.com/a")}${item("Story C", "https://m.com/c")}</channel></rss>`,
          { status: 200 },
        );
      }
      return new Response("", { status: 404 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    MC_GLOBAL.__ccMcNews = undefined;
  });

  test("the same story on both feeds appears ONCE (link dedupe)", async () => {
    const items = await fetchMoneycontrolNews(25);
    const links = items.map((i) => i.link);
    expect(new Set(links).size).toBe(links.length);
    expect(links).toContain("https://m.com/a");
    expect(links).toContain("https://m.com/b");
    expect(links).toContain("https://m.com/c");
    expect(links.length).toBe(3);
    expect(feedFetches).toBe(2);
  });

  test("the merged result is cached — an immediate second call fetches NOTHING", async () => {
    const first = await fetchMoneycontrolNews(25);
    expect(feedFetches).toBe(2);
    const again = await fetchMoneycontrolNews(25);
    expect(feedFetches).toBe(2);
    expect(again.map((i) => i.link)).toEqual(first.map((i) => i.link));
  });
});

const { crumbBackoffMs } = (await import(YAHOO_PATH + "?iso=crumb-backoff-test")) as typeof import(
  "../../src/lib/market-data/yahoo"
);

describe("crumbBackoffMs — exponential backoff on consecutive crumb failures (2026-11-24 fix)", () => {
  test("first failure keeps the 3-minute base cooldown (v1.1.55 — the source circle covers the gap, so Yahoo retries sooner); no failures means no cooldown", () => {
    expect(crumbBackoffMs(0)).toBe(0);
    expect(crumbBackoffMs(1)).toBe(3 * 60_000);
  });

  test("consecutive failures grow ~1.6x each time, capped at 15 minutes (v1.1.54 — a full hour of cooldown made the daily research look dead while Yahoo had already recovered)", () => {
    const second = crumbBackoffMs(2);
    expect(second).toBeGreaterThan(3 * 60_000);
    expect(second).toBeLessThan(3 * 60_000 * 3);
    expect(crumbBackoffMs(5)).toBeLessThanOrEqual(15 * 60_000);
    expect(crumbBackoffMs(50)).toBe(15 * 60_000);
    expect(crumbBackoffMs(500)).toBe(15 * 60_000);
  });
});

describe("ensureCrumb — failure streak lengthens the retry gap (2026-11-24 fix)", () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
    (globalThis as unknown as { __yahooCrumbSession?: unknown }).__yahooCrumbSession = undefined;
  });

  test("after 3 consecutive failures the cooldown is longer than the 3-minute base", async () => {
    (globalThis as unknown as { __yahooCrumbSession?: unknown }).__yahooCrumbSession = undefined;
    let crumbCalls = 0;
    globalThis.fetch = (async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("getcrumb")) {
        crumbCalls++;
        return new Response("no", { status: 429 });
      }
      return new Response("", { status: 404 });
    }) as typeof fetch;

    const realNow = Date.now;
    let fakeNow = realNow();
    Date.now = () => fakeNow;
    try {
      for (let i = 0; i < 3; i++) {
        fakeNow += 6 * 60_000;
        await expect(ensureCrumb(true)).rejects.toThrow();
      }
      expect(crumbCalls).toBe(3);
      fakeNow += 4 * 60_000;
      await expect(ensureCrumb()).rejects.toThrow(/cooling down/);
      expect(crumbCalls).toBe(3);
    } finally {
      Date.now = realNow;
    }
  });
});
