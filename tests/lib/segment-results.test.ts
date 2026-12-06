import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { isoWeekKey } from "../../src/lib/engine/peer-benchmark-history";

interface SegmentRowFixture {
  id: string;
  ticker: string;
  periodEndKey: string;
  fy: number;
  quarter: number;
  segmentName: string;
  revenueCr: number | null;
  patCr: number | null;
  opmPct: number | null;
  sourceUrl: string | null;
  source: string;
  createdAt: Date;
}

interface CompanyFixture {
  id: string;
  ticker: string;
  name: string;
  sector: string;
  price: number | null;
  marketCapCr: number | null;
}

let segRows: SegmentRowFixture[] = [];
let companyRows: CompanyFixture[] = [];
let appSettingRows: Array<{ key: string; value: string }> = [];
let verificationRows: Array<Record<string, unknown>> = [];
let upsertCreates = 0;
let _upsertUpdates = 0;
let _rowUpdates = 0;

const fakeDb = {
  company: {

    findMany: async (args?: { where?: { ticker?: { in: string[] } } }) => {
      let rows = companyRows.slice();
      const wanted = args?.where?.ticker?.in;
      if (wanted) rows = rows.filter((c) => wanted.includes(c.ticker));
      return rows.map((c) => ({ ticker: c.ticker, name: c.name, marketCapCr: c.marketCapCr }));
    },
  },

  segmentResult: {
    findMany: async (args?: { where?: { ticker?: string } }) => {
      const rows = args?.where?.ticker ? segRows.filter((r) => r.ticker === args.where?.ticker) : segRows.slice();
      return rows.map((r) => ({ ...r }));
    },
    findFirst: async (args: { orderBy?: { periodEndKey?: string } }) => {
      const rows = segRows.slice();
      if (args?.orderBy?.periodEndKey === "desc") rows.sort((a, b) => (a.periodEndKey > b.periodEndKey ? -1 : 1));
      return rows[0] ? { ...rows[0] } : null;
    },
    count: async () => segRows.length,
    groupBy: async () =>
      [...new Set(segRows.map((r) => r.ticker))].map((ticker) => ({
        ticker,
        _count: { _all: segRows.filter((r) => r.ticker === ticker).length },
      })),
    upsert: async (args: {
      where: { ticker_periodEndKey_segmentName: { ticker: string; periodEndKey: string; segmentName: string } };
      create: Omit<SegmentRowFixture, "id" | "createdAt" | "source">;
      update: Partial<SegmentRowFixture>;
    }) => {
      const { ticker, periodEndKey, segmentName } = args.where.ticker_periodEndKey_segmentName;
      const existing = segRows.find(
        (r) => r.ticker === ticker && r.periodEndKey === periodEndKey && r.segmentName === segmentName,
      );
      if (existing) {
        _upsertUpdates++;
        Object.assign(existing, args.update);
        return { ...existing };
      }
      upsertCreates++;
      const row: SegmentRowFixture = {
        id: `sr-${segRows.length}`,
        source: "trendlyne",
        createdAt: new Date(),
        ...args.create,
        ticker,
        periodEndKey,
        segmentName,
      };
      segRows.push(row);
      return { ...row };
    },
    update: async (args: { where: { id: string }; data: Partial<SegmentRowFixture> }) => {
      _rowUpdates++;
      const row = segRows.find((r) => r.id === args.where.id);
      if (row) Object.assign(row, args.data);
      return row ? { ...row } : null;
    },
  },

  verificationLog: {
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) verificationRows.push({ ...d, id: `vl-${verificationRows.length}` });
      return { count: data.length };
    },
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

const SUT_PATH = require.resolve("../../src/lib/market-data/segment-results");

