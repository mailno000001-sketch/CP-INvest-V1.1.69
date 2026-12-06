import { beforeEach, describe, expect, mock, test } from "bun:test";

process.env.SURVEILLANCE_READER_BACKOFF_MS = "5";

let deletedFrameworks: string[] = [];
let createdRows: Array<{ ticker: string; framework: string; stage: string; direction: string; effectiveDate: string | null }> = [];

const flagOps = {
  deleteMany: async ({ where }: { where: { framework: string } }) => {
    deletedFrameworks.push(where.framework);
    return { count: where.framework === "ASM" ? 3 : 2 };
  },
  createMany: async ({ data }: { data: typeof createdRows }) => {
    createdRows.push(...data);
    return { count: data.length };
  },
};

const historyUpserts: Array<{
  where: { ticker_framework_stage_direction: { ticker: string; framework: string; stage: string; direction: string } };
  create?: Record<string, unknown>;
  update?: Record<string, unknown>;
}> = [];
const historyExisting = new Map<string, { timesSeen: number }>();
let historyPrunedWhere: { lastSeenKey: { lt: string } } | null = null;
const historyOps = {
  findUnique: async ({ where }: { where: { ticker_framework_stage_direction: { ticker: string; framework: string; stage: string; direction: string } } }) => {
    const k = where.ticker_framework_stage_direction;
    return historyExisting.get(`${k.ticker}|${k.framework}|${k.stage}|${k.direction}`) ?? null;
  },
  upsert: async (args: {
    where: { ticker_framework_stage_direction: { ticker: string; framework: string; stage: string; direction: string } };
    create: Record<string, unknown>;
    update: Record<string, unknown>;
  }) => {
    historyUpserts.push({ where: args.where, create: args.create, update: args.update });
    const k = args.where.ticker_framework_stage_direction;
    historyExisting.set(`${k.ticker}|${k.framework}|${k.stage}|${k.direction}`, { timesSeen: 1 });
    return {};
  },
  deleteMany: async ({ where }: { where: { lastSeenKey: { lt: string } } }) => {
    historyPrunedWhere = where;
    return { count: 0 };
  },
};

await import("../../src/lib/db");
const fakeDb = {
  surveillanceFlag: flagOps,
  surveillanceFlagHistory: historyOps,
  $transaction: async (fn: (tx: { surveillanceFlag: typeof flagOps }) => Promise<unknown>) =>
    fn({ surveillanceFlag: flagOps }),
};

let readerPages: Map<string, string | null> = new Map();
let readerFailFirst: Map<string, number> = new Map();
let readerCalls: string[] = [];

const stubFetch = (async (input: RequestInfo | URL): Promise<Response> => {
  const url = String(input);
  readerCalls.push(url);
  const failsLeft = readerFailFirst.get(url) ?? 0;
  if (failsLeft > 0) {
    readerFailFirst.set(url, failsLeft - 1);
    return new Response("denied", { status: 502 });
  }
  const html = readerPages.get(url);
  if (html == null) return new Response("denied", { status: 403 });
  return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
}) as unknown as typeof fetch;

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SV_PATH = require.resolve("../../src/lib/market-data/surveillance");
const SV_FRESH = SV_PATH + "?iso=surveillance-test";
if (require.cache[SV_PATH]) delete require.cache[SV_PATH];
const {
  decodeHtmlEntities,
  normalizeStage,
  parseNseSurveillanceHtml,
  sweepSurveillance,
} = (await import(SV_FRESH)) as typeof import("../../src/lib/market-data/surveillance");

const TURNOVER_TABLE = `<table id="marketTurnover" class="common_table tbl_mkt_turnover w-100">
<tr><th>Market</th><th>Volume (shares)</th><th>Turnover (Rs Cr)</th></tr>
<tr><td>NIFTY 50</td><td>281,806,532</td><td>24,978.42</td></tr>
</table>`;

