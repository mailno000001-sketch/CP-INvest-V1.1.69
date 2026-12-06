import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { StockDetail, YearlyFinancials, CompanyProfile } from "../../src/lib/engine/types";
import { fy, profile } from "../engine/fixtures";

const T = { all: [] as { profile: CompanyProfile; detail: StockDetail }[], fail: false };

const realAnalytics = await import("../../src/lib/analytics-service");
mock.module("@/lib/analytics-service", () => ({
  ...realAnalytics,
  getAllAnalytics: async () => {
    if (T.fail) throw new Error("cache unavailable");
    return T.all;
  },
}));

const { GET } = await import("../../src/app/api/backtest/route");

const req = (url: string) => new Request(url);
const json = async (r: Response) => r.json();

function detailFixture(
  financials: YearlyFinancials[],
  opts: { coffeeCanPass?: boolean; bq?: number } = {},
): StockDetail {
  return {
    financials,
    coffeeCan: { status: opts.coffeeCanPass === false ? "FAIL" : "SAURABH MUKHERJEA PASS" },
    businessQuality: { total: opts.bq ?? 80 },
  } as unknown as StockDetail;
}

function histRows(closes: number[], startYear = 2015, eps = 10): YearlyFinancials[] {
  return closes.map((c, i) =>
    fy({
      fiscalYear: `FY${startYear + i}`,
      year: startYear + i,
      histPe: c / eps,
      eps,
      revenue: 100 + i,
    }),
  );
}

function industrial(ticker: string, name: string, closes: number[], opts: Parameters<typeof detailFixture>[1] = {}) {
  return {
    profile: profile({ id: `id-${ticker}`, ticker, name }),
    detail: detailFixture(histRows(closes), opts),
  };
}

beforeEach(() => {
  T.fail = false;
  T.all = [

    industrial("WINCO", "Winner Compounder", [100, 105, 110, 120, 130, 140, 150, 160, 170, 185, 200]),

    industrial("LOSECO", "Losing Compounder", [100, 102, 104, 106, 108, 104, 102, 100, 96, 92, 90]),

    industrial("FAILCO", "Discipline Fail Co", [100, 103, 107, 111, 115, 120, 124, 128, 132, 136, 140], { coffeeCanPass: false, bq: 72 }),

    industrial("SHORT", "Short History Co", [100, 102, 104, 106, 108]),

    {
      profile: profile({ id: "id-NOMARK", ticker: "NOMARK", name: "No Mark Co" }),
      detail: detailFixture(
        histRows([100, 105, 110, 115, 120, 125, 130, 135, 140, 145, 150]).map((r, i) =>
          i === 0 ? { ...r, histPe: null } : r,
        ),
      ),
    },
  ];
});

describe("GET /api/backtest — parameter validation", () => {
  test("unknown strategy → 400 with the allowed list", async () => {
    const res = await GET(req("http://localhost/api/backtest?strategy=momentum"));
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.error).toContain("momentum");
    expect(body.allowedStrategies).toEqual(["saurabh-mukherjea", "quality"]);
  });

  test("years outside 5|7|10 → 400 with the allowed list", async () => {
    const res = await GET(req("http://localhost/api/backtest?years=3"));
    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.allowedYears).toEqual([5, 7, 10]);
  });

  test("junk years string → 400 (never NaN-silently-accepted)", async () => {
    const res = await GET(req("http://localhost/api/backtest?years=ten"));
    expect(res.status).toBe(400);
  });

  test("defaults: strategy=saurabh-mukherjea, years=10", async () => {
    const res = await GET(req("http://localhost/api/backtest"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.strategy).toBe("saurabh-mukherjea");
    expect(body.years).toBe(10);
  });
});