const SHARED_VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
if (require.cache[SHARED_VERIFICATION_SERVICE_PATH]) delete require.cache[SHARED_VERIFICATION_SERVICE_PATH];
const FRESH_VERIF = await import(SHARED_VERIFICATION_SERVICE_PATH + "?iso=segment-results-verif-bind");
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(SHARED_VERIFICATION_SERVICE_PATH, verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);
const SUT_FRESH = SUT_PATH + "?iso=segment-results-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/segment-results");
const {
  trendlyneSlugFor,
  trendlyneSegmentsUrl,
  parseSegmentCell,
  parseTrendlyneSegmentsHtml,
  applySegmentSanity,
  isSegmentFresh,
  SEGMENT_SANITY_BANDS,
  SEGMENT_FRESH_DAYS,
  persistSegmentResults,
  fetchTrendlyneSegments,
  runSegmentResultsSweep,
  segmentResultsSchedTick,
  getSegmentCompletedWeek,
  getSegmentResultsStatus,
  __resetSegmentResultsStateForTests,
} = svc;

const realFetch = globalThis.fetch;
const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
let fetchImpl: ((url: string, init?: RequestInit) => Promise<Response>) | null = null;

beforeEach(() => {
  fetchCalls.length = 0;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    fetchCalls.push({ url: u, init });
    if (fetchImpl) return fetchImpl(u, init);
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fetchImpl = null;
});

const PAGE_NOISE = `<nav class="topnav"><a href="/stocks">Stocks</a><a href="/screens">Screens</a>
<a href="/gurus">Gurus</a><a href="/credit-ratings">Credit Ratings</a><a href="/gold">Gold</a>
<a href="/mf">Mutual Funds</a><a href="/economy">Economy</a><a href="/forex">Forex</a></nav>
<div class="breadcrumbs"><span>Home</span><span>Stocks</span><span>Reliance Industries</span><span>Segments</span></div>
<div class="advert">Advertisement placeholder — the live page carries a tall banner here, plus
disclaimers, cookie notices and the site footer, all of which the parser must walk past to find
the quarterly segment table below. This noise block exists so the fixture is honest about size:
the module rejects reachable-but-tiny payloads as block pages, and a real Trendlyne segment page
is always far larger than the 2,000-byte floor.</div>
<div class="stock-header"><h1>Reliance Industries Ltd</h1><span>NSE: RELIANCE &middot; BSE: 500325</span>
<span>Sector: Energy &middot; Refinery &amp; Petrochemicals</span><span>Market Cap ₹19,00,000 Cr</span></div>
<div class="peer-strip"><span>Reliance Industries is India's largest private-sector company,
operating across refining, petrochemicals, retail and digital services through its subsidiary
Jio Platforms. The segments table below breaks the consolidated quarterly results into the
company's reportable segments as disclosed in its investor presentation.</span></div>
<footer class="site-footer"><span>Trendlyne &middot; Markets Simplified &middot; Data is provided
as per exchange filings and company disclosures, delayed where applicable. This footer text is
fixture furniture and carries no analytical meaning of its own.</span></footer>`;

const SEGMENT_PAGE = `<html><body>${PAGE_NOISE}
<table class="plisttable">
<tr><th>Segment</th><th>Sep 2025</th><th>Jun 2025</th><th>12M</th></tr>
<tr><td>Oil to Chemicals</td><td></td><td></td><td></td></tr>
<tr><td>Sales</td><td>1,47,000</td><td>1,41,000</td><td>2,88,000</td></tr>
<tr><td>Net Profit</td><td>13,000</td><td></td><td></td></tr>
<tr><td>OPM %</td><td>12.5%</td><td></td><td></td></tr>
<tr><td>Retail</td><td></td><td></td><td></td></tr>
<tr><td>Revenue</td><td>75,000</td><td>72,000</td><td></td></tr>
<tr><td>PAT</td><td>(1,200)</td><td>3,000</td><td></td></tr>
<tr><td>OPM %</td><td>8.0%</td><td>7.5%</td><td></td></tr>
<tr><td>Total</td><td></td><td></td><td></td></tr>
<tr><td>Sales</td><td>2,50,000</td><td>2,40,000</td><td></td></tr>
<tr><td>Operating margin</td><td>18%</td><td>17%</td><td></td></tr>
</table>
<table class="smalltable"><tr><th>Quarter</th><th>Jun 2025</th></tr><tr><td>Solo</td><td>5</td></tr></table>
</body></html>`;

const SEGMENT_SOURCE_URL = trendlyneSegmentsUrl("RELIANCE", trendlyneSlugFor("Reliance Industries"));
expect(SEGMENT_SOURCE_URL).toBe("https://trendlyne.com/stocks/reliance-industries/RELIANCE/segments/");

