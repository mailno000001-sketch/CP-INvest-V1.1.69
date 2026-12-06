import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

interface LegalRow {
  id: string;
  ticker: string;
  body: string;
  stage: string;
  caseNumber: string | null;
  dateKey: string;
  summary: string;
  summaryKey: string;
  partyName: string;
  sourceUrl: string | null;
  sourceName: string;
}

let legalRows: LegalRow[] = [];

const fakeDb = {
  legalProceedingRow: {
    findMany: async (_args: unknown) => [] as Array<Record<string, string>>,
    createMany: async ({ data }: { data: Array<Omit<LegalRow, "id">> }) => {
      for (const d of data) legalRows.push({ id: `lp${legalRows.length}`, ...d });
      return { count: data.length };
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

let liveStockRows: Array<{ ticker: string; name: string; sector: string | null; marketCapCr: number | null; type: string }> = [];
let companyRows: Array<{ ticker: string; name: string; sector: string | null; marketCapCr: number | null }> = [];

type StubMode = { kind: "reject" } | { kind: "403" } | { kind: "serve"; routes: Array<{ match: string; body: string; status?: number }> };
let stubMode: StubMode = { kind: "reject" };
let fetchCalls: string[] = [];

const realLegalFetch = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    fetchCalls.push(url);
    if (stubMode.kind === "reject") throw new Error("NETWORK POISONED — this suite must never reach the live network");
    if (stubMode.kind === "403") return new Response("refused", { status: 403 });
    for (const r of stubMode.routes) {
      if (url.includes(r.match)) return new Response(r.body, { status: r.status ?? 200 });
    }
    return new Response("refused", { status: 403 });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realLegalFetch;
});

const SUT_PATH = require.resolve("../../src/lib/market-data/legal-proceedings");
const SUT_FRESH = SUT_PATH + "?iso=legal-proceedings-test";
const RESOLVER_PATH = require.resolve("../../src/lib/market-data/company-resolver");
const CACHE_PATH = require.resolve("../../src/lib/market-data/cache");
for (const p of [SUT_PATH, RESOLVER_PATH, CACHE_PATH]) {
  if (require.cache[p]) delete require.cache[p];
}
try {
  (await import(CACHE_PATH)).cacheClear();
} catch {

}

const FRESH_RESOLVER = await import(RESOLVER_PATH + "?iso=legal-proceedings-resolver-bind");
FRESH_RESOLVER.resetResolverCacheForTests();
const resolverMaskFactory = () => ({ ...FRESH_RESOLVER });
mock.module(RESOLVER_PATH, resolverMaskFactory);
mock.module("@/lib/market-data/company-resolver", resolverMaskFactory);
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/legal-proceedings");

beforeEach(() => {
  legalRows = [];
  stubMode = { kind: "reject" };
  fetchCalls = [];

  liveStockRows = [];
  companyRows = [{ ticker: "SBIN", name: "State Bank of India", sector: "Banks", marketCapCr: 500000 }];

  const g = globalThis as typeof globalThis & { __legalProceedingsSweepState?: { inflight: Promise<unknown> | null; lastRunMs: number } };
  g.__legalProceedingsSweepState = { inflight: null, lastRunMs: 0 };
});

const IBBI_NCLT_PAGE = `<html><body>
<table class="table">
<tr><th>Sr. No.</th><th>Date</th><th>Order</th><th>Type</th></tr>
<tr>
  <td>1</td>
  <td>
    03 Nov, 2026                    </td>
  <td>
    <a href=/uploads/order/e6d2f22f03a5b3533d27ea58a60e938f.pdf                            download>Rejection of Resolution Plan - SU Toll Road Private Limited [IA (IB) (Plan) No. 59 of 2026 in CP(IB) No. 421 of 2025]&nbsp;
      <img src="/img/pdf.jpg"
        width="15">(399.55 KB)</a>
  </td>
  <td>
    Rejection of Resolution Plan                        </td>
</tr>
<tr>
  <td>2</td>
  <td>
    03 Nov, 2026                    </td>
  <td>
    <a href=/uploads/order/d9bc46e039647915fffe1d4b56daa1de.pdf                            download>In the matter of Souvenir Developers (India) Private Limited [IA (LIQ) No. 40 of 2024 in CP (IB) No. 1197 of 2022]&nbsp;
      <img src="/img/pdf.jpg"
        width="15">(543.66 KB)</a>
  </td>
  <td>
    Liquidation                        </td>
</tr>
<tr>
  <td>3</td>
  <td>
    02 Nov, 2026                    </td>
  <td>
    <a href=/uploads/order/2026-11-04-200106-03uw8-badfcf9f515f2ca93186f0a0b9924392.pdf                            download>In the matter of State Bank of India vs. Rajesh Sonthalia, [I.A (IB) No. 887/KB/2024 in C.P (IB) No. 260/KB/2023]&nbsp;
      <img src="/img/pdf.jpg"
        width="15">(612.90 KB)</a>
  </td>
  <td>
    Admission                        </td>
</tr>
</table>
</body></html>`;

describe("parseOrderDateText — the source's own date forms", () => {
  test("03 Nov, 2026 · 3 Nov 2026 · 02-11-2026 (day-first) · ISO — everything else null (never a guess)", () => {
    expect(SUT.parseOrderDateText("03 Nov, 2026")).toBe("2026-11-03");
    expect(SUT.parseOrderDateText("3 Nov 2026")).toBe("2026-11-03");
    expect(SUT.parseOrderDateText("02-11-2026")).toBe("2026-11-02");
    expect(SUT.parseOrderDateText("2026-10-30")).toBe("2026-10-30");
    expect(SUT.parseOrderDateText("junk")).toBeNull();
    expect(SUT.parseOrderDateText("32 Nov 2026")).toBeNull();
    expect(SUT.parseOrderDateText("")).toBeNull();
  });
});

describe("parseIbbiOrderRows — the LIVE-PINNED four-cell rows", () => {
  test("the live capture parses: dates, titles (size-suffix stripped), absolutised PDF URLs, stage cells", () => {
    const parsed = SUT.parseIbbiOrderRows(IBBI_NCLT_PAGE);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.tables).toBe(1);
    expect(parsed.skipped).toBe(0);
    const [r1, r2, r3] = parsed.rows;
    expect(r1!.dateText).toBe("03 Nov, 2026");
    expect(r1!.title).toBe("Rejection of Resolution Plan - SU Toll Road Private Limited [IA (IB) (Plan) No. 59 of 2026 in CP(IB) No. 421 of 2025]");
    expect(r1!.title).not.toContain("KB");
    expect(r1!.docUrl).toBe("https://ibbi.gov.in/uploads/order/e6d2f22f03a5b3533d27ea58a60e938f.pdf");
    expect(r1!.stage).toBe("REJECTION OF RESOLUTION PLAN");
    expect(r2!.stage).toBe("LIQUIDATION");
    expect(r3!.stage).toBe("ADMISSION");
    expect(r3!.dateText).toBe("02 Nov, 2026");
  });

  test("a row with no parsable date SKIPS (never a guessed date); an empty/short title skips", () => {
    const html = `<table>
<tr><th>Sr</th><th>Date</th><th>Order</th><th>Type</th></tr>
<tr><td>1</td><td>not-a-date</td><td><a href=/uploads/order/x.pdf download>In the matter of Some Company Limited [CP (IB) No. 1 of 2026]</a></td><td>Admission</td></tr>
<tr><td>2</td><td>03 Nov, 2026</td><td>tiny</td><td>Admission</td></tr>
</table>`;
    const parsed = SUT.parseIbbiOrderRows(html);
    expect(parsed.rows).toHaveLength(0);
    expect(parsed.skipped).toBe(2);
  });

  test("a page with no qualifying table parses to zero (shape drift is honest)", () => {
    const parsed = SUT.parseIbbiOrderRows("<html><body><p>Nothing here</p></body></html>");
    expect(parsed.rows).toHaveLength(0);
    expect(parsed.tables).toBe(0);
    expect(parsed.note).toContain("no order rows parsed");
  });
});