describe("GET /api/backtest — same-window qualification + strategy filters", () => {
  test("saurabh-mukherjea: only strict-PASS companies become entries; the universe covers every qualifying company", async () => {
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    const tickers = (body.entries as { ticker: string }[]).map((e) => e.ticker);
    expect(tickers).toContain("WINCO");
    expect(tickers).toContain("LOSECO");
    expect(tickers).not.toContain("FAILCO");
    expect(tickers).not.toContain("SHORT");
    expect(tickers).not.toContain("NOMARK");

    expect(body.universeSize).toBe(3);
    expect(body.strategyWhy).toContain("2 of 3");
  });

  test("quality: BQ ≥ 70 only (both PASS and FAIL companies qualify on quality)", async () => {
    const res = await GET(req("http://localhost/api/backtest?strategy=quality&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    const tickers = (body.entries as { ticker: string }[]).map((e) => e.ticker);
    expect(tickers).toEqual(expect.arrayContaining(["WINCO", "LOSECO", "FAILCO"]));
    expect(tickers).not.toContain("SHORT");
    expect(body.strategyLabel).toContain("Business Quality");
  });

  test("years=5 uses the FY(end−5) close as entry", async () => {
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=5"));
    expect(res.status).toBe(200);
    const body = await json(res);
    const win = (body.entries as Record<string, unknown>[]).find((e) => e.ticker === "WINCO");

    expect(win!.entryFy).toBe("FY2020");
    expect(win!.exitFy).toBe("FY2025");
    expect(win!.entryPrice).toBe(140);
    expect(win!.exitPrice).toBe(200);
    expect(win!.yearsHeld).toBe(5);
  });

  test("holding years use the ACTUAL fiscal-year span (a gap is never stretched)", async () => {

    T.all = [
      {
        profile: profile({ id: "id-GAPCO", ticker: "GAPCO", name: "Gap Years Co" }),
        detail: detailFixture(
          [2015, 2016, 2017, 2018, 2020, 2021, 2022, 2023, 2024, 2025].map((y, i) =>
            fy({ fiscalYear: `FY${y}`, year: y, histPe: (100 + i * 5) / 10, eps: 10, revenue: 100 }),
          ),
        ),
      },
    ];
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=7"));
    expect(res.status).toBe(200);
    const body = await json(res);
    const gap = (body.entries as Record<string, unknown>[]).find((e) => e.ticker === "GAPCO");
    expect(gap!.entryFy).toBe("FY2017");
    expect(gap!.yearsHeld).toBe(8);
  });
});

describe("GET /api/backtest — response shape and summary math", () => {
  test("summary keys, per-entry fields and the honesty note", async () => {
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.strategy).toBe("saurabh-mukherjea");
    expect(body.years).toBe(10);
    expect(body.strategyLabel).toBeTruthy();
    expect(body.strategyWhy).toBeTruthy();
    for (const key of ["winRate", "medianCagr", "universeMedianCagr", "p25", "p75", "entryCount", "skippedInputs", "medianSpread"]) {
      expect(body.summary).toHaveProperty(key);
    }
    expect(body.summary.entryCount).toBe(2);
    expect(body.honestyNote).toContain("FY-end closes");
    expect(body.honestyNote).toContain("survivorship");
    const e = (body.entries as Record<string, unknown>[])[0];
    for (const key of ["ticker", "name", "entryFy", "exitFy", "yearsHeld", "entryPrice", "exitPrice", "cagrPct", "vsUniversePct", "beatUniverse"]) {
      expect(e).toHaveProperty(key);
    }
  });

  test("entries are sorted by CAGR, best first; the CAGR math is exact", async () => {
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    const body = await json(res);
    const entries = body.entries as { ticker: string; cagrPct: number }[];
    expect(entries.map((e) => e.ticker)).toEqual(["WINCO", "LOSECO"]);

    expect(entries[0].cagrPct).toBeCloseTo(7.18, 1);

    expect(entries[1].cagrPct).toBeCloseTo(-1.05, 1);

    expect(entries[0].cagrPct).toBeGreaterThan(entries[1].cagrPct);
  });

  test("vsUniverse is measured against the median of ALL qualifying companies", async () => {
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    const body = await json(res);

    expect(body.summary.universeMedianCagr as number).toBeCloseTo(3.42, 1);
    const win = (body.entries as { ticker: string; vsUniversePct: number }[]).find((e) => e.ticker === "WINCO");
    const lose = (body.entries as { ticker: string; vsUniversePct: number }[]).find((e) => e.ticker === "LOSECO");
    expect(win!.vsUniversePct).toBeGreaterThan(0);
    expect(lose!.vsUniversePct).toBeLessThan(0);

    expect(body.summary.winRate).toBe(50);
  });

  test("the entry list is capped at 500; the summary covers every qualifying entry", async () => {
    T.all = Array.from({ length: 600 }, (_, i) =>
      industrial(`CAP${String(i).padStart(3, "0")}`, `Cap Co ${i}`, [100, 105, 110, 115, 120, 125, 130, 135, 140, 145, 150 + (i % 50)]),
    );
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    const body = await json(res);
    expect(body.entries.length).toBe(500);
    expect(body.summary.entryCount).toBe(600);
    expect(body.universeSize).toBe(600);
  });
});

describe("GET /api/backtest — failure honesty", () => {
  test("analytics-layer failure → honest 500, never a silent empty 200", async () => {
    T.fail = true;
    const res = await GET(req("http://localhost/api/backtest?strategy=quality&years=5"));
    expect(res.status).toBe(500);
    const body = await json(res);
    expect(body.error).toBeTruthy();
    expect(body.error).not.toContain("Internal");
  });

  test("empty universe → 200 with honest nulls (no entries, no fabricated medians)", async () => {
    T.all = [];
    const res = await GET(req("http://localhost/api/backtest?strategy=saurabh-mukherjea&years=10"));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.entries).toEqual([]);
    expect(body.summary.winRate).toBeNull();
    expect(body.summary.universeMedianCagr).toBeNull();
    expect(body.honestyNote).toContain("No usable universe returns");
  });
});