const serveSegmentPage = (): void => {
  fetchImpl = async () => new Response(SEGMENT_PAGE, { status: 200, headers: { "Content-Type": "text/html" } });
};

function seedCompany(ticker: string, name: string, marketCapCr: number): void {
  companyRows.push({ id: `c${companyRows.length}`, ticker, name, sector: "Energy", price: 100, marketCapCr });
}

beforeEach(() => {
  segRows = [];
  companyRows = [];
  appSettingRows = [];
  verificationRows = [];
  upsertCreates = 0;
  _upsertUpdates = 0;
  _rowUpdates = 0;
  autoFetchOn = false;
  __resetSegmentResultsStateForTests();

  realAutoFetch.resetContinuousSweepCoordinatorForTests();
});

describe("trendlyneSlugFor / trendlyneSegmentsUrl — the two fetch legs", () => {
  test("slug: lowercase hyphen style, '&' spelled out as 'and'", () => {
    expect(trendlyneSlugFor("Reliance Industries")).toBe("reliance-industries");
    expect(trendlyneSlugFor("M&M Financial Services")).toBe("m-and-m-financial-services");
    expect(trendlyneSlugFor("Bajaj Auto Ltd.")).toBe("bajaj-auto-ltd");
  });

  test("URL: slug path first, NSE-code-only form as the fallback leg", () => {
    expect(trendlyneSegmentsUrl(" reliance ", "Reliance-Industries")).toBe(
      "https://trendlyne.com/stocks/reliance-industries/RELIANCE/segments/",
    );
    expect(trendlyneSegmentsUrl("reliance")).toBe("https://trendlyne.com/stocks/RELIANCE/segments/");
  });
});

describe("parseSegmentCell — blank stays null, NEVER a guessed 0", () => {
  test("blank / dash / NA / nan / null → null", () => {
    for (const raw of ["", "   ", "-", "–", "NA", "n.a.", "nan", "null"]) {
      expect(parseSegmentCell(raw)).toBeNull();
    }
  });

  test("commas stripped, accounting negatives honoured, trailing % tolerated", () => {
    expect(parseSegmentCell("1,47,000")).toBe(147000);
    expect(parseSegmentCell("(1,200)")).toBe(-1200);
    expect(parseSegmentCell("12.5%")).toBe(12.5);
    expect(parseSegmentCell("2850.50")).toBe(2850.5);
  });

  test("unparseable text → null (never a number, never 0)", () => {
    expect(parseSegmentCell("abc")).toBeNull();
    expect(parseSegmentCell("1 234")).toBeNull();
  });
});

describe("parseTrendlyneSegmentsHtml — segment BLOCK walking", () => {
  test("parses segment blocks × quarter columns with fy/quarter/periodEndKey; blank cells stay null", () => {
    const parsed = parseTrendlyneSegmentsHtml(SEGMENT_PAGE);
    expect(parsed.tables).toBe(1);
    expect(parsed.rows).toHaveLength(4);

    const o2cSep = parsed.rows.find((r) => r.segmentName === "Oil to Chemicals" && r.periodEndKey === "2025-09-30");
    expect(o2cSep).toMatchObject({
      segmentName: "Oil to Chemicals",
      periodEndKey: "2025-09-30",
      fy: 2026,
      quarter: 2,
      revenueCr: 147000,
      patCr: 13000,
      opmPct: 12.5,
      periodLabel: "Sep 2025",
    });
    const o2cJun = parsed.rows.find((r) => r.segmentName === "Oil to Chemicals" && r.periodEndKey === "2025-06-30");
    expect(o2cJun).toMatchObject({ fy: 2026, quarter: 1, revenueCr: 141000 });

    expect(o2cJun!.patCr).toBeNull();
    expect(o2cJun!.patCr).not.toBe(0);
    expect(o2cJun!.opmPct).toBeNull();

    const retailSep = parsed.rows.find((r) => r.segmentName === "Retail" && r.periodEndKey === "2025-09-30");
    expect(retailSep).toMatchObject({ revenueCr: 75000, patCr: -1200, opmPct: 8 });
    const retailJun = parsed.rows.find((r) => r.segmentName === "Retail" && r.periodEndKey === "2025-06-30");
    expect(retailJun).toMatchObject({ revenueCr: 72000, patCr: 3000, opmPct: 7.5 });
  });

  test("Total blocks are not segments; orphan metric rows (before any block) are counted, never fabricated", () => {
    const parsed = parseTrendlyneSegmentsHtml(SEGMENT_PAGE);

    expect(parsed.skipped).toBe(3);
    expect(parsed.rows.some((r) => /total/i.test(r.segmentName))).toBe(false);
  });

  test("a page with no quarterly segment table parses to ZERO rows (shape drift is honest, never fabricated)", () => {
    const parsed = parseTrendlyneSegmentsHtml(
      "<html><body><table><tr><th>Name</th><th>Qty</th></tr><tr><td>x</td><td>1</td></tr></table></body></html>",
    );
    expect(parsed.rows).toHaveLength(0);
    expect(parsed.tables).toBe(0);
    expect(parsed.skipped).toBe(0);
  });
});