describe("parseSatOrderRows — the generic shape; mismatch → zero rows honestly", () => {
  test("a generic date+title+document table parses (the documented conventions)", () => {
    const html = `<table>
<tr><th>Date</th><th>Order</th></tr>
<tr><td>30-10-2026</td><td><a href="/orders/somefile.pdf">Appeal No. 456 of 2026 — Order</a></td></tr>
</table>`;
    const parsed = SUT.parseSatOrderRows(html);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]!.dateText).toBe("30-10-2026");
    expect(parsed.rows[0]!.docUrl).toBe("https://www.sat.gov.in/orders/somefile.pdf");
    expect(parsed.rows[0]!.stage).toBeNull();
  });

  test("a shape that does not match (no document links) → zero rows, never fabricated", () => {
    const parsed = SUT.parseSatOrderRows("<table><tr><th>A</th></tr><tr><td>no pdf link</td></tr></table>");
    expect(parsed.rows).toHaveLength(0);
  });
});

describe("extractParties — the three live-observed title forms", () => {
  test("\"In the matter of X [refs]\" — one party + the case reference", () => {
    const p = SUT.extractParties("In the matter of Souvenir Developers (India) Private Limited [IA (LIQ) No. 40 of 2024 in CP (IB) No. 1197 of 2022]");
    expect(p.parties).toEqual(["Souvenir Developers (India) Private Limited"]);
    expect(p.caseNumber).toBe("IA (LIQ) No. 40 of 2024 in CP (IB) No. 1197 of 2022");
  });

  test("\"bank vs. debtor, [refs]\" — BOTH parties (either may resolve; the row stores per resolution)", () => {
    const p = SUT.extractParties("In the matter of State Bank of India vs. Rajesh Sonthalia, [I.A (IB) No. 887/KB/2024 in C.P (IB) No. 260/KB/2023]");
    expect(p.parties).toEqual(["State Bank of India", "Rajesh Sonthalia"]);
    expect(p.caseNumber).toBe("I.A (IB) No. 887/KB/2024 in C.P (IB) No. 260/KB/2023");
  });

  test("\"Label - Company [refs]\" — the party phrase is the LAST \" - \" segment", () => {
    const p = SUT.extractParties("Rejection of Resolution Plan - SU Toll Road Private Limited [IA (IB) (Plan) No. 59 of 2026 in CP(IB) No. 421 of 2025]");
    expect(p.parties).toEqual(["SU Toll Road Private Limited"]);
    expect(p.caseNumber).toContain("CP(IB) No. 421 of 2025");
  });

  test("no [refs] block → caseNumber null; junk parties filtered, never a fabricated name", () => {
    const p = SUT.extractParties("In the matter of Plain Name Company");
    expect(p.parties).toEqual(["Plain Name Company"]);
    expect(p.caseNumber).toBeNull();
  });
});

