import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

interface RatingRowFixture {
  id: string;
  ticker: string;
  agency: string;
  action: string;
  rating: string;
  outlook: string | null;
  dateKey: string;
  sourceUrl: string | null;

  rationale: string | null;
  rationaleUrl: string | null;
  createdAt: Date;
}

let ratingRows: RatingRowFixture[] = [];
let verificationRows: Array<Record<string, unknown>> = [];

let liveStockRows: Array<{ ticker: string; name: string; sector: string | null; marketCapCr: number | null; type: string }> = [];
let companyRows: Array<{ ticker: string; name: string; sector: string | null; marketCapCr: number | null }> = [];

const fakeDb = {
  ratingActionRow: {
    findMany: async (args: {
      where: {
        ticker?: { in: string[] };
        agency?: { in: string[] };
        dateKey: { in: string[] } | { gte: string };
        rationale?: null;
        sourceUrl?: { not: null };
      };
      orderBy?: { dateKey: "asc" | "desc" };
      take?: number;
      select?: Record<string, boolean>;
    }) => {

      if (!args.where.ticker) {
        let rows = ratingRows.filter(
          (r) =>
            typeof args.where.dateKey === "object" &&
            !("in" in args.where.dateKey) &&
            r.dateKey >= args.where.dateKey.gte &&
            r.rationale == null &&
            r.sourceUrl != null,
        );
        rows = rows.sort((a, b) => (a.dateKey < b.dateKey ? 1 : a.dateKey > b.dateKey ? -1 : 0));
        rows = args.take ? rows.slice(0, args.take) : rows;
        return rows.map((r) => ({ id: r.id, sourceUrl: r.sourceUrl, ticker: r.ticker }));
      }
      const rows = ratingRows.filter(
        (r) =>
          args.where.ticker!.in.includes(r.ticker) &&
          args.where.agency?.in.includes(r.agency) &&
          typeof args.where.dateKey === "object" &&
          "in" in args.where.dateKey &&
          args.where.dateKey.in.includes(r.dateKey),
      );
      return rows.map((r) => ({
        ticker: r.ticker,
        agency: r.agency,
        dateKey: r.dateKey,
        rating: r.rating,
        action: r.action,
      }));
    },
    createMany: async (args: { data: Array<Omit<RatingRowFixture, "id" | "createdAt">> }) => {
      for (const d of args.data) {
        ratingRows.push({ id: `r${ratingRows.length}`, createdAt: new Date(), ...d, rationale: null, rationaleUrl: null });
      }
      return { count: args.data.length };
    },
    count: async () => ratingRows.length,

    update: async (args: { where: { id: string }; data: Partial<RatingRowFixture> }) => {
      const row = ratingRows.find((r) => r.id === args.where.id);
      if (row) Object.assign(row, args.data);
      return row ? { ...row } : null;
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

  liveStock: {
    findMany: async (args: { where: { type: string }; select: Record<string, boolean> }) =>
      liveStockRows
        .filter((r) => r.type === args.where.type)
        .map((r) => ({ ticker: r.ticker, name: r.name, sector: r.sector, marketCapCr: r.marketCapCr })),
  },
  company: {
    findMany: async (_args: { select: Record<string, boolean> }) =>
      companyRows.map((r) => ({ ticker: r.ticker, name: r.name, sector: r.sector, marketCapCr: r.marketCapCr })),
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

const RESOLVER_PATH = require.resolve("../../src/lib/market-data/company-resolver");
const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");
for (const p of [RESOLVER_PATH, CACHE_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
try {
  (await import(CACHE_PATH)).cacheClear();
} catch {

}

const SUT_PATH = require.resolve("../../src/lib/market-data/rating-actions");

const SHARED_VERIFICATION_SERVICE_PATH = require.resolve("../../src/lib/market-data/verification-service");
if (require.cache[SHARED_VERIFICATION_SERVICE_PATH]) delete require.cache[SHARED_VERIFICATION_SERVICE_PATH];

const FRESH_RESOLVER = await import(RESOLVER_PATH + "?iso=rating-actions-resolver-bind");
FRESH_RESOLVER.resetResolverCacheForTests();
const resolverMaskFactory = () => ({ ...FRESH_RESOLVER });
mock.module(RESOLVER_PATH, resolverMaskFactory);
mock.module("@/lib/market-data/company-resolver", resolverMaskFactory);
const FRESH_VERIF = await import(
  require.resolve("@/lib/market-data/verification-service") + "?iso=rating-actions-verif-bind"
);
const verifMaskFactory = () => ({ ...FRESH_VERIF });
mock.module(require.resolve("@/lib/market-data/verification-service"), verifMaskFactory);
mock.module("@/lib/market-data/verification-service", verifMaskFactory);
const SUT_FRESH = SUT_PATH + "?iso=rating-actions-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const svc = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/rating-actions");
const {
  parseRatingActionWord,
  splitCompanyTickerCell,
  parseRatingActionsHtml,
  parseRatingRationaleHtml,
  runRatingRationalesPass,
  verifyRatingRow,
  runRatingActionsSweep,
  ratingActionsAutoTick,
  getLastRatingActionsSweepMs,
  TRENDLYNE_RATINGS_URL,
  RATING_ACTIONS_WINDOW_DAYS,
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
    return new Response("", { status: 405 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fetchImpl = null;
});

beforeEach(() => {
  ratingRows = [];
  verificationRows = [];
  autoFetchOn = false;

  liveStockRows = [];
  companyRows = [{ ticker: "HDFCBANK", name: "HDFC Bank & Co", sector: "Banks", marketCapCr: 900000 }];
  (globalThis as unknown as Record<string, unknown>).__ccRatingActionsSweep = {
    sweepInFlight: null,
    lastSweepAtMs: 0,
    timer: null,
    armed: false,
    lastSlotKey: null,
    lastAutoSweepAtMs: null,
  };

  (globalThis as unknown as Record<string, unknown>).__ratingRationalesState = {
    inflight: null,
    lastRunMs: 0,
  };
});

const HUB_HTML = `
<html><body>
<table class="widget"><tr><th>Company</th><th>Close</th><th>Change</th></tr>
<tr><td>Some Company</td><td>1,234.50</td><td>+2.3%</td></tr></table>
<table class="ratings">
<tr><th>Company</th><th>Agency</th><th>Action</th><th>Rating</th><th>Outlook</th><th>Date</th></tr>
<tr><td>Reliance Industries (RELIANCE)</td><td>CRISIL</td><td>Downgraded</td><td>AA-</td><td>Negative</td><td>06-Feb-2026</td></tr>
<tr><td>HDFC Bank &amp; Co</td><td>ICRA</td><td>Reaffirmed</td><td>AAA</td><td>Stable</td><td>05-Feb-2026</td></tr>
<tr><td>Tata Power Company</td><td>CARE Ratings</td><td>Rating Watch</td><td>A+</td><td>Developing</td><td>04-Feb-2026</td></tr>
<tr><td>Vertex Industries</td><td>NotAnAgency Ltd</td><td>Upgraded</td><td>AA+</td><td>Stable</td><td>04-Feb-2026</td></tr>
<tr><td>Quixotic Chemicals</td><td>CRISIL</td><td>Recalibrated</td><td>AA+</td><td>Stable</td><td>03-Feb-2026</td></tr>
<tr><td>Wobbly Textiles</td><td>CRISIL</td><td>Downgraded</td><td>Nine-Nine-Nine</td><td>Stable</td><td>02-Feb-2026</td></tr>
<tr><td>Foggy Logistics</td><td>CRISIL</td><td>Downgraded</td><td>BBB+</td><td>Stable</td><td>someday</td></tr>
</table>
</body></html>`;

const SURVIVORS = 3;
const GATE_REJECTS = 4;

describe("parseRatingActionWord — the agencies' verbs → the schema enum", () => {
  test("every documented verb form maps", () => {
    expect(parseRatingActionWord("Downgraded")).toBe("DOWNGRADE");
    expect(parseRatingActionWord("rating lowered")).toBe("DOWNGRADE");
    expect(parseRatingActionWord("Upgraded")).toBe("UPGRADE");
    expect(parseRatingActionWord("raised to AA+")).toBe("UPGRADE");
    expect(parseRatingActionWord("Reaffirmed")).toBe("RETAIN");
    expect(parseRatingActionWord("Rating Watch")).toBe("WATCH");
    expect(parseRatingActionWord("Withdrawn")).toBe("WITHDRAW");
  });

  test("garbage is null — never a guessed action", () => {
    expect(parseRatingActionWord("")).toBeNull();
    expect(parseRatingActionWord("Recalibrated")).toBeNull();
    expect(parseRatingActionWord("???")).toBeNull();
  });
});

describe("splitCompanyTickerCell", () => {
  test("\"Name (TICKER)\" splits — the parenthetical is only adopted when it looks like an exchange symbol", () => {
    expect(splitCompanyTickerCell("Reliance Industries (RELIANCE)")).toEqual({
      companyName: "Reliance Industries",
      ticker: "RELIANCE",
    });
    expect(splitCompanyTickerCell("M&M (M&M)")).toEqual({ companyName: "M&M", ticker: "M&M" });
  });

  test("a non-symbol parenthetical is NOT a ticker (never a guess)", () => {
    expect(splitCompanyTickerCell("HDFC Bank (formerly HDFC Ltd)")).toEqual({
      companyName: "HDFC Bank (formerly HDFC Ltd)",
      ticker: null,
    });
  });

  test("a plain cell → no ticker (the sweep resolves the name)", () => {
    expect(splitCompanyTickerCell("Tata Power Company")).toEqual({
      companyName: "Tata Power Company",
      ticker: null,
    });
  });
});

describe("parseRatingActionsHtml — header-detection + the four parse gates", () => {
  test("the realistic hub page: survivors + gate rejects + the decoy table ignored", () => {
    const out = parseRatingActionsHtml(HUB_HTML);
    expect(out.tables).toBe(1);
    expect(out.rows).toHaveLength(SURVIVORS);
    expect(out.rejected).toHaveLength(GATE_REJECTS);

    const rel = out.rows.find((r) => r.companyName === "Reliance Industries")!;
    expect(rel.ticker).toBe("RELIANCE");
    expect(rel.agency).toBe("CRISIL");
    expect(rel.action).toBe("DOWNGRADE");
    expect(rel.rating).toBe("AA-");
    expect(rel.outlook).toBe("NEGATIVE");
    expect(rel.dateKey).toBe("2026-02-06");

    const hdfc = out.rows.find((r) => r.companyName === "HDFC Bank & Co")!;
    expect(hdfc.action).toBe("RETAIN");
    expect(hdfc.outlook).toBe("STABLE");

    const tata = out.rows.find((r) => r.companyName === "Tata Power Company")!;
    expect(tata.action).toBe("WATCH");
    expect(tata.outlook).toBeNull();
    expect(tata.ticker).toBeNull();

    const reasons = out.rejected.map((r) => r.reason).join(" | ");
    expect(reasons).toContain("not a known rating agency");
    expect(reasons).toContain("not one of DOWNGRADE / UPGRADE / RETAIN / WATCH / WITHDRAW");
    expect(reasons).toContain("does not match the Indian grade pattern");
    expect(reasons).toContain("is not parseable");
  });

  test("a page with no rating-shaped table → zero tables, zero rows (a re-layout is a skip, not a fabrication)", () => {
    const out = parseRatingActionsHtml("<html><table><tr><th>foo</th><th>bar</th></tr></table></html>");
    expect(out.tables).toBe(0);
    expect(out.rows).toHaveLength(0);
    expect(out.rejected).toHaveLength(0);
  });
});

describe("verifyRatingRow — the window + enum gates, single-source honesty", () => {
  const NOW = Date.now();
  const recentKey = new Date(NOW - 30 * 86_400_000).toISOString().slice(0, 10);
  const base = { dateKey: recentKey, agency: "CRISIL", action: "DOWNGRADE", rating: "AA-", ticker: "RELIANCE" };

  test("a passing single-source row is the honest UNVERIFIED verdict", () => {
    const v = verifyRatingRow(base, { nowMs: NOW });
    expect(v.verdict).toBe("UNVERIFIED");
    expect(v.checks.every((c) => c.pass)).toBe(true);
  });

  test("an unknown agency is REJECTED (re-checked here — the exported verifier is the single honest answer)", () => {
    const v = verifyRatingRow({ ...base, agency: "NotAnAgency" }, { nowMs: NOW });
    expect(v.verdict).toBe("REJECTED");
    expect(v.checks.some((c) => !c.pass && c.name === "agency")).toBe(true);
  });

  test("a non-enum action is REJECTED", () => {
    const v = verifyRatingRow({ ...base, action: "Recalibrated" }, { nowMs: NOW });
    expect(v.verdict).toBe("REJECTED");
    expect(v.checks.some((c) => !c.pass && c.name === "action")).toBe(true);
  });

  test(`a date older than the ${RATING_ACTIONS_WINDOW_DAYS}-day reach-back is REJECTED`, () => {
    const ancient = new Date(NOW - (RATING_ACTIONS_WINDOW_DAYS + 10) * 86_400_000).toISOString().slice(0, 10);
    const v = verifyRatingRow({ ...base, dateKey: ancient }, { nowMs: NOW });
    expect(v.verdict).toBe("REJECTED");
    expect(v.checks.some((c) => !c.pass && c.name === "date-window")).toBe(true);
  });

  test("more than 2 days in the future is REJECTED", () => {
    const future = new Date(NOW + 5 * 86_400_000).toISOString().slice(0, 10);
    expect(verifyRatingRow({ ...base, dateKey: future }, { nowMs: NOW }).verdict).toBe("REJECTED");
  });

  test("a missing ticker is REPORTED, never a rejection (the sweep resolves the name)", () => {
    const v = verifyRatingRow({ ...base, ticker: null }, { nowMs: NOW });
    expect(v.verdict).toBe("UNVERIFIED");
    const tickerCheck = v.checks.find((c) => c.name === "ticker")!;
    expect(tickerCheck.pass).toBe(false);
    expect(tickerCheck.detail).toContain("the sweep resolves");
  });
});

describe("runRatingActionsSweep", () => {
  test("a reachable hub page: parsed + resolved + written with the honest UNVERIFIED audit trail; unresolved companies skipped", async () => {
    fetchImpl = async (url: string) => {
      if (url === TRENDLYNE_RATINGS_URL) return new Response(HUB_HTML, { status: 200 });
      return new Response("", { status: 405 });
    };

    const res = await runRatingActionsSweep({ force: true, pages: 1 });
    expect(res.ok).toBe(true);
    expect(res.pages).toBe(1);
    expect(res.parsed).toBe(SURVIVORS);
    expect(res.rejected).toBe(GATE_REJECTS);
    expect(res.unresolved).toBe(1);
    expect(res.written).toBe(2);

    expect(res.legs[0]!.label).toContain("BSE Credit-Rating category feed");
    expect(res.legs[0]!.ok).toBe(false);
    expect(res.legs[1]!.label).toContain("Trendlyne credit-ratings page 1");
    expect(res.legs[1]!.ok).toBe(true);

    const rel = ratingRows.find((r) => r.ticker === "RELIANCE")!;
    expect(rel.agency).toBe("CRISIL");
    expect(rel.action).toBe("DOWNGRADE");
    expect(rel.rating).toBe("AA-");
    expect(rel.sourceUrl).toBe(TRENDLYNE_RATINGS_URL);

    const unverified = verificationRows.filter((v) => v.verdict === "UNVERIFIED");
    const rejectedLogs = verificationRows.filter((v) => v.verdict === "REJECTED");
    expect(unverified.length).toBe(2);
    expect(rejectedLogs.length).toBe(GATE_REJECTS);
  });

  test("re-sweep → duplicates, never re-written (in-process composite-key idempotency)", async () => {
    fetchImpl = async () => new Response(HUB_HTML, { status: 200 });
    await runRatingActionsSweep({ force: true, pages: 1 });
    const rowsAfterFirst = ratingRows.length;
    const res2 = await runRatingActionsSweep({ force: true, pages: 1 });
    expect(res2.written).toBe(0);
    expect(res2.duplicates).toBe(SURVIVORS - 1);
    expect(ratingRows.length).toBe(rowsAfterFirst);
  });

  test("non-force re-sweeps are rate-limited (the 6h floor)", async () => {
    fetchImpl = async () => new Response(HUB_HTML, { status: 200 });
    await runRatingActionsSweep({ force: true, pages: 1 });
    expect(getLastRatingActionsSweepMs()).toBeGreaterThan(0);
    const res = await runRatingActionsSweep({ pages: 1 });
    expect(res.error).toContain("rate-limited");
  });

  test("the 405 WAF wall (the datacenter reality) → honest note, nothing written, never a wipe", async () => {
    fetchImpl = async () => new Response("", { status: 405 });

    fetchImpl = async () => new Response(HUB_HTML, { status: 200 });
    await runRatingActionsSweep({ force: true, pages: 1 });
    const rowsBefore = ratingRows.length;
    expect(rowsBefore).toBeGreaterThan(0);

    fetchImpl = async () => new Response("", { status: 405 });
    const res = await runRatingActionsSweep({ force: true, pages: 1 });
    expect(res.ok).toBe(true);
    expect(res.written).toBe(0);

    expect(res.legs[0]!.ok).toBe(false);
    expect(res.legs[1]!.ok).toBe(false);
    expect(res.legs[1]!.note).toContain("405");
    expect(res.legs[1]!.note).toContain("desktop build");
    expect(ratingRows.length).toBe(rowsBefore);
  });
});

describe("ratingActionsAutoTick — the Monday-21:00-IST weekly slot + gating", () => {

  const MONDAY_2130_IST = Date.UTC(2026, 2, 9, 16, 0, 0);

  const FRIDAY_NOON_IST = Date.UTC(2026, 2, 13, 6, 30, 0);

  function armTheTick(): void {
    (globalThis as unknown as Record<string, unknown>).__ccRatingActionsSweep = {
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
    const out = await ratingActionsAutoTick(MONDAY_2130_IST);
    expect(out.ran).toBe(false);
    expect(fetchLog).toHaveLength(0);
  });

  test("not armed → no run (the orchestrator's instrumentation is the only armer)", async () => {
    autoFetchOn = true;
    const out = await ratingActionsAutoTick(MONDAY_2130_IST);
    expect(out.ran).toBe(false);
  });

  test("ON + armed + inside the 48h catch-up window → the sweep runs; the week's slot key is consumed", async () => {
    armTheTick();
    autoFetchOn = true;
    fetchImpl = async () => new Response(HUB_HTML, { status: 200 });
    const out1 = await ratingActionsAutoTick(MONDAY_2130_IST);
    expect(out1.ran).toBe(true);
    expect(ratingRows.length).toBeGreaterThan(0);

    const fetchesAfterFirst = fetchLog.length;
    const out2 = await ratingActionsAutoTick(MONDAY_2130_IST + 60 * 60_000);
    expect(out2.ran).toBe(false);
    expect(fetchLog.length).toBe(fetchesAfterFirst);
  });

  test("outside the 48h catch-up window → no run (the week's chance is honestly gone)", async () => {
    armTheTick();
    autoFetchOn = true;
    const out = await ratingActionsAutoTick(FRIDAY_NOON_IST);
    expect(out.ran).toBe(false);
    expect(fetchLog).toHaveLength(0);
  });
});

describe("parseRatingActionsHtml — lane 5: the per-row detail link", () => {
  test("a row whose company cell carries an anchor keeps ITS OWN href as sourceUrl (the rationale pass's per-row target)", () => {
    const html = HUB_HTML.replace(
      "<td>Reliance Industries (RELIANCE)</td>",
      '<td><a href="/credit-ratings/RELIANCE/recent-ratings">Reliance Industries (RELIANCE)</a></td>',
    );
    const parsed = parseRatingActionsHtml(html);
    const reliance = parsed.rows.find((r) => r.companyName.includes("Reliance"));
    expect(reliance?.sourceUrl).toBe("/credit-ratings/RELIANCE/recent-ratings");

    const hdfc = parsed.rows.find((r) => r.companyName.includes("HDFC"));
    expect(hdfc?.sourceUrl).toBeNull();
  });
});

describe("parseRatingRationaleHtml — the generic agency press-release parser", () => {
  const RATIONALE_PAGE = `<html><body><nav>agency nav chrome padding padding padding</nav>
<h2>Rationale</h2>
<p>CRISIL has reaffirmed its rating on the bank loan facilities of the company reflecting the continued strong business risk profile, backed by an established market position and healthy revenue growth, and a comfortable financial risk profile with low leverage and strong debt protection metrics. The rating also reflects the company's demonstrated ability to raise funds and the expectation of continued promoter support.</p>
<footer>© the agency. This page is a representative press-release shape.</footer></body></html>`;

  test("a rationale heading + the substantive paragraph parse (tag-stripped, entity-cleaned)", () => {
    const parsed = parseRatingRationaleHtml(RATIONALE_PAGE);
    expect(parsed.rationale).toContain("reaffirmed its rating");
    expect(parsed.rationale!.length).toBeGreaterThanOrEqual(160);
    expect(parsed.note).toBe("");
  });

  test("no heading → the first substantive paragraph anywhere is the fallback (short one-para pages)", () => {
    const onePara = `<html><body>${"<p>filler paragraph with plenty of words but no rating vocabulary at all to speak of whatsoever in any way</p>".repeat(3)}<p>The rating reflects the company's healthy liquidity position with cash accruals comfortably covering the repayment obligations over the medium term, and the continued financial flexibility from the promoter group entities. The outlook is stable.</p></body></html>`;
    const parsed = parseRatingRationaleHtml(onePara);
    expect(parsed.rationale).toContain("healthy liquidity");
  });

  test("a JS shell / shape mismatch parses to null honestly (never a guessed text)", () => {
    const parsed = parseRatingRationaleHtml("<html><body><div id=root></div><script>app.boot()</script></body></html>");
    expect(parsed.rationale).toBeNull();
    expect(parsed.note).toContain("honestly null");
  });
});

describe("runRatingRationalesPass — the bounded per-row fill", () => {
  const AGENCY_URL = "https://www.careratings.com/upload/CompanyFiles/Rationales/PressRelease123.html";
  const RATIONALE_PAGE = `<html><body><h1>Rating Rationale</h1><p>The rating continues to reflect the company's established position in the industry with a track record of over three decades, comfortable liquidity and moderate financial risk profile marked by low leverage and strong debt service indicators over the recent fiscal years.</p><p>padding footer chrome padding padding padding</p></body></html>`;

  test("a per-row agency URL: fetch → parse → fill (rationale + rationaleUrl), never overwriting a filled row", async () => {
    ratingRows.push({
      id: "r-rationale-1",
      ticker: "HDFCBANK",
      agency: "CARE Ratings",
      action: "RETAIN",
      rating: "AAA",
      outlook: "STABLE",
      dateKey: istKeyToday(),
      sourceUrl: AGENCY_URL,
      rationale: null,
      rationaleUrl: null,
      createdAt: new Date(),
    });
    fetchImpl = async () => new Response(RATIONALE_PAGE, { status: 200 });
    const res = await runRatingRationalesPass({ force: true });
    expect(res.ok).toBe(true);
    expect(res.candidates).toBe(1);
    expect(res.fetched).toBe(1);
    expect(res.filled).toBe(1);
    expect(ratingRows[0]!.rationale).toContain("established position");
    expect(ratingRows[0]!.rationaleUrl).toBe(AGENCY_URL);

    const again = await runRatingRationalesPass({ force: true });
    expect(again.candidates).toBe(0);
    expect(again.fetched).toBe(0);
  });

  test("hub-only rows are counted and SKIPPED honestly (the aggregation page is not a per-row rationale)", async () => {
    ratingRows.push({
      id: "r-rationale-2",
      ticker: "HDFCBANK",
      agency: "CARE Ratings",
      action: "RETAIN",
      rating: "AAA",
      outlook: "STABLE",
      dateKey: istKeyToday(),
      sourceUrl: TRENDLYNE_RATINGS_URL,
      rationale: null,
      rationaleUrl: null,
      createdAt: new Date(),
    });
    const res = await runRatingRationalesPass({ force: true });
    expect(res.hubOnlySkipped).toBe(1);
    expect(res.candidates).toBe(0);
    expect(res.fetched).toBe(0);
    expect(res.filled).toBe(0);
    expect(fetchLog).toHaveLength(0);
  });

  test("a shape-miss keeps the row's null (counted, honest); the rate limit holds on non-force replays", async () => {
    ratingRows.push({
      id: "r-rationale-3",
      ticker: "HDFCBANK",
      agency: "CARE Ratings",
      action: "RETAIN",
      rating: "AAA",
      outlook: "STABLE",
      dateKey: istKeyToday(),
      sourceUrl: "https://some-agency.example/press-release.html",
      rationale: null,
      rationaleUrl: null,
      createdAt: new Date(),
    });
    fetchImpl = async () => new Response("<html><body><div id=app></div></body></html>", { status: 200 });
    const res = await runRatingRationalesPass({ force: true });
    expect(res.shapeMisses).toBe(1);
    expect(res.filled).toBe(0);
    expect(ratingRows[0]!.rationale).toBeNull();
    const limited = await runRatingRationalesPass();
    expect(limited.note).toContain("rate-limited");
  });
});

function istKeyToday(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}