describe("applySegmentSanity — verify-before-write bands", () => {
  const base = {
    segmentName: "S",
    periodEndKey: "2025-09-30",
    fy: 2026,
    quarter: 2,
    periodLabel: "Sep 2025",
  };

  test("an absurd revenue is REJECTED with its band reason; in-band siblings still land (per-field rejection)", () => {
    const sane = applySegmentSanity("TEST", [
      { ...base, segmentName: "Good", revenueCr: 99_000_000, patCr: 500, opmPct: 25 },
    ]);
    expect(sane.rows).toHaveLength(1);
    expect(sane.rows[0]).toMatchObject({ revenueCr: null, patCr: 500, opmPct: 25 });
    expect(sane.rejects).toHaveLength(1);
    expect(sane.rejects[0]).toMatchObject({
      ticker: "TEST",
      segmentName: "Good",
      periodEndKey: "2025-09-30",
      field: "revenueCr",
      value: 99_000_000,
    });
    expect(sane.rejects[0].band).toContain(SEGMENT_SANITY_BANDS.revenueCr.label);
  });

  test("out-of-band PAT and OPM are nulled; a row left with ALL THREE null is dropped", () => {
    const sane = applySegmentSanity("TEST", [
      { ...base, segmentName: "Good", revenueCr: 5000, patCr: -20_000_000, opmPct: 25 },
      { ...base, segmentName: "Negative", revenueCr: -50, patCr: 100, opmPct: null },
      { ...base, segmentName: "AllBad", revenueCr: 99_000_000, patCr: null, opmPct: 999 },
    ]);

    expect(sane.rows.map((r) => r.segmentName)).toEqual(["Good", "Negative"]);
    expect(sane.rows[0]).toMatchObject({ revenueCr: 5000, patCr: null, opmPct: 25 });
    expect(sane.rows[1]).toMatchObject({ revenueCr: null, patCr: 100 });
    expect(sane.rejects.map((r) => r.field)).toEqual(["patCr", "revenueCr", "revenueCr", "opmPct"]);
    expect(sane.rejects[0].band).toContain(SEGMENT_SANITY_BANDS.patCr.label);
  });

  test("blank (null) fields are honest absences — no reject, never touched", () => {
    const sane = applySegmentSanity("TEST", [{ ...base, revenueCr: null, patCr: null, opmPct: 4.5 }]);
    expect(sane.rows).toHaveLength(1);
    expect(sane.rejects).toHaveLength(0);
  });
});

describe("isSegmentFresh — the 200-day freshness window", () => {
  test("never swept → due; fresh within window; due past it; future-dated → fresh (anomaly, not chased)", () => {
    expect(SEGMENT_FRESH_DAYS).toBe(200);
    expect(isSegmentFresh(null, "2026-10-19")).toBe(false);
    expect(isSegmentFresh("2026-01-01", "2026-06-01")).toBe(true);
    expect(isSegmentFresh("2025-01-01", "2026-10-19")).toBe(false);
    expect(isSegmentFresh("2026-12-31", "2026-10-19")).toBe(true);
    expect(isSegmentFresh("not-a-date", "2026-10-19")).toBe(false);
  });
});