const ASM_LT_TABLE = `<table id="asmLTTable" class="common_table customHeight-table tableScroll">
<tr><th width="10%"><span class="columnheader-uppercase">Sr. No </span></th><th width="10%"><span class="columnheader-uppercase">SYMBOL </span></th><th width="40%" id="COMPANY NAME"><span class="columnheader-uppercase">COMPANY NAME</span></th><th width="20%"><span class="columnheader-uppercase">ISIN </span></th><th width="20%"><span class="columnheader-uppercase">ASM STAGE </span></th></tr>
<tr class=" "><td width="10%">1</td><td width="10%"><a href="/get-quotes/equity?symbol=A2ZINFRA" class="symbol-word-break">A2ZINFRA</a></td><td width="40%"><a class="symbol-word-break">A2Z Infra Engineering Limited</a></td><td width="20%">INE619I01012</td><td data-bs-toggle="tooltip" title="Long Term Additional Surveillance Measure (LTASM) - Stage I">LTASM - I (13)</td></tr>
<tr class=" "><td width="10%">2</td><td width="10%"><a href="/get-quotes/equity?symbol=ADDICTIVE" class="symbol-word-break">ADDICTIVE</a></td><td width="40%"><a class="symbol-word-break">Addictive Learning Technology Limited</a></td><td width="20%">INE0RDH01021</td><td>LTASM - I (13)</td></tr>
</table>`;

const ASM_ST_TABLE = `<table id="asmSTTable" class="common_table customHeight-table tableScroll">
<tr><th><span class="columnheader-uppercase">Sr. No </span></th><th><span class="columnheader-uppercase">SYMBOL </span></th><th><span class="columnheader-uppercase">COMPANY NAME</span></th><th><span class="columnheader-uppercase">ISIN </span></th><th><span class="columnheader-uppercase">ASM STAGE </span></th></tr>
<tr class=" " tabindex="0"><td>1</td><td><a class="symbol-word-break">ABH</a></td><td><a class="symbol-word-break">ABH Healthcare Limited</a></td><td>INE1R2M01019</td><td title="Short Term Additional Surveillance Measure (STASM) - Stage I">STASM - I (11)</td></tr>
<tr class=" " tabindex="0"><td>2</td><td><a class="symbol-word-break">ABSMARINE</a></td><td><a class="symbol-word-break">ABS Marine Services Limited</a></td><td>INE0QRV01016</td><td>STASM - I (11)</td></tr>
</table>`;

const GSM_TABLE = `<table id="gsmTable" class="common_table customHeight-table tableScroll">
<tr><th><span class="columnheader-uppercase">Sr. No </span></th><th><span class="columnheader-uppercase">SYMBOL </span></th><th><span class="columnheader-uppercase">COMPANY NAME</span></th><th><span class="columnheader-uppercase">ISIN </span></th><th><span class="columnheader-uppercase">GSM STAGE </span></th></tr>
<tr class=" "><td>1</td><td><a class="symbol-word-break">AGSTRA</a></td><td><a class="symbol-word-break">AGS Transact Technologies Limited</a></td><td>INE583L01014</td><td title="Insolvency and Bankruptcy Code (IBC)">IBC - Receipt &amp; GSM 0 (62)</td></tr>
<tr class=" "><td>2</td><td><a class="symbol-word-break">ANKITMETAL</a></td><td><a class="symbol-word-break">Ankit Metal &amp; Power Limited</a></td><td>INE106I01010</td><td>IBC I &amp; GSM 0 (58)</td></tr>
<tr class=" "><td>5</td><td><a class="symbol-word-break">ASIL</a></td><td><a class="symbol-word-break">Amit Spinning Industries Limited</a></td><td>INE988A01026</td><td title="Graded Surveillance Measure - Stage VI">GSM - VI (6)</td></tr>
</table>`;

const ASM_PAGE = `<html><body>${TURNOVER_TABLE}${ASM_LT_TABLE}${ASM_ST_TABLE}</body></html>`;
const GSM_PAGE = `<html><body>${GSM_TABLE}</body></html>`;