describe("summaryKeyOf — the dedupe key is deterministic", () => {
  test("first 120 chars, uppercased, whitespace collapsed", () => {
    expect(SUT.summaryKeyOf("  In the matter of   X  ")).toBe("IN THE MATTER OF X");
    const long = "x".repeat(200);
    expect(SUT.summaryKeyOf(long)).toHaveLength(120);
  });
});

describe("runLegalProceedingsSweep — parse → resolve → persist, honestly", () => {
  test("the live-pinned NCLT page: SBI resolves → ONE row written under SBIN; unlisted debtors counted honestly", async () => {
    stubMode = {
      kind: "serve",
      routes: [
        { match: "/orders/nclt", body: IBBI_NCLT_PAGE },
        { match: "/orders/nclat", body: "<html><p>empty</p></html>" },

      ],
    };
    const res = await SUT.runLegalProceedingsSweep({ force: true });
    expect(res.ok).toBe(true);
    expect(res.ncltRows).toBe(3);
    expect(res.nclatRows).toBe(0);
    expect(res.written).toBe(1);
    expect(res.unresolved).toBe(2);
    expect(legalRows).toHaveLength(1);
    const row = legalRows[0]!;
    expect(row.ticker).toBe("SBIN");
    expect(row.body).toBe("NCLT");
    expect(row.dateKey).toBe("2026-11-02");
    expect(row.stage).toBe("ADMISSION");
    expect(row.partyName).toBe("State Bank of India");
    expect(row.caseNumber).toBe("I.A (IB) No. 887/KB/2024 in C.P (IB) No. 260/KB/2023");
    expect(row.sourceName).toBe("ibbi.gov.in");
    expect(row.sourceUrl).toContain("uploads/order");
    expect(res.note).toContain("SAT: unreachable on every candidate");

    expect(fetchCalls.length).toBeGreaterThanOrEqual(3);
  });

  test("idempotent re-run: the in-process dedupe + the 12h rate limit hold (non-force = honest no-op)", async () => {
    stubMode = { kind: "serve", routes: [{ match: "/orders/nclt", body: IBBI_NCLT_PAGE }] };
    await SUT.runLegalProceedingsSweep({ force: true });
    const again = await SUT.runLegalProceedingsSweep();
    expect(again.written).toBe(0);
    expect(again.note).toContain("rate-limited");
    expect(legalRows).toHaveLength(1);
  });

  test("both IBBI legs unreachable → honest notes, zero rows, never a throw", async () => {
    stubMode = { kind: "reject" };
    const res = await SUT.runLegalProceedingsSweep({ force: true });
    expect(res.ok).toBe(true);
    expect(res.written).toBe(0);
    expect(res.note).toContain("NCLT:");
    expect(res.note).toContain("NCLAT:");
    expect(res.note).toContain("SAT:");
  });

  test("a SAT candidate that serves a matching table writes SAT rows (body=NCLT verified; sourceName named)", async () => {

    const satPage = `<html><head><title>Securities Appellate Tribunal — Daily Orders</title>
<style>body{font-family:sans-serif;margin:2rem}</style></head>
<body><nav>Home | Orders | Notices | Cause List | Judgments | Notifications</nav>
<h1>Daily Order List</h1>
<table><tr><th>Date</th><th>Order</th></tr>
<tr><td>30-10-2026</td><td><a href="/orders/so.pdf">State Bank of India vs. SEBI — Appeal No. 456 of 2026</a></td></tr></table>
<footer>© Securities Appellate Tribunal, Mumbai. All rights reserved.</footer></body></html>`;
    stubMode = {
      kind: "serve",
      routes: [
        { match: "/orders/nclt", body: "<html><p>empty</p></html>" },
        { match: "/orders/nclat", body: "<html><p>empty</p></html>" },
        { match: "sat.gov.in", body: satPage },
      ],
    };
    const res = await SUT.runLegalProceedingsSweep({ force: true });
    expect(res.satRows).toBe(1);
    expect(res.written).toBe(1);
    expect(legalRows[0]!.body).toBe("SAT");
    expect(legalRows[0]!.sourceName).toBe("sat.gov.in");
  });
});