describe("persistSegmentResults — idempotent upserts on (ticker, periodEndKey, segmentName)", () => {
  test("first persist writes one row per (segment × quarter); identical re-persist churns NOTHING", async () => {
    const rows = parseTrendlyneSegmentsHtml(SEGMENT_PAGE).rows;
    const first = await persistSegmentResults("RELIANCE", rows, SEGMENT_SOURCE_URL);
    expect(first).toEqual({ ok: true, written: 4, updated: 0, unchanged: 0 });
    expect(segRows).toHaveLength(4);
    expect(upsertCreates).toBe(4);

    const again = await persistSegmentResults("RELIANCE", rows, SEGMENT_SOURCE_URL);
    expect(again).toEqual({ ok: true, written: 0, updated: 0, unchanged: 4 });
    expect(segRows).toHaveLength(4);
  });

  test("a changed value UPDATEs in place; a fresh NULL never clears a stored value", async () => {
    const rows = parseTrendlyneSegmentsHtml(SEGMENT_PAGE).rows;
    await persistSegmentResults("RELIANCE", rows, SEGMENT_SOURCE_URL);

    const restated = rows.map((r) =>
      r.segmentName === "Oil to Chemicals" && r.periodEndKey === "2025-09-30" ? { ...r, revenueCr: 147500 } : r,
    );
    const updatedRun = await persistSegmentResults("RELIANCE", restated, SEGMENT_SOURCE_URL);
    expect(updatedRun).toEqual({ ok: true, written: 0, updated: 1, unchanged: 3 });
    expect(segRows).toHaveLength(4);
    expect(segRows.find((r) => r.segmentName === "Oil to Chemicals" && r.periodEndKey === "2025-09-30")?.revenueCr).toBe(147500);

    const blanked = restated.map((r) => ({ ...r, patCr: null, opmPct: null }));
    const nulledRun = await persistSegmentResults("RELIANCE", blanked, SEGMENT_SOURCE_URL);
    expect(nulledRun).toEqual({ ok: true, written: 0, updated: 0, unchanged: 4 });
    const o2cSep = segRows.find((r) => r.segmentName === "Oil to Chemicals" && r.periodEndKey === "2025-09-30");
    expect(o2cSep?.patCr).toBe(13000);
    expect(o2cSep?.opmPct).toBe(12.5);
  });

  test("the unique key includes the ticker — another company's rows never collide", async () => {
    const rows = parseTrendlyneSegmentsHtml(SEGMENT_PAGE).rows;
    await persistSegmentResults("RELIANCE", rows, SEGMENT_SOURCE_URL);
    const other = await persistSegmentResults("TATASTEEL", rows, SEGMENT_SOURCE_URL);
    expect(other).toEqual({ ok: true, written: 4, updated: 0, unchanged: 0 });
    expect(segRows).toHaveLength(8);
    expect(new Set(segRows.map((r) => `${r.ticker}|${r.periodEndKey}|${r.segmentName}`)).size).toBe(8);
  });

  test("rows are NEVER deleted — a later persist never removes stored history", async () => {
    const rows = parseTrendlyneSegmentsHtml(SEGMENT_PAGE).rows;
    await persistSegmentResults("RELIANCE", rows, SEGMENT_SOURCE_URL);
    const before = segRows.length;

    const partial = rows.filter((r) => r.segmentName === "Retail");
    await persistSegmentResults("RELIANCE", partial, SEGMENT_SOURCE_URL);
    expect(segRows).toHaveLength(before);
  });
});