describe("decodeHtmlEntities", () => {
  test("decodes the entities NSE's tables actually use", () => {
    expect(decodeHtmlEntities("Ankit Metal &amp; Power Limited")).toBe("Ankit Metal & Power Limited");
    expect(decodeHtmlEntities("IBC - Receipt &amp; GSM 0")).toBe("IBC - Receipt & GSM 0");
    expect(decodeHtmlEntities("A&nbsp;B")).toBe("A B");
    expect(decodeHtmlEntities("&lt;tag&gt; &quot;q&quot; &#39;a&#39;")).toBe('<tag> "q" \'a\'');
  });

  test("numeric entities decode; invalid code points stay raw; no double-decode", () => {
    expect(decodeHtmlEntities("&#65;&#66;")).toBe("AB");
    expect(decodeHtmlEntities("&#x41;")).toBe("A");
    expect(decodeHtmlEntities("&#9999999999;")).toBe("&#9999999999;");
    expect(decodeHtmlEntities("&amp;amp;")).toBe("&amp;");
  });
});

describe("normalizeStage — the '(count)' suffix is NSE's row-group size, not the stage", () => {
  test("keeps the raw text before ' ('", () => {
    expect(normalizeStage("LTASM - I (13)")).toBe("LTASM - I");
    expect(normalizeStage("STASM - I (11)")).toBe("STASM - I");
    expect(normalizeStage("GSM - VI (6)")).toBe("GSM - VI");
    expect(normalizeStage("IBC - Receipt & GSM 0 (62)")).toBe("IBC - Receipt & GSM 0");
    expect(normalizeStage("GSM - 0 (99)")).toBe("GSM - 0");
  });

  test("a stage without a parenthesised suffix passes through; empty → null", () => {
    expect(normalizeStage("GSM - II")).toBe("GSM - II");
    expect(normalizeStage("  LTASM - II  ")).toBe("LTASM - II");
    expect(normalizeStage("")).toBeNull();
    expect(normalizeStage("   ")).toBeNull();
    expect(normalizeStage("(62)")).toBeNull();
  });
});

describe("parseNseSurveillanceHtml — ASM page (Long-Term + Short-Term)", () => {
  test("both ASM tables parse; the turnover table is ignored", () => {
    const parsed = parseNseSurveillanceHtml(ASM_PAGE);
    expect(parsed.rows.length).toBe(4);
    expect(parsed.frameworks).toEqual(["ASM"]);
    expect(parsed.skipped).toBe(0);
    const byTicker = new Map(parsed.rows.map((r) => [r.ticker, r]));
    expect(byTicker.get("A2ZINFRA")).toEqual({
      ticker: "A2ZINFRA",
      framework: "ASM",
      stage: "LTASM - I",
      direction: "LONG",
      effectiveDate: null,
    });
    expect(byTicker.get("ADDICTIVE")?.stage).toBe("LTASM - I");
    expect(byTicker.get("ABH")?.stage).toBe("STASM - I");
    expect(byTicker.get("ABSMARINE")?.stage).toBe("STASM - I");
  });
});

describe("parseNseSurveillanceHtml — GSM page (IBC-mixed stages, &amp; entities)", () => {
  test("GSM stages decode entities and keep the raw text before ' ('", () => {
    const parsed = parseNseSurveillanceHtml(GSM_PAGE);
    expect(parsed.rows.length).toBe(3);
    expect(parsed.frameworks).toEqual(["GSM"]);
    const byTicker = new Map(parsed.rows.map((r) => [r.ticker, r]));
    expect(byTicker.get("AGSTRA")?.stage).toBe("IBC - Receipt & GSM 0");
    expect(byTicker.get("ANKITMETAL")?.stage).toBe("IBC I & GSM 0");
    expect(byTicker.get("ASIL")?.stage).toBe("GSM - VI");
    expect(parsed.rows.every((r) => r.direction === "LONG" && r.effectiveDate === null)).toBe(true);
  });
});

