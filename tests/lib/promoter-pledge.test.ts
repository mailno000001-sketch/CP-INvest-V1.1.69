import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import { isoWeekKey } from "../../src/lib/engine/peer-benchmark-history";

interface SnapshotFixture {
  id: string;
  ticker: string;
  quarterLabel: string;
  promoterPct: number | null;
  fiiPct: number | null;
  diiPct: number | null;
  govtPct: number | null;
  publicPct: number | null;
  pledgePct: number | null;
  shareholdersCount: number | null;
  sourceUrl: string | null;
  capturedAt: Date;
}

interface CompanyFixture {
  id: string;
  ticker: string;
  name: string;
  marketCapCr: number | null;
}

interface FinancialYearFixture {
  id: string;
  companyId: string;
  year: number;
  promoterPledge: number | null;

  promoterHolding: number | null;
}

let snapRows: SnapshotFixture[] = [];
let companyRows: CompanyFixture[] = [];
let fyRows: FinancialYearFixture[] = [];
let appSettingRows: Array<{ key: string; value: string }> = [];
let verificationRows: Array<Record<string, unknown>> = [];
let upsertCreates = 0;

const fakeDb = {
  company: {
    findMany: async (args?: { where?: { ticker?: { in: string[] } } }) => {
      let rows = companyRows.slice();
      const wanted = args?.where?.ticker?.in;
      if (wanted) rows = rows.filter((c) => wanted.includes(c.ticker));
      return rows.map((c) => ({ ticker: c.ticker, name: c.name, marketCapCr: c.marketCapCr }));
    },
    findFirst: async (args: { where?: { ticker?: string } }) => {
      const row = args?.where?.ticker ? companyRows.find((c) => c.ticker === args.where?.ticker) : undefined;
      return row ? { id: row.id } : null;
    },
  },

  shareholdingSnapshot: {
    findMany: async (args?: {
      where?: { ticker?: string; pledgePct?: { not: null } | undefined };
      select?: { ticker?: boolean; quarterLabel?: boolean };
    }) => {
      let rows = snapRows.slice();
      if (args?.where?.ticker) rows = rows.filter((r) => r.ticker === args.where?.ticker);
      if (args?.where?.pledgePct !== undefined) rows = rows.filter((r) => r.pledgePct != null);
      return rows.map((r) =>
        args?.select?.ticker && args.select.quarterLabel
          ? { ticker: r.ticker, quarterLabel: r.quarterLabel }
          : { ...r },
      );
    },
    count: async (args?: { where?: { pledgePct?: { not: null } } }) => {
      const rows = args?.where?.pledgePct !== undefined ? snapRows.filter((r) => r.pledgePct != null) : snapRows;
      return rows.length;
    },
    groupBy: async (args?: { by: string[]; where?: { pledgePct?: { not: null } } }) => {
      const rows = args?.where?.pledgePct !== undefined ? snapRows.filter((r) => r.pledgePct != null) : snapRows;
      return [...new Set(rows.map((r) => r.ticker))].map((ticker) => ({
        ticker,
        _count: { _all: rows.filter((r) => r.ticker === ticker).length },
      }));
    },
    upsert: async (args: {
      where: { ticker_quarterLabel: { ticker: string; quarterLabel: string } };
      create: Omit<SnapshotFixture, "id" | "capturedAt">;
    }) => {
      const { ticker, quarterLabel } = args.where.ticker_quarterLabel;
      const existing = snapRows.find((r) => r.ticker === ticker && r.quarterLabel === quarterLabel);
      if (existing) return { ...existing };
      upsertCreates++;
      const row: SnapshotFixture = {
        id: `ss-${snapRows.length}`,
        capturedAt: new Date(),
        ...args.create,
        ticker,
        quarterLabel,
      };
      snapRows.push(row);
      return { ...row };
    },
    update: async (args: { where: { id: string }; data: Partial<SnapshotFixture> }) => {
      const row = snapRows.find((r) => r.id === args.where.id);
      if (row) Object.assign(row, args.data);
      return row ? { ...row } : null;
    },
  },

  financialYear: {
    count: async (args?: { where?: { promoterPledge?: { not: null } } }) => {
      const rows =
        args?.where?.promoterPledge !== undefined ? fyRows.filter((r) => r.promoterPledge != null) : fyRows;
      return rows.length;
    },
    updateMany: async (args: {
      where: {
        companyId: string;
        year: number;
        OR?: Array<{ promoterPledge: null } | { promoterPledge: { not: number } }>;
        promoterHolding?: null;
      };
      data: { promoterPledge?: number; promoterHolding?: number };
    }) => {
      const { companyId, year } = args.where;

      if (args.where.promoterHolding === null && args.data.promoterHolding != null) {
        let fills = 0;
        for (const row of fyRows) {
          if (row.companyId !== companyId || row.year !== year || row.promoterHolding != null) continue;
          row.promoterHolding = args.data.promoterHolding;
          fills++;
        }
        return { count: fills };
      }
      let count = 0;
      for (const row of fyRows) {
        if (row.companyId !== companyId || row.year !== year) continue;
        const matches =
          row.promoterPledge == null ||
          (args.where.OR ?? []).some((c) => {

            const clause = c as { promoterPledge?: { not?: number } | null };
            return (
              clause.promoterPledge != null &&
              typeof clause.promoterPledge === "object" &&
              "not" in clause.promoterPledge &&
              row.promoterPledge !== clause.promoterPledge.not
            );
          });
        if (matches) {
          row.promoterPledge = args.data.promoterPledge ?? null;
          count++;
        }
      }
      return { count };
    },
  },

  verificationLog: {
    createMany: async ({ data }: { data: Array<Record<string, unknown>> }) => {
      for (const d of data) verificationRows.push({ ...d, id: `vl-${verificationRows.length}` });
      return { count: data.length };
    },
    findMany: async (args: {
      where: { entityKind: string; entityKey: { startsWith: string }; verdict: string };
      select: { entityKey: boolean };
    }) => {
      const rows = verificationRows.filter(
        (r) =>
          r.entityKind === args.where.entityKind &&
          String(r.entityKey).startsWith(args.where.entityKey.startsWith) &&
          r.verdict === args.where.verdict,
      );
      return rows.map((r) => ({ entityKey: r.entityKey }));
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
    nowMs == null && process.env.CC_TEST_RUNNER === "1" ? 0 : realGraceRemainingMs(minGraceMs, nowMs),
});
mock.module("@/lib/boot-grace", bootGraceNoDefer);
mock.module(require.resolve("@/lib/boot-grace"), bootGraceNoDefer);

const SUT_PATH = require.resolve("../../src/lib/market-data/promoter-pledge");

const SHARED_VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
if (require.cache[SHARED_VERIFICATION_SERVICE_PATH]) delete require.cache[SHARED_VERIFICATION_SERVICE_PATH];

const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=promoter-pledge-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);
const SUT_FRESH = SUT_PATH + "?iso=promoter-pledge-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/promoter-pledge");
const {
  trendlynePledgeUrls,
  nsePledgeApiUrl,
  normalizeQuarterLabel,
  quarterEndLabelFor,
  quarterLabelSortKey,
  quarterLabelFy,
  parseTrendlynePledgeHtml,
  parseNsePledgeJson,
  pledgeValueInText,
  applyPledgeSanity,
  combinePledgeLegs,
  PROMOTER_PLEDGE_SANITY_BANDS,
  PLEDGE_CROSS_SOURCE_TOL_PP,
  isPromoterPledgeFresh,
  PROMOTER_PLEDGE_FRESH_DAYS,
  persistPromoterPledge,
  fetchTrendlynePledge,
  fetchNsePledge,
  runPromoterPledgeSweep,
  promoterPledgeSchedTick,
  getPromoterPledgeCompletedWeek,
  getPromoterPledgeStatus,
  __resetPromoterPledgeStateForTests,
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
<div class="breadcrumbs"><span>Home</span><span>Stocks</span><span>Vedanta Ltd</span><span>Pledge</span></div>
<div class="advert">Advertisement placeholder — the live page carries a tall banner here, plus
disclaimers, cookie notices and the site footer, all of which the parser must walk past to find
the quarterly pledge table below. This noise block exists so the fixture is honest about size:
the module rejects reachable-but-tiny payloads as block pages, and a real Trendlyne pledge page
is always far larger than the 2,000-byte floor.</div>
<div class="stock-header"><h1>Vedanta Ltd</h1><span>NSE: VEDL &middot; BSE: 500295</span>
<span>Sector: Metals &amp; Mining &middot; Diversified</span><span>Market Cap ₹1,50,000 Cr</span></div>
<div class="peer-strip"><span>Vedanta Ltd is a diversified natural-resources company. The
promoter group's shares carry encumbrances from past funding rounds; the quarterly pledge
series below tracks the % of promoter holding pledged as disclosed to the exchanges.</span></div>
<footer class="site-footer"><span>Trendlyne &middot; Markets Simplified &middot; Data is provided
as per exchange filings and company disclosures, delayed where applicable. This footer text is
fixture furniture and carries no analytical meaning of its own.</footer>`;

const PLEDGE_PAGE = `<html><body>${PAGE_NOISE}
<table class="plisttable">
<tr><th>Particulars</th><th>Sep 2025</th><th>Jun 2025</th><th>Mar 2025</th><th>Dec 2024</th></tr>
<tr><td>Promoters</td><td>56.31</td><td>56.31</td><td>56.37</td><td>56.37</td></tr>
<tr><td>Foreign Institutions</td><td>12.10</td><td>11.90</td><td>11.40</td><td>10.80</td></tr>
<tr><td>Promoters pledge %</td><td>18.64</td><td>18.64</td><td>23.91</td><td>&mdash;</td></tr>
<tr><td>Public</td><td>21.20</td><td>21.30</td><td>21.40</td><td>21.50</td></tr>
</table>
<table class="smalltable"><tr><th>Metric</th><th>Value</th></tr><tr><td>Pledged shares</td><td>sample</td></tr></table>
</body></html>`;

const DASH_PAGE = `<html><body>${PAGE_NOISE}
<table class="plisttable">
<tr><th>Particulars</th><th>Sep 2025</th><th>Jun 2025</th><th>Mar 2025</th></tr>
<tr><td>Promoters pledge %</td><td>&mdash;</td><td>&mdash;</td><td>&mdash;</td></tr>
</table>
</body></html>`;

const JUNK_PAGE = PLEDGE_PAGE.replace("<td>18.64</td><td>18.64</td>", "<td>18.64</td><td>1,024.00</td>");

const TILE_PAGE = `<html><body>${PAGE_NOISE}
<div class="pledge-tile"><span class="name">Promoter pledge</span> <span class="value">Pledged: 23.53%</span></div>
<footer class="site-footer"><div class="disclaimer">Data and information on this page is provided for
informational purposes only, and is not intended for trading purposes. The company shall not be
liable for any errors or delays in the content, or for any actions taken in reliance thereon.
The quarterly promoter-pledge table is unavailable for this name for the requested window; the
latest pledge percentage tile above reflects the most recent exchange disclosure on record and
is refreshed as new disclosures are published. All figures are as reported by the company to
the exchanges under the applicable disclosure regulations and cross-verified where possible.</div>
<div class="copyright">Copyright 2026 Trendlyne. All rights reserved. Terms of Use · Privacy Policy · Cookie Policy.</div></footer>
</body></html>`;

const PROSE_PAGE = `<html><body>${PAGE_NOISE}
<div class="note">The company's promoter pledge fell below the 10% regulatory threshold in the latest
quarter, a marked improvement from the prior year's disclosures.</div>
</body></html>`;

const NSE_JSON = JSON.stringify({
  data: [
    { symbol: "VEDL", date: "30-Sep-2025", pledgedPercentage: "18.64" },
    { symbol: "VEDL", date: "17-Jul-2025", pledgedPercentage: "19.10" },
    { symbol: "VEDL", date: "31-Mar-2025", pledgedPercentage: "45.20" },
  ],
});

const TL_SOURCE_URL = trendlynePledgeUrls("VEDL", "vedanta-ltd")[0]!;
const NSE_SOURCE_URL = nsePledgeApiUrl("VEDL");
expect(TL_SOURCE_URL).toBe("https://trendlyne.com/stocks/vedanta-ltd/VEDL/pledge/");
expect(NSE_SOURCE_URL).toBe("https://www.nseindia.com/api/corp-pledge?symbol=VEDL");

const serveTrendlynePage = (page: string = PLEDGE_PAGE): void => {
  fetchImpl = async (url: string) => {
    if (url.includes("trendlyne.com")) return new Response(page, { status: 200, headers: { "Content-Type": "text/html" } });
    if (url.includes("nseindia.com")) return new Response("[]", { status: 200 });
    return new Response("{}", { status: 200 });
  };
};

const serveNseJson = (): void => {
  fetchImpl = async (url: string) => {
    if (url.includes("/api/corp-pledge")) return new Response(NSE_JSON, { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("nseindia.com")) return new Response("<html>nse home</html>", { status: 200 });
    return new Response("{}", { status: 200 });
  };
};

const serveBothLegs = (): void => {
  fetchImpl = async (url: string) => {
    if (url.includes("trendlyne.com")) return new Response(PLEDGE_PAGE, { status: 200, headers: { "Content-Type": "text/html" } });
    if (url.includes("/api/corp-pledge")) return new Response(NSE_JSON, { status: 200, headers: { "Content-Type": "application/json" } });
    if (url.includes("nseindia.com")) return new Response("<html>nse home</html>", { status: 200 });
    return new Response("{}", { status: 200 });
  };
};

function seedCompany(ticker: string, name: string, marketCapCr: number): void {
  const id = `c${companyRows.length}`;
  companyRows.push({ id, ticker, name, marketCapCr });
  fyRows.push({ id: `fy-${id}-2026`, companyId: id, year: 2026, promoterPledge: null, promoterHolding: null });
  fyRows.push({ id: `fy-${id}-2025`, companyId: id, year: 2025, promoterPledge: null, promoterHolding: null });
}

const NSE_GLOBAL_KEY = "__ccPledgeNseCookies" as const;

beforeEach(() => {
  snapRows = [];
  companyRows = [];
  fyRows = [];
  appSettingRows = [];
  verificationRows = [];
  upsertCreates = 0;
  autoFetchOn = false;
  __resetPromoterPledgeStateForTests();

  delete (globalThis as typeof globalThis & Record<typeof NSE_GLOBAL_KEY, unknown>)[NSE_GLOBAL_KEY];

  realAutoFetch.resetContinuousSweepCoordinatorForTests();
});

describe("trendlynePledgeUrls / nsePledgeApiUrl — the two fetch legs", () => {
  test("Trendlyne chain: slug /pledge/ first, NSE-code-only /pledge/, then both /shareholding/ forms (deduped)", () => {
    expect(trendlynePledgeUrls(" vedl ", "Vedanta-Ltd")).toEqual([
      "https://trendlyne.com/stocks/vedanta-ltd/VEDL/pledge/",
      "https://trendlyne.com/stocks/VEDL/pledge/",
      "https://trendlyne.com/stocks/vedanta-ltd/VEDL/shareholding/",
      "https://trendlyne.com/stocks/VEDL/shareholding/",
    ]);

    expect(trendlynePledgeUrls("VEDL")).toEqual([
      "https://trendlyne.com/stocks/VEDL/pledge/",
      "https://trendlyne.com/stocks/VEDL/shareholding/",
    ]);
  });

  test("NSE corp-pledge API URL carries the upper-cased symbol", () => {
    expect(nsePledgeApiUrl("vedl")).toBe("https://www.nseindia.com/api/corp-pledge?symbol=VEDL");
  });
});

describe("normalizeQuarterLabel / quarterEndLabelFor / quarterLabelSortKey / quarterLabelFy", () => {
  test("every source label shape → screener's 'Mmm YYYY' key convention", () => {
    expect(normalizeQuarterLabel("Sep 2025")).toBe("Sep 2025");
    expect(normalizeQuarterLabel("Q2 FY27")).toBe("Sep 2026");
    expect(normalizeQuarterLabel("September 30, 2025")).toBe("Sep 2025");
    expect(normalizeQuarterLabel("Dec 2024")).toBe("Dec 2024");
    expect(normalizeQuarterLabel("not a quarter")).toBeNull();
  });

  test("as-on dates snap to their quarter END (the Indian disclosure convention)", () => {
    expect(quarterEndLabelFor(3, 2025)).toBe("Mar 2025");
    expect(quarterEndLabelFor(6, 2025)).toBe("Jun 2025");
    expect(quarterEndLabelFor(1, 2026)).toBe("Dec 2025");
    expect(quarterEndLabelFor(4, 2025)).toBe("Mar 2025");
    expect(quarterEndLabelFor(7, 2025)).toBe("Jun 2025");
    expect(quarterEndLabelFor(10, 2025)).toBe("Sep 2025");
    expect(quarterEndLabelFor(12, 2025)).toBe("Dec 2025");
  });

  test("sort keys are chronological; the FY mapping follows the Apr–Mar year", () => {
    expect(quarterLabelSortKey("Sep 2025")).toBe("2025-09");
    expect(quarterLabelSortKey("junk")).toBeNull();
    expect(quarterLabelFy("Sep 2025")).toBe(2026);
    expect(quarterLabelFy("Mar 2025")).toBe(2025);
    expect(quarterLabelFy("junk")).toBeNull();
  });
});

describe("parseTrendlynePledgeHtml — the quarterly pledge table", () => {
  test("a clean row: the TREND is captured (every quarter column), labels normalised; the promoter-holding row rides (lane 7), other series never touched", () => {
    const parsed = parseTrendlynePledgeHtml(PLEDGE_PAGE);
    expect(parsed.tables).toBe(1);
    expect(parsed.quarters).toEqual([
      { quarterLabel: "Sep 2025", pledgePct: 18.64, promoterPct: 56.31 },
      { quarterLabel: "Jun 2025", pledgePct: 18.64, promoterPct: 56.31 },
      { quarterLabel: "Mar 2025", pledgePct: 23.91, promoterPct: 56.37 },

      { quarterLabel: "Dec 2024", pledgePct: null, promoterPct: 56.37 },
    ]);

    expect(parsed.skipped).toBe(1);
    expect(parsed.tileLatest).toBeNull();
  });

  test("lane 7: a promoter-only row parses (pledgePct null, never a guessed 0); a page with ONLY a promoter row captures promoter-only quarters", () => {

    const promoterOnly = parseTrendlynePledgeHtml(
      PLEDGE_PAGE.replace("<tr><td>Promoters pledge %</td><td>18.64</td><td>18.64</td><td>23.91</td><td>&mdash;</td></tr>", ""),
    );
    expect(promoterOnly.quarters).toEqual([
      { quarterLabel: "Sep 2025", pledgePct: null, promoterPct: 56.31 },
      { quarterLabel: "Jun 2025", pledgePct: null, promoterPct: 56.31 },
      { quarterLabel: "Mar 2025", pledgePct: null, promoterPct: 56.37 },
      { quarterLabel: "Dec 2024", pledgePct: null, promoterPct: 56.37 },
    ]);
    expect(promoterOnly.skipped).toBe(0);

    const bothRows = parseTrendlynePledgeHtml(
      PLEDGE_PAGE.replace("<tr><td>Promoters</td><td>56.31</td><td>56.31</td><td>56.37</td><td>56.37</td></tr>", ""),
    );
    expect(bothRows.quarters).toEqual([
      { quarterLabel: "Sep 2025", pledgePct: 18.64, promoterPct: null },
      { quarterLabel: "Jun 2025", pledgePct: 18.64, promoterPct: null },
      { quarterLabel: "Mar 2025", pledgePct: 23.91, promoterPct: null },
    ]);
    expect(bothRows.skipped).toBe(1);
  });

  test("a '—' row → zero quarters (the source's honest blank — null, never a guessed 0)", () => {
    const parsed = parseTrendlynePledgeHtml(DASH_PAGE);
    expect(parsed.quarters).toHaveLength(0);
    expect(parsed.skipped).toBe(3);
    expect(parsed.tables).toBe(1);
    expect(parsed.tileLatest).toBeNull();
  });

  test("the 'Promoters pledge %' label style matches (unanchored) — the screener trap", () => {
    const html = PLEDGE_PAGE.replace("Promoters pledge %", "Pledging by promoters (%)");
    const parsed = parseTrendlynePledgeHtml(html);

    expect(parsed.quarters).toHaveLength(4);
    expect(parsed.quarters.filter((q) => q.pledgePct != null)).toHaveLength(3);
    expect(parsed.quarters.filter((q) => q.promoterPct != null)).toHaveLength(4);
  });

  test("a page with no quarterly table parses to ZERO quarters (shape drift is honest, never fabricated)", () => {
    const parsed = parseTrendlynePledgeHtml(
      "<html><body><table><tr><th>Name</th><th>Qty</th></tr><tr><td>x</td><td>1</td></tr></table></body></html>",
    );
    expect(parsed.quarters).toHaveLength(0);
    expect(parsed.tables).toBe(0);
    expect(parsed.skipped).toBe(0);
  });

  test("the latest-only TILE: a tight key→value window matches, prose NEVER does", () => {
    const tile = parseTrendlynePledgeHtml(TILE_PAGE);
    expect(tile.quarters).toHaveLength(0);
    expect(tile.tables).toBe(0);
    expect(tile.tileLatest).toBe(23.53);
    const prose = parseTrendlynePledgeHtml(PROSE_PAGE);
    expect(prose.tileLatest).toBeNull();
  });
});

describe("parseNsePledgeJson — the key-tolerant leg B parser", () => {
  test("a plausible payload: symbol-checked rows, as-on dates snapped, % field located by name", () => {
    const parsed = parseNsePledgeJson(NSE_JSON, "VEDL");
    expect(parsed.symbolMismatch).toBe(false);
    expect(parsed.quarters).toEqual([
      { quarterLabel: "Sep 2025", pledgePct: 18.64, promoterPct: null },
      { quarterLabel: "Jun 2025", pledgePct: 19.1, promoterPct: null },
      { quarterLabel: "Mar 2025", pledgePct: 45.2, promoterPct: null },
    ]);
    expect(parsed.rejected).toBe(0);
  });

  test("a symbol mismatch is rejected row-by-row — never stored under the wrong ticker", () => {
    const parsed = parseNsePledgeJson(
      JSON.stringify({ data: [{ symbol: "OTHERCO", date: "30-Sep-2025", pledgedPercentage: "18.64" }] }),
      "VEDL",
    );
    expect(parsed.symbolMismatch).toBe(true);
    expect(parsed.quarters).toHaveLength(0);
    expect(parsed.rejected).toBe(1);
  });

  test("non-JSON and array-less payloads parse to zero rows (honest, never fabricated)", () => {
    expect(parseNsePledgeJson("<html>blocked</html>", "VEDL").quarters).toHaveLength(0);
    expect(parseNsePledgeJson('{"nothing": "here"}', "VEDL").quarters).toHaveLength(0);
  });

  test("ISO dates and label periods are read too; a row without a readable period is counted, never guessed", () => {
    const parsed = parseNsePledgeJson(
      JSON.stringify([
        { symbol: "VEDL", period: "2026-01-05", pctPledged: 18.64 },
        { symbol: "VEDL", quarter: "Q2 FY26", pledgePercent: "20.00" },
        { symbol: "VEDL", pledgePercent: "22.00" },
      ]),
      "VEDL",
    );
    expect(parsed.quarters).toEqual([
      { quarterLabel: "Dec 2025", pledgePct: 18.64, promoterPct: null },
      { quarterLabel: "Sep 2025", pledgePct: 20, promoterPct: null },
    ]);
    expect(parsed.rejected).toBe(1);
  });
});

describe("pledgeValueInText — GATE 1, a value the source never printed is never written", () => {
  test("plain and fixed-decimal renderings count; an absent value fails", () => {
    expect(pledgeValueInText(18.64, "Promoters pledge % 18.64 —")).toBe(true);
    expect(pledgeValueInText(18.6, "pledge 18.60%")).toBe(true);
    expect(pledgeValueInText(18.64, "Pledged: 18,64")).toBe(false);
    expect(pledgeValueInText(23.53, "no numbers here")).toBe(false);
    expect(pledgeValueInText(Number.NaN, "23.53")).toBe(false);
  });
});

describe("applyPledgeSanity — GATE 2, the [0, 100] band", () => {
  test("0 and 100 are in-band edges; a >100 junk value is REJECTED with its band reason", () => {
    const sane = applyPledgeSanity("VEDL", [
      { quarterLabel: "Sep 2025", pledgePct: 0, promoterPct: null },
      { quarterLabel: "Jun 2025", pledgePct: 100, promoterPct: null },
      { quarterLabel: "Mar 2025", pledgePct: 1024, promoterPct: null },
    ]);
    expect(sane.quarters).toEqual([
      { quarterLabel: "Sep 2025", pledgePct: 0, promoterPct: null },
      { quarterLabel: "Jun 2025", pledgePct: 100, promoterPct: null },
    ]);
    expect(sane.rejects).toHaveLength(1);
    expect(sane.rejects[0]).toMatchObject({
      ticker: "VEDL",
      quarterLabel: "Mar 2025",
      value: 1024,
    });
    expect(sane.rejects[0].band).toContain(PROMOTER_PLEDGE_SANITY_BANDS.pledgePct.label);
  });

  test("a negative (accounting-parenthesised misread) is REJECTED too", () => {
    const sane = applyPledgeSanity("VEDL", [{ quarterLabel: "Sep 2025", pledgePct: -12.5, promoterPct: null }]);
    expect(sane.quarters).toHaveLength(0);
    expect(sane.rejects[0].value).toBe(-12.5);
  });

  test("lane 7: a >100 promoter % is rejected ALONE — the good pledge cell survives; a bad pledge cell never drops a good promoter %", () => {
    const sane = applyPledgeSanity("VEDL", [
      { quarterLabel: "Sep 2025", pledgePct: 18.64, promoterPct: 120 },
      { quarterLabel: "Jun 2025", pledgePct: 9999, promoterPct: 56.31 },
      { quarterLabel: "Mar 2025", pledgePct: 1024, promoterPct: 120 },
    ]);
    expect(sane.quarters).toEqual([
      { quarterLabel: "Sep 2025", pledgePct: 18.64, promoterPct: null },
      { quarterLabel: "Jun 2025", pledgePct: null, promoterPct: 56.31 },
    ]);

    expect(sane.rejects).toHaveLength(4);
    expect(sane.rejects.every((r) => r.band.includes(PROMOTER_PLEDGE_SANITY_BANDS.promoterPct.label) || r.band.includes(PROMOTER_PLEDGE_SANITY_BANDS.pledgePct.label))).toBe(true);
  });
});

describe("combinePledgeLegs — GATE 3, cross-source agreement", () => {
  const tlLeg = {
    source: "trendlyne" as const,
    quarters: [
      { quarterLabel: "Sep 2025", pledgePct: 18.64, promoterPct: null },
      { quarterLabel: "Jun 2025", pledgePct: 18.64, promoterPct: null },
      { quarterLabel: "Mar 2025", pledgePct: 23.91, promoterPct: null },
    ],
    tileLatest: null,
    note: "",
  };
  const nseLeg = {
    source: "nse" as const,
    quarters: [
      { quarterLabel: "Sep 2025", pledgePct: 18.64, promoterPct: null },
      { quarterLabel: "Jun 2025", pledgePct: 19.1, promoterPct: null },
      { quarterLabel: "Mar 2025", pledgePct: 45.2, promoterPct: null },
    ],
    tileLatest: null,
    note: "",
  };

  test("agreement within 0.5 pp → VERIFIED (the primary leg's value rides); conflict → EXCLUDED, never written", () => {
    const combined = combinePledgeLegs(tlLeg, nseLeg);
    expect(PLEDGE_CROSS_SOURCE_TOL_PP).toBe(0.5);
    expect(combined.crossChecked).toBe(2);
    expect(combined.conflicts).toEqual([{ quarterLabel: "Mar 2025", trendlyne: 23.91, nse: 45.2 }]);
    expect(combined.quarters).toEqual([
      { quarterLabel: "Jun 2025", pledgePct: 18.64, promoterPct: null, verified: true },
      { quarterLabel: "Sep 2025", pledgePct: 18.64, promoterPct: null, verified: true },
    ]);
    expect(combined.quarters.some((q) => q.quarterLabel === "Mar 2025")).toBe(false);
    expect(combined.latest).toEqual({ quarterLabel: "Sep 2025", pledgePct: 18.64, verified: true });
  });

  test("single-leg quarters land UNVERIFIED (unverifiable ≠ wrong); an empty both-sides → nothing", () => {
    const combined = combinePledgeLegs(tlLeg, null);
    expect(combined.quarters.every((q) => !q.verified)).toBe(true);
    expect(combined.crossChecked).toBe(0);
    expect(combinePledgeLegs(null, null).quarters).toHaveLength(0);
  });
});

describe("isPromoterPledgeFresh — the 200-day freshness window on the quarter END", () => {
  test("never swept → due; fresh within window; due past it; future-dated → fresh (anomaly, not chased)", () => {
    expect(PROMOTER_PLEDGE_FRESH_DAYS).toBe(200);
    expect(isPromoterPledgeFresh(null, "2026-10-19")).toBe(false);
    expect(isPromoterPledgeFresh("Jun 2026", "2026-10-19")).toBe(true);
    expect(isPromoterPledgeFresh("Sep 2025", "2026-10-19")).toBe(false);
    expect(isPromoterPledgeFresh("Dec 2026", "2026-10-19")).toBe(true);
    expect(isPromoterPledgeFresh("junk", "2026-10-19")).toBe(false);
  });
});

describe("persistPromoterPledge — idempotent upserts + the FY write-back", () => {
  const urls = { trendlyne: TL_SOURCE_URL, nse: NSE_SOURCE_URL };
  const combined = (quarters: Array<{ quarterLabel: string; pledgePct: number | null; verified: boolean; promoterPct?: number | null }>) => ({
    quarters: quarters.map((q) => ({
      quarterLabel: q.quarterLabel,
      pledgePct: q.pledgePct,
      promoterPct: q.promoterPct ?? null,
      verified: q.verified,
    })),
    conflicts: [],
    crossChecked: 0,
    latest: null,
  });

  test("first persist writes pledge-ONLY cells on the (ticker, quarterLabel) key; the FY write-back fills FinancialYear.promoterPledge", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    const first = await persistPromoterPledge(
      "VEDL",
      combined([
        { quarterLabel: "Jun 2025", pledgePct: 18.64, verified: false },
        { quarterLabel: "Sep 2025", pledgePct: 18.64, verified: false },
      ]),
      urls,
    );
    expect(first).toMatchObject({ ok: true, written: 2, updated: 0, unchanged: 0, protectedVerified: 0 });

    expect(first.fyCellsWritten).toBe(1);
    expect(snapRows).toHaveLength(2);
    const jun = snapRows.find((r) => r.quarterLabel === "Jun 2025");
    expect(jun).toMatchObject({ ticker: "VEDL", pledgePct: 18.64, promoterPct: null, sourceUrl: TL_SOURCE_URL });
    const fy = fyRows.find((r) => r.year === 2026);
    expect(fy?.promoterPledge).toBe(18.64);
  });

  test("identical replay churns NOTHING (the unique key never duplicates)", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    await persistPromoterPledge(
      "VEDL",
      combined([
        { quarterLabel: "Jun 2025", pledgePct: 18.64, verified: false },
        { quarterLabel: "Sep 2025", pledgePct: 18.64, verified: false },
      ]),
      urls,
    );
    const again = await persistPromoterPledge(
      "VEDL",
      combined([{ quarterLabel: "Jun 2025", pledgePct: 18.64, verified: false }]),
      urls,
    );
    expect(again).toMatchObject({ ok: true, written: 0, updated: 0, unchanged: 1 });
    expect(snapRows).toHaveLength(2);
    expect(upsertCreates).toBe(2);
  });

  test("the never-overwrite rule: a stored VERIFIED quarter is protected from a differing single-source value; a VERIFIED fresh value still wins", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);

    await persistPromoterPledge("VEDL", combined([{ quarterLabel: "Sep 2025", pledgePct: 18.64, verified: true }]), urls);
    expect(snapRows.find((r) => r.quarterLabel === "Sep 2025")?.pledgePct).toBe(18.64);
    const verifiedLogs = verificationRows.filter((v) => v.verdict === "VERIFIED");
    expect(verifiedLogs).toHaveLength(1);

    const guarded = await persistPromoterPledge(
      "VEDL",
      combined([{ quarterLabel: "Sep 2025", pledgePct: 25.5, verified: false }]),
      urls,
    );
    expect(guarded.protectedVerified).toBe(1);
    expect(guarded.written + guarded.updated).toBe(0);
    expect(snapRows.find((r) => r.quarterLabel === "Sep 2025")?.pledgePct).toBe(18.64);
    const keptLog = verificationRows.find(
      (v) => v.verdict === "REJECTED" && String(v.reason).includes("never overwritten by an unverified one"),
    );
    expect(keptLog).toBeDefined();

    const refreshed = await persistPromoterPledge(
      "VEDL",
      combined([{ quarterLabel: "Sep 2025", pledgePct: 20.0, verified: true }]),
      urls,
    );
    expect(refreshed.updated).toBe(1);
    expect(snapRows.find((r) => r.quarterLabel === "Sep 2025")?.pledgePct).toBe(20);

    expect(fyRows.find((r) => r.year === 2026)?.promoterPledge).toBe(20);
  });

  test("a standard merge: a fresh single-source value refreshes a stored single-source value; screener's cells are never touched", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);

    snapRows.push({
      id: "ss-seeded",
      ticker: "VEDL",
      quarterLabel: "Jun 2025",
      promoterPct: 56.31,
      fiiPct: 12.1,
      diiPct: 4.2,
      govtPct: null,
      publicPct: 21.2,
      pledgePct: null,
      shareholdersCount: 3_000_000,
      sourceUrl: "https://screener.in/company/VEDL/",
      capturedAt: new Date(),
    });
    const res = await persistPromoterPledge(
      "VEDL",
      combined([
        { quarterLabel: "Jun 2025", pledgePct: 18.64, verified: false },
        { quarterLabel: "Jun 2026", pledgePct: 15.0, verified: false },
      ]),
      urls,
    );
    expect(res).toMatchObject({ written: 1, updated: 1, unchanged: 0 });
    const jun = snapRows.find((r) => r.quarterLabel === "Jun 2025");
    expect(jun?.pledgePct).toBe(18.64);
    expect(jun?.promoterPct).toBe(56.31);
    expect(jun?.shareholdersCount).toBe(3_000_000);
    expect(res.fyCellsWritten).toBe(1);
  });

  test("the unique key includes the ticker — another company's rows never collide", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    seedCompany("TATASTEEL", "Tata Steel Ltd", 200_000);
    await persistPromoterPledge("VEDL", combined([{ quarterLabel: "Sep 2025", pledgePct: 18.64, verified: false }]), urls);
    const other = await persistPromoterPledge(
      "TATASTEEL",
      combined([{ quarterLabel: "Sep 2025", pledgePct: 4.2, verified: false }]),
      urls,
    );
    expect(other.written).toBe(1);
    expect(new Set(snapRows.map((r) => `${r.ticker}|${r.quarterLabel}`)).size).toBe(2);
  });

  test("lane 7: a fresh promoter % FILLS a null cell; the FY promoterHolding write-back is FILL-ONLY (a stored screener FY value is never overwritten)", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);

    snapRows.push({
      id: "ss-seeded-promo",
      ticker: "VEDL",
      quarterLabel: "Sep 2025",
      promoterPct: null,
      fiiPct: 12.1,
      diiPct: 4.2,
      govtPct: null,
      publicPct: 21.2,
      pledgePct: null,
      shareholdersCount: null,
      sourceUrl: "https://screener.in/company/VEDL/",
      capturedAt: new Date(),
    });
    fyRows.find((r) => r.year === 2026)!.promoterHolding = 55.0;

    const res = await persistPromoterPledge(
      "VEDL",
      combined([
        { quarterLabel: "Sep 2025", pledgePct: 18.64, verified: false, promoterPct: 56.31 },
        { quarterLabel: "Mar 2025", pledgePct: null, verified: false, promoterPct: 52.0 },
      ]),
      urls,
    );
    expect(res.promoterCellsFilled).toBe(1);
    expect(res.promoterConflicts).toBe(0);
    expect(snapRows.find((r) => r.quarterLabel === "Sep 2025")?.promoterPct).toBe(56.31);
    expect(snapRows.find((r) => r.quarterLabel === "Mar 2025")?.promoterPct).toBe(52);

    expect(fyRows.find((r) => r.year === 2026)?.promoterHolding).toBe(55);
    expect(res.promoterFyCells).toBe(1);
    expect(fyRows.find((r) => r.year === 2025)?.promoterHolding).toBe(52);
    const unverified = verificationRows.find((v) => v.field === "promoterPct" && v.verdict === "UNVERIFIED");
    expect(unverified).toBeDefined();
  });

  test("lane 7: a fresh promoter % DIFFERING from a stored (screener) value → REJECTED, the stored reading keeps its rank (never a coin flip)", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    snapRows.push({
      id: "ss-seeded-conflict",
      ticker: "VEDL",
      quarterLabel: "Sep 2025",
      promoterPct: 56.31,
      fiiPct: null,
      diiPct: null,
      govtPct: null,
      publicPct: null,
      pledgePct: null,
      shareholdersCount: null,
      sourceUrl: "https://screener.in/company/VEDL/",
      capturedAt: new Date(),
    });
    const res = await persistPromoterPledge(
      "VEDL",
      combined([{ quarterLabel: "Sep 2025", pledgePct: 18.64, verified: false, promoterPct: 60.0 }]),
      urls,
    );
    expect(res.promoterCellsFilled).toBe(0);
    expect(res.promoterConflicts).toBe(1);
    expect(snapRows.find((r) => r.quarterLabel === "Sep 2025")?.promoterPct).toBe(56.31);
    const rejected = verificationRows.find((v) => v.field === "promoterPct" && v.verdict === "REJECTED");
    expect(rejected).toBeDefined();
    expect(String(rejected?.reason)).toContain("KEPT");

    expect(snapRows.find((r) => r.quarterLabel === "Sep 2025")?.pledgePct).toBe(18.64);
  });

  test("lane 7: a promoter-ONLY quarter creates the row without a pledge cell (null, never a guessed 0); a pledge-ONLY quarter never touches the promoter cell", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    const res = await persistPromoterPledge(
      "VEDL",
      combined([{ quarterLabel: "Sep 2025", pledgePct: null, verified: false, promoterPct: 56.31 }]),
      urls,
    );
    expect(res.written).toBe(1);
    expect(res.updated).toBe(0);
    expect(snapRows.find((r) => r.quarterLabel === "Sep 2025")?.pledgePct).toBeNull();
    expect(snapRows.find((r) => r.quarterLabel === "Sep 2025")?.promoterPct).toBe(56.31);
    expect(res.fyCellsWritten).toBe(0);
    expect(res.promoterFyCells).toBe(1);
  });
});

describe("fetchTrendlynePledge / fetchNsePledge — the house helper through the swapped global fetch", () => {
  test("HTTP 200 + fat page → text served from the slug /pledge/ URL (first leg of the chain)", async () => {
    serveTrendlynePage();
    const res = await fetchTrendlynePledge("VEDL", "Vedanta Ltd");
    expect(res.text).toBe(PLEDGE_PAGE);
    expect(res.url).toBe(TL_SOURCE_URL);
    expect(res.note).toBeNull();
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe(TL_SOURCE_URL);
  });

  test("HTTP 405 on ALL Trendlyne legs (the documented datacenter reality) → honest AWS-WAF label, zero fabricated rows", async () => {
    fetchImpl = async () => new Response("Human Verification", { status: 405 });
    const res = await fetchTrendlynePledge("VEDL", "Vedanta Ltd");
    expect(res.text).toBeNull();
    expect(res.note).toContain("HTTP 405 bot-challenge wall (AWS WAF)");
    expect(fetchCalls).toHaveLength(4);
  });

  test("NSE 403 → the honest Akamai edge label (exchange-feeds probes agree)", async () => {
    fetchImpl = async (url: string) =>
      url.includes("nseindia.com")
        ? new Response("Access Denied", { status: 403 })
        : new Response("{}", { status: 200 });
    const res = await fetchNsePledge("VEDL");
    expect(res.text).toBeNull();
    expect(res.note).toContain("HTTP 403 blocked at the edge (Akamai)");
    expect(fetchCalls).toHaveLength(2);
  });

  test("NSE 200 JSON → the payload served", async () => {
    serveNseJson();
    const res = await fetchNsePledge("VEDL");
    expect(res.text).toBe(NSE_JSON);
    expect(res.note).toBeNull();
  });

  test("the 6h caches hold outcomes politely — second non-force calls re-fetch NOTHING", async () => {
    fetchImpl = async () => new Response("Human Verification", { status: 405 });
    await fetchTrendlynePledge("VEDL", "Vedanta Ltd");
    expect(fetchCalls).toHaveLength(4);
    const again = await fetchTrendlynePledge("VEDL", "Vedanta Ltd");
    expect(again.text).toBeNull();
    expect(fetchCalls).toHaveLength(4);

    fetchImpl = async (url: string) =>
      url.includes("nseindia.com")
        ? new Response("Access Denied", { status: 403 })
        : new Response("{}", { status: 200 });
    await fetchNsePledge("VEDL");
    const nseAgain = await fetchNsePledge("VEDL");
    expect(nseAgain.text).toBeNull();

  });
});

describe("runPromoterPledgeSweep — one wave over the sandbox tables", () => {
  test("an explicit ticker, both legs agreeing: parse → gates → cross-check → persist (VERIFIED writes + FY write-back)", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    serveBothLegs();

    const first = await runPromoterPledgeSweep({ tickers: ["VEDL"], force: true, gapMs: 0 });
    expect(first.ok).toBe(true);
    expect(first).toMatchObject({
      planned: 1,
      swept: 1,
      parsed: 1,
      written: 3,
      updated: 0,
      unchanged: 0,
      rejected: 0,
      conflicts: 1,
      crossChecked: 2,
      protectedVerified: 0,
      fyCellsWritten: 1,
      universe: 1,
    });
    expect(snapRows).toHaveLength(3);
    expect(snapRows.map((r) => r.quarterLabel).sort()).toEqual(["Dec 2024", "Jun 2025", "Sep 2025"]);
    expect(fyRows.find((r) => r.year === 2026)?.promoterPledge).toBe(18.64);

    expect(fyRows.find((r) => r.year === 2025)?.promoterHolding).toBe(56.37);

    expect(first.notes[0]).toContain("VEDL: Trendlyne pledge page served 4 quarter(s)");
    expect(first.notes[0]).toContain("NSE corp-pledge API served 3 quarter(s)");

    const conflictLog = verificationRows.find((v) => v.verdict === "REJECTED" && String(v.reason).includes("disagree beyond"));
    expect(conflictLog).toBeDefined();
    expect(conflictLog?.entityKey).toBe("VEDL|Mar 2025");

    expect(fetchCalls.map((c) => c.url)).toEqual([TL_SOURCE_URL, "https://www.nseindia.com/", NSE_SOURCE_URL]);

    const second = await runPromoterPledgeSweep({ tickers: ["VEDL"], force: true, gapMs: 0 });
    expect(second).toMatchObject({ written: 0, updated: 0, unchanged: 2, conflicts: 1 });
    expect(snapRows).toHaveLength(3);
    expect(fetchCalls).toHaveLength(3);
  });

  test("a conflicting two-source case writes NOTHING for the conflicting quarter (log, never write)", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);

    const conflictOnly = JSON.stringify({ data: [{ symbol: "VEDL", date: "31-Mar-2025", pledgedPercentage: "45.20" }] });
    fetchImpl = async (url: string) => {
      if (url.includes("trendlyne.com")) return new Response(PLEDGE_PAGE, { status: 200 });
      if (url.includes("/api/corp-pledge")) return new Response(conflictOnly, { status: 200 });
      return new Response("<html>nse home</html>", { status: 200 });
    };
    const res = await runPromoterPledgeSweep({ tickers: ["VEDL"], force: true, gapMs: 0 });
    expect(res.conflicts).toBe(1);
    expect(res.written).toBe(3);
    expect(snapRows.find((r) => r.quarterLabel === "Mar 2025")).toBeUndefined();

    expect(snapRows.map((r) => r.quarterLabel)).not.toContain("Mar 2025");
  });

  test("a >100 junk cell inside the sweep is band-rejected, logged, never written (in-band siblings still land)", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    serveTrendlynePage(JUNK_PAGE);
    const res = await runPromoterPledgeSweep({ tickers: ["VEDL"], force: true, gapMs: 0 });
    expect(res.rejected).toBe(1);

    expect(res.written).toBe(4);
    const jun = snapRows.find((r) => r.quarterLabel === "Jun 2025");
    expect(jun).toBeDefined();
    expect(jun?.pledgePct).toBeNull();
    expect(jun?.promoterPct).toBe(56.31);
    const rejected = verificationRows.find((v) => v.verdict === "REJECTED" && v.field === "pledgePct" && String(v.reason).includes("outside it"));
    expect(rejected).toBeDefined();
    expect(rejected?.entityKey).toBe("VEDL|Jun 2025");
  });

  test("both legs blocked (the datacenter reality): swept but nothing parsed — honest per-source notes, no rows", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    fetchImpl = async (url: string) =>
      url.includes("trendlyne.com")
        ? new Response("Human Verification", { status: 405 })
        : new Response("Access Denied", { status: 403 });
    const res = await runPromoterPledgeSweep({ tickers: ["VEDL"], force: true, gapMs: 0 });
    expect(res).toMatchObject({ ok: true, planned: 1, swept: 1, parsed: 0, written: 0, fyCellsWritten: 0 });
    expect(res.notes[0]).toContain("VEDL: Trendlyne pledge page: HTTP 405 bot-challenge wall (AWS WAF)");
    expect(res.notes[0]).toContain("NSE corp-pledge API: HTTP 403 blocked at the edge (Akamai)");
    expect(snapRows).toHaveLength(0);
    const unreachable = verificationRows.find((v) => String(v.reason).includes("no quarter parsed this pass"));
    expect(unreachable).toBeDefined();
  });

  test("a tile-only page: observed and logged, NEVER persisted (the quarter would be a guess)", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    serveTrendlynePage(TILE_PAGE);
    const res = await runPromoterPledgeSweep({ tickers: ["VEDL"], force: true, gapMs: 0 });
    expect(res.parsed).toBe(1);
    expect(res.written).toBe(0);
    expect(snapRows).toHaveLength(0);
    expect(fyRows.every((r) => r.promoterPledge == null)).toBe(true);
    expect(res.notes[0]).toContain("latest-only tile 23.53% observed, NOT persisted");
  });

  test("an explicit ticker outside the company universe is an honest note — nothing fabricated", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    serveBothLegs();
    const res = await runPromoterPledgeSweep({ tickers: ["NOPE"], force: true, gapMs: 0 });
    expect(res.ok).toBe(true);
    expect(res.planned).toBe(0);
    expect(res.notes.some((n) => n.includes("NOPE: not in the terminal's company universe"))).toBe(true);
    expect(snapRows).toHaveLength(0);
  });

  test("non-force re-sweeps inside the 6-hour rate limit are refused honestly", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    serveBothLegs();
    await runPromoterPledgeSweep({ tickers: ["VEDL"], force: true, gapMs: 0 });
    const limited = await runPromoterPledgeSweep({ tickers: ["VEDL"], gapMs: 0 });
    expect(limited.ok).toBe(true);
    expect(limited.error).toContain("rate-limited");
    expect(limited.written).toBe(0);
  });

  test("the default wave takes the due universe in bounded, largest-first waves (remaining is honest)", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    seedCompany("TATASTEEL", "Tata Steel Ltd", 900_000);
    seedCompany("IRB", "IRB Infrastructure Ltd", 60_000);

    snapRows.push({
      id: "ss-irb",
      ticker: "IRB",
      quarterLabel: "Jun 2026",
      promoterPct: null,
      fiiPct: null,
      diiPct: null,
      govtPct: null,
      publicPct: null,
      pledgePct: 51.0,
      shareholdersCount: null,
      sourceUrl: null,
      capturedAt: new Date(),
    });
    fetchImpl = async () => new Response("Human Verification", { status: 405 });
    const res = await runPromoterPledgeSweep({ force: true, gapMs: 0 });
    expect(res).toMatchObject({ universe: 3, planned: 2, swept: 2, remaining: 0 });

    const tlCalls = fetchCalls.filter((c) => c.url.includes("trendlyne.com/stocks/"));
    expect(tlCalls[0].url).toContain("TATASTEEL");
    expect(tlCalls[tlCalls.length - 1].url).toContain("VEDL");
  });
});

describe("promoterPledgeSchedTick — the auto-fetch master switch gates the weekly slot", () => {

  const DUE_MONDAY_2130_IST = new Date("2026-10-19T16:00:00Z");
  const BEFORE_DUE_MONDAY_2129_IST = new Date("2026-10-19T15:59:00Z");
  const TUESDAY_IST = new Date("2026-10-20T04:00:00Z");

  test("master switch OFF (the owner's standing order) → honest no-op: zero network, zero rows, no marker", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    autoFetchOn = false;
    await promoterPledgeSchedTick(DUE_MONDAY_2130_IST);
    expect(fetchCalls).toHaveLength(0);
    expect(snapRows).toHaveLength(0);
    expect(await getPromoterPledgeCompletedWeek()).toBeNull();
  });

  test("ON + stale marker + due slot → the sweep runs once and the ISO-week marker holds", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    serveBothLegs();
    autoFetchOn = true;

    await promoterPledgeSchedTick(DUE_MONDAY_2130_IST);
    expect(fetchCalls).toHaveLength(3);
    expect(snapRows).toHaveLength(3);
    expect(await getPromoterPledgeCompletedWeek()).toBe(isoWeekKey(DUE_MONDAY_2130_IST));

    await promoterPledgeSchedTick(TUESDAY_IST);
    expect(fetchCalls).toHaveLength(3);
    expect(snapRows).toHaveLength(3);
  });

  test("before the due window (Monday 21:29 IST) → no run even with the switch ON and a stale marker", async () => {
    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    serveBothLegs();
    autoFetchOn = true;
    await promoterPledgeSchedTick(BEFORE_DUE_MONDAY_2129_IST);
    expect(fetchCalls).toHaveLength(0);
    expect(snapRows).toHaveLength(0);
    expect(await getPromoterPledgeCompletedWeek()).toBeNull();
  });
});

describe("getPromoterPledgeStatus — the honest data-status reader", () => {
  test("rows / companies / latest quarter / FY cells after one wave; empty before", async () => {
    const empty = await getPromoterPledgeStatus();
    expect(empty).toMatchObject({ rows: 0, companies: 0, latestQuarterLabel: null, fyCellsFilled: 0, inFlight: false });

    seedCompany("VEDL", "Vedanta Ltd", 150_000);
    serveBothLegs();
    await runPromoterPledgeSweep({ tickers: ["VEDL"], force: true, gapMs: 0 });
    const status = await getPromoterPledgeStatus();
    expect(status).toMatchObject({

      rows: 2,
      companies: 1,
      latestQuarterLabel: "Sep 2025",
      fyCellsFilled: 1,
      inFlight: false,
    });
    expect(status.lastSweepAt).not.toBeNull();
  });
});