describe("fetchTrendlyneSegments — the house helper through the swapped global fetch", () => {
  test("HTTP 200 + fat page → html served from the slug URL", async () => {
    serveSegmentPage();
    const res = await fetchTrendlyneSegments("RELIANCE", "Reliance Industries");
    expect(res.html).toBe(SEGMENT_PAGE);
    expect(res.url).toBe(SEGMENT_SOURCE_URL);
    expect(res.note).toBeNull();
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe(SEGMENT_SOURCE_URL);
  });

  test("HTTP 405 on BOTH legs (the datacenter reality) → honest null + note, zero fabricated rows", async () => {
    fetchImpl = async () => new Response("Method Not Allowed", { status: 405 });
    const res = await fetchTrendlyneSegments("RELIANCE", "Reliance Industries");
    expect(res.html).toBeNull();
    expect(res.note).toContain("page unreachable from this network");
    expect(fetchCalls).toHaveLength(2);
  });

  test("a reachable-but-TINY payload is treated as unreachable (a block page, never a fabricated parse)", async () => {
    fetchImpl = async () => new Response("<html>tiny</html>", { status: 200 });
    const res = await fetchTrendlyneSegments("RELIANCE", "Reliance Industries");
    expect(res.html).toBeNull();
    expect(res.note).toContain("page unreachable");
    expect(fetchCalls).toHaveLength(2);
  });

  test("the 6h page cache holds a blocked outcome politely — a second non-force call re-fetches NOTHING", async () => {
    fetchImpl = async () => new Response("Method Not Allowed", { status: 405 });
    await fetchTrendlyneSegments("RELIANCE", "Reliance Industries");
    expect(fetchCalls).toHaveLength(2);
    const again = await fetchTrendlyneSegments("RELIANCE", "Reliance Industries");
    expect(again.html).toBeNull();
    expect(fetchCalls).toHaveLength(2);
  });
});

describe("runSegmentResultsSweep — one wave over the sandbox tables", () => {
  test("an explicit ticker: fetch → parse → sanity-gate → persist (idempotent on re-sweep)", async () => {
    seedCompany("RELIANCE", "Reliance Industries", 1_900_000);
    serveSegmentPage();

    const first = await runSegmentResultsSweep({ tickers: ["RELIANCE"], force: true, gapMs: 0 });
    expect(first.ok).toBe(true);
    expect(first).toMatchObject({ planned: 1, swept: 1, parsed: 1, written: 4, updated: 0, unchanged: 0, rejectedFields: 0 });
    expect(first.universe).toBe(1);
    expect(segRows).toHaveLength(4);
    expect(fetchCalls.map((c) => c.url)).toEqual([SEGMENT_SOURCE_URL]);

    const second = await runSegmentResultsSweep({ tickers: ["RELIANCE"], force: true, gapMs: 0 });
    expect(second).toMatchObject({ written: 0, updated: 0, unchanged: 4 });
    expect(segRows).toHaveLength(4);
    expect(fetchCalls).toHaveLength(1);
  });

  test("an explicit ticker outside the company universe is an honest note — nothing fabricated", async () => {
    seedCompany("RELIANCE", "Reliance Industries", 1_900_000);
    serveSegmentPage();
    const res = await runSegmentResultsSweep({ tickers: ["NOPE"], force: true, gapMs: 0 });
    expect(res.ok).toBe(true);
    expect(res.planned).toBe(0);
    expect(res.notes.some((n) => n.includes("NOPE: not in the terminal's company universe"))).toBe(true);
    expect(fetchCalls).toHaveLength(0);
    expect(segRows).toHaveLength(0);
  });

  test("non-force re-sweeps inside the 6-hour rate limit are refused honestly", async () => {
    seedCompany("RELIANCE", "Reliance Industries", 1_900_000);
    serveSegmentPage();
    await runSegmentResultsSweep({ tickers: ["RELIANCE"], force: true, gapMs: 0 });
    const limited = await runSegmentResultsSweep({ tickers: ["RELIANCE"], gapMs: 0 });
    expect(limited.ok).toBe(true);
    expect(limited.error).toContain("rate-limited");
    expect(limited.written).toBe(0);
  });

  test("a blocked page: swept but not parsed — a per-ticker note + an honest VerificationLog entry, no rows", async () => {
    seedCompany("RELIANCE", "Reliance Industries", 1_900_000);
    fetchImpl = async () => new Response("Method Not Allowed", { status: 405 });
    const res = await runSegmentResultsSweep({ tickers: ["RELIANCE"], force: true, gapMs: 0 });
    expect(res).toMatchObject({ ok: true, planned: 1, swept: 1, parsed: 0, written: 0 });
    expect(res.notes[0]).toContain("RELIANCE: page unreachable");
    expect(segRows).toHaveLength(0);
    const unreachable = verificationRows.find((v) => v.verdict === "UNVERIFIED" && String(v.reason).includes("unreachable"));
    expect(unreachable).toBeDefined();
  });

  test("a sanity-band reject inside the sweep is counted + logged, never written", async () => {
    seedCompany("RELIANCE", "Reliance Industries", 1_900_000);

    const poisoned = SEGMENT_PAGE.replace("<td>1,47,000</td>", "<td>99,000,000,000</td>");
    fetchImpl = async () => new Response(poisoned, { status: 200, headers: { "Content-Type": "text/html" } });
    const res = await runSegmentResultsSweep({ tickers: ["RELIANCE"], force: true, gapMs: 0 });
    expect(res.rejectedFields).toBeGreaterThanOrEqual(1);
    const o2cSep = segRows.find((r) => r.segmentName === "Oil to Chemicals" && r.periodEndKey === "2025-09-30");
    expect(o2cSep).toBeDefined();
    expect(o2cSep!.revenueCr).toBeNull();
    expect(o2cSep!.patCr).toBe(13000);
    const rejected = verificationRows.find((v) => v.verdict === "REJECTED" && v.field === "revenueCr");
    expect(rejected).toBeDefined();
    expect(String(rejected!.reason)).toContain("outside it");
  });
});