describe("parseNseSurveillanceHtml — tolerance", () => {
  test("a row with an empty symbol or empty stage cell is skipped and counted", () => {
    const html = `<html><body><table id="gsmTable">
<tr><th>Sr. No</th><th>SYMBOL</th><th>COMPANY NAME</th><th>ISIN</th><th>GSM STAGE</th></tr>
<tr><td>1</td><td></td><td>Empty Symbol Ltd</td><td>INE1</td><td>GSM - 0 (99)</td></tr>
<tr><td>2</td><td>NOSTAGE</td><td>No Stage Ltd</td><td>INE2</td><td></td></tr>
<tr><td>3</td><td>GOODONE</td><td>Good One Ltd</td><td>INE3</td><td>GSM - II (7)</td></tr>
</table></body></html>`;
    const parsed = parseNseSurveillanceHtml(html);
    expect(parsed.rows.length).toBe(1);
    expect(parsed.skipped).toBe(2);
    expect(parsed.rows[0]).toMatchObject({ ticker: "GOODONE", framework: "GSM", stage: "GSM - II" });
  });

  test("empty HTML → zero rows, no crash", () => {
    const parsed = parseNseSurveillanceHtml("");
    expect(parsed.rows).toEqual([]);
    expect(parsed.frameworks).toEqual([]);
  });
});

beforeEach(() => {
  deletedFrameworks = [];
  createdRows = [];
  readerPages = new Map();
  readerFailFirst = new Map();
  readerCalls = [];
  historyUpserts.length = 0;
  historyExisting.clear();
  historyPrunedWhere = null;
  globalThis.fetch = stubFetch;
});

describe("sweepSurveillance — replace-per-framework semantics (faked reader)", () => {
  test("both pages parse: ASM+GSM replaced in one transaction, deduped", async () => {
    readerPages.set("https://www.nseindia.com/reports/asm", ASM_PAGE);
    readerPages.set("https://www.nseindia.com/reports/gsm", GSM_PAGE);
    const res = await sweepSurveillance();
    expect(res.ok).toBe(true);
    expect(res.frameworks.sort()).toEqual(["ASM", "GSM"]);
    expect(deletedFrameworks.sort()).toEqual(["ASM", "GSM"]);
    expect(res.written).toBe(7);
    expect(createdRows.length).toBe(7);
    expect(createdRows.filter((r) => r.framework === "ASM").length).toBe(4);
    expect(createdRows.filter((r) => r.framework === "GSM").length).toBe(3);
    expect(res.note).toBe("");

    expect(res.historyWritten).toBe(7);
    expect(historyUpserts.length).toBe(7);
    expect(historyPrunedWhere).toBeNull();
  });

  test("duplicate (ticker, framework, stage) rows collapse to ONE createMany row", async () => {
    const dupGsm = GSM_TABLE.replace(
      "</table>",
      `<tr class=" "><td>1</td><td><a class="symbol-word-break">AGSTRA</a></td><td><a class="symbol-word-break">AGS Transact Technologies Limited</a></td><td>INE583L01014</td><td>IBC - Receipt &amp; GSM 0 (62)</td></tr></table>`,
    );
    readerPages.set("https://www.nseindia.com/reports/asm", ASM_PAGE);
    readerPages.set("https://www.nseindia.com/reports/gsm", `<html><body>${dupGsm}</body></html>`);
    const res = await sweepSurveillance();
    expect(res.ok).toBe(true);

    expect(res.written).toBe(7);
    const gsmRows = createdRows.filter((r) => r.framework === "GSM");
    expect(gsmRows.length).toBe(3);
    const agstra = createdRows.filter((r) => r.ticker === "AGSTRA");
    expect(agstra.length).toBe(1);
  });

  test("a page that renders WITHOUT surveillance tables keeps its old flags (no silent wipe)", async () => {

    const shellPage = "<html><body>" + "<div>filler content so this render passes the sanity floor ".repeat(40) + "</div></body></html>";
    readerPages.set("https://www.nseindia.com/reports/asm", ASM_PAGE);
    readerPages.set("https://www.nseindia.com/reports/gsm", shellPage);
    const res = await sweepSurveillance();
    expect(res.ok).toBe(true);
    expect(res.frameworks).toEqual(["ASM"]);
    expect(deletedFrameworks).toEqual(["ASM"]);
    expect(res.written).toBe(4);
    expect(res.note).toContain("GSM");
    expect(res.note).toContain("KEPT");
  });

  test("a fetch-level refusal (the datacenter Akamai wall) degrades honestly — nothing wiped", async () => {

    const res = await sweepSurveillance();
    expect(res.ok).toBe(false);
    expect(res.written).toBe(0);
    expect(deletedFrameworks).toEqual([]);
    expect(res.note).toContain("both NSE pages failed after 5 attempts");
  });

  test("both pages failing after the retries → ok:false, nothing wiped, honest note", async () => {

    const res = await sweepSurveillance();
    expect(res.ok).toBe(false);
    expect(res.written).toBe(0);
    expect(deletedFrameworks).toEqual([]);
    expect(res.note).toContain("both NSE pages failed after 5 attempts");

    const asmCalls = readerCalls.filter((u) => u.includes("/asm")).length;
    const gsmCalls = readerCalls.filter((u) => u.includes("/gsm")).length;
    expect(asmCalls).toBe(5);
    expect(gsmCalls).toBe(5);
  });

  test("a transient 502 is retried and recovered (the live-verified flakiness)", async () => {
    readerFailFirst.set("https://www.nseindia.com/reports/asm", 1);
    readerPages.set("https://www.nseindia.com/reports/asm", ASM_PAGE);
    readerPages.set("https://www.nseindia.com/reports/gsm", GSM_PAGE);
    const res = await sweepSurveillance();
    expect(res.ok).toBe(true);
    expect(res.written).toBe(7);
    const asmCalls = readerCalls.filter((u) => u.includes("/asm")).length;
    expect(asmCalls).toBe(2);
  });
});