describe("segmentResultsSchedTick — the auto-fetch master switch gates the weekly slot", () => {

  const DUE_MONDAY_2115_IST = new Date("2026-10-19T15:45:00Z");
  const BEFORE_DUE_MONDAY_2114_IST = new Date("2026-10-19T15:44:00Z");
  const TUESDAY_IST = new Date("2026-10-20T04:00:00Z");

  test("master switch OFF (the owner's standing order) → honest no-op: zero network, zero rows, no marker", async () => {
    seedCompany("RELIANCE", "Reliance Industries", 1_900_000);
    autoFetchOn = false;
    await segmentResultsSchedTick(DUE_MONDAY_2115_IST);
    expect(fetchCalls).toHaveLength(0);
    expect(segRows).toHaveLength(0);
    expect(await getSegmentCompletedWeek()).toBeNull();
  });

  test("ON + stale marker + due slot → the sweep runs once and the ISO-week marker holds", async () => {
    seedCompany("RELIANCE", "Reliance Industries", 1_900_000);
    serveSegmentPage();
    autoFetchOn = true;

    const segmentFetchCount = () => fetchCalls.filter((c) => c.url.includes("/segments/")).length;

    await segmentResultsSchedTick(DUE_MONDAY_2115_IST);
    expect(segmentFetchCount()).toBe(1);
    expect(segRows).toHaveLength(4);
    expect(await getSegmentCompletedWeek()).toBe(isoWeekKey(DUE_MONDAY_2115_IST));

    await segmentResultsSchedTick(TUESDAY_IST);
    expect(segmentFetchCount()).toBe(1);
    expect(segRows).toHaveLength(4);
  });

  test("before the due window (Monday 21:14 IST) → no run even with the switch ON and a stale marker", async () => {
    seedCompany("RELIANCE", "Reliance Industries", 1_900_000);
    serveSegmentPage();
    autoFetchOn = true;
    await segmentResultsSchedTick(BEFORE_DUE_MONDAY_2114_IST);
    expect(fetchCalls).toHaveLength(0);
    expect(segRows).toHaveLength(0);
    expect(await getSegmentCompletedWeek()).toBeNull();
  });
});

describe("getSegmentResultsStatus — the honest data-status reader", () => {
  test("rows / companies / latest periodEndKey after one wave; empty before", async () => {
    const empty = await getSegmentResultsStatus();
    expect(empty).toMatchObject({ rows: 0, companies: 0, latestPeriodEndKey: null, inFlight: false });

    seedCompany("RELIANCE", "Reliance Industries", 1_900_000);
    serveSegmentPage();
    await runSegmentResultsSweep({ tickers: ["RELIANCE"], force: true, gapMs: 0 });
    const status = await getSegmentResultsStatus();
    expect(status).toMatchObject({ rows: 4, companies: 1, latestPeriodEndKey: "2025-09-30", inFlight: false });
    expect(status.lastSweepAt).not.toBeNull();
  });
});