describe("sweepSurveillance — the 6-month history archive", () => {
  test("first sweep CREATES a history row per flag (firstSeen = lastSeen = today, timesSeen 1)", async () => {
    historyUpserts.length = 0;
    historyExisting.clear();
    readerPages.set("https://www.nseindia.com/reports/asm", ASM_PAGE);
    readerPages.set("https://www.nseindia.com/reports/gsm", GSM_PAGE);
    const res = await sweepSurveillance();
    expect(res.historyWritten).toBe(7);
    const first = historyUpserts[0];
    expect(first.where.ticker_framework_stage_direction.ticker).toBeDefined();
    expect(first.create?.firstSeenKey).toBe(first.create?.lastSeenKey);
    expect(first.create?.timesSeen).toBe(1);

    expect(first.create?.ticker).toBeDefined();
    expect(first.create?.framework).toBeDefined();
    expect(first.create?.stage).toBeDefined();
  });

  test("a repeat sweep ADVANCES an existing history row (lastSeen = today, timesSeen +1, firstSeen NEVER rewritten)", async () => {
    historyUpserts.length = 0;
    historyExisting.clear();
    readerPages.set("https://www.nseindia.com/reports/asm", ASM_PAGE);
    readerPages.set("https://www.nseindia.com/reports/gsm", GSM_PAGE);

    historyExisting.set("ABSMARINE|ASM|STASM - I|LONG", { timesSeen: 4 });
    const res = await sweepSurveillance();
    expect(res.historyWritten).toBe(7);
    const absmarine = historyUpserts.find((h) => h.where.ticker_framework_stage_direction.ticker === "ABSMARINE");
    expect(absmarine).toBeDefined();

    expect(absmarine?.update).toBeDefined();
    expect(absmarine?.update?.firstSeenKey).toBeUndefined();
    expect(absmarine?.update?.timesSeen).toBe(5);
  });

  test("SURVEILLANCE_HISTORY_DAYS pins the owner's 6-month window", async () => {
    const { SURVEILLANCE_HISTORY_DAYS } = await import("../../src/lib/market-data/surveillance");
    expect(SURVEILLANCE_HISTORY_DAYS).toBe(180);
  });

  test("the sweep NEVER deletes archive rows — even ones unseen for far longer than the window (manual retention only)", async () => {

    historyExisting.clear();
    readerPages.set("https://www.nseindia.com/reports/asm", ASM_PAGE);
    readerPages.set("https://www.nseindia.com/reports/gsm", GSM_PAGE);
    const res = await sweepSurveillance();
    expect(res.ok).toBe(true);
    expect(historyPrunedWhere).toBeNull();
    expect((res as unknown as Record<string, unknown>).historyPruned).toBeUndefined();
  });
});
