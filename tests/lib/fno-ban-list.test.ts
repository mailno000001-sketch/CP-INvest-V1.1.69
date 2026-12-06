import { beforeEach, describe, expect, mock, test } from "bun:test";

type BanRow = {
  id: string;
  dateKey: string;
  symbol: string;
};

let banRows: BanRow[] = [];

const fakeDb = {
  fnoBanRow: {
    upsert: async (args: {
      where: { symbol_dateKey: { symbol: string; dateKey: string } };
      create: { dateKey: string; symbol: string };
      update?: Record<string, never>;
    }) => {
      const key = `${args.where.symbol_dateKey.dateKey}|${args.where.symbol_dateKey.symbol}`;
      const existing = banRows.find((r) => `${r.dateKey}|${r.symbol}` === key);
      if (existing) return { ...existing };
      const row: BanRow = { id: `ban${banRows.length}`, dateKey: args.create.dateKey, symbol: args.create.symbol };
      banRows.push(row);
      return { ...row };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

type StubResponse = { status: number; body?: string };
type StubMode = { kind: "reject" } | { kind: "403" } | { kind: "serve"; page: StubResponse; csv: StubResponse };
let stubMode: StubMode = { kind: "403" };
let fetchCalls: string[] = [];

const NON_BAN_RESPONSE = new Response("refused", { status: 403 });

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const isBanUrl = url === SUT.FNO_BAN_PAGE_URL || url === SUT.FNO_BAN_CSV_URL;
  if (isBanUrl) fetchCalls.push(url);
  if (!isBanUrl) return NON_BAN_RESPONSE;
  if (stubMode.kind === "reject") throw new Error("NETWORK POISONED — this suite must never reach the live network");
  if (stubMode.kind === "403") return new Response("refused", { status: 403 });
  const stub = url.endsWith("fo_ban.csv") ? stubMode.csv : stubMode.page;
  return new Response(stub.body ?? "", { status: stub.status, headers: { "content-type": url.endsWith("fo_ban.csv") ? "text/csv" : "text/html" } });
}) as unknown as typeof fetch;

const SUT_PATH = require.resolve("../../src/lib/market-data/fno-ban-list");
const SUT_FRESH = SUT_PATH + "?iso=fno-ban-list-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/fno-ban-list");

beforeEach(() => {
  banRows = [];
  stubMode = { kind: "403" };
  fetchCalls = [];
});

const CSV_FIXTURE = [
  "Securities banned for trade in F&O as on 2026-11-04",
  "SL,SYMBOL,CURRENT STATUS",
  "1,RELIANCE,IN F&O BAN",
  "2,HAL,IN F&O BAN",
  "3,PNB,IN F&O BAN",
  "4,BAJAJ-AUTO,IN F&O BAN",
  "5,M&M,IN F&O BAN",
  "6,reliance,IN F&O BAN",
  "7,SYMBOL,IN F&O BAN",
].join("\n");

const HTML_FIXTURE = [
  "<html><body>",
  "<p>Securities under ban for the next day, as on 2026-11-05</p>",
  "<table>",
  "<tr><td>Sr No</td><td>Symbol</td><td>Current Status</td></tr>",
  '<tr><td>1</td><td><a href="/companies/reliance">RELIANCE</a></td><td>IN F&O BAN</td></tr>',
  "<tr><td>2</td><td>HAL</td><td>IN F&O BAN</td></tr>",
  "<tr><td>3</td><td>M&amp;M</td><td>IN F&O BAN</td></tr>",
  "<tr><td>4</td><td>IDEA</td><td>IN F&O BAN</td></tr>",
  "<tr><td>5</td><td>PNB</td><td>IN F&O BAN</td></tr>",
  "</table></body></html>",
].join("\n");

const UNDATED_HTML_FIXTURE = [
  "<html><body><table>",
  "<tr><td>Sr No</td><td>Symbol</td><td>Current Status</td></tr>",
  "<tr><td>1</td><td>IDEA</td><td>IN F&O BAN</td></tr>",
  "</table></body></html>",
].join("\n");

function expectedTodayIstKey(): string {
  const d = new Date(Date.now() + (5 * 60 + 30) * 60 * 1000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

describe("parseFnoBanSymbols — the CSV/TSV shape (PURE)", () => {
  test("the documented fixture → exactly the 5 symbols, deduped (case-variant + header-word rows never land), the preamble's own date", () => {
    expect(SUT.parseFnoBanSymbols(CSV_FIXTURE)).toEqual({
      dateKey: "2026-11-04",
      symbols: ["RELIANCE", "HAL", "PNB", "BAJAJ-AUTO", "M&M"],
    });
  });

  test("a TSV serve with a SYMBOL header → the symbol column, tab-split", () => {
    const tsv = "SYMBOL\tSTATUS\nRELIANCE\tIN F&O BAN\nHAL\tIN F&O BAN\nPNB\tIN F&O BAN\n";
    expect(SUT.parseFnoBanSymbols(tsv)).toEqual({ dateKey: null, symbols: ["RELIANCE", "HAL", "PNB"] });
  });

  test("a bare whitespace list WITH a SYMBOL header → parsed; lowercase input uppercases", () => {
    expect(SUT.parseFnoBanSymbols("SYMBOL\nreliance\nhal\n")).toEqual({ dateKey: null, symbols: ["RELIANCE", "HAL"] });
  });
});

describe("parseFnoBanSymbols — the HTML shape (PURE)", () => {
  test("the documented fixture → the 5 symbols (anchor stripped, M&amp;M decoded, serials/statuses/header row rejected), the page's own date", () => {
    expect(SUT.parseFnoBanSymbols(HTML_FIXTURE)).toEqual({
      dateKey: "2026-11-05",
      symbols: ["RELIANCE", "HAL", "M&M", "IDEA", "PNB"],
    });
  });
});

describe("the symbol gate — junk never lands, never a fabricated row", () => {
  test("spaces, over-length, digits-only, out-of-charset cells are all rejected; the honest ones survive", () => {
    const csv = [
      "SL,SYMBOL,STATUS",
      "1,ABC DEF,IN BAN",
      "2,TOO-LONG-ABCDEFGHIJKLMNOP,IN BAN",
      "3,123456,IN BAN",
      "4,ABC.DEF,IN BAN",
      "5,GOODONE,IN BAN",
      "6,ALSO-OK_2,IN BAN",
    ].join("\n");
    expect(SUT.parseFnoBanSymbols(csv)).toEqual({ dateKey: null, symbols: ["GOODONE", "ALSO-OK_2"] });
  });
});

describe("empty/garbage inputs → 0 symbols (never a throw, never a guess)", () => {
  test("empty/blank bodies", () => {
    expect(SUT.parseFnoBanSymbols("")).toEqual({ dateKey: null, symbols: [] });
    expect(SUT.parseFnoBanSymbols("   \n\n  ")).toEqual({ dateKey: null, symbols: [] });
  });

  test("prose garbage can never pass the gate", () => {
    expect(SUT.parseFnoBanSymbols("This page could not be loaded. Please try again later.")).toEqual({ dateKey: null, symbols: [] });
  });

  test("a numeric CSV with no symbol header → parse refused; a header-only file → nothing; a headerless bare list → refused", () => {
    expect(SUT.parseFnoBanSymbols("1,2,3\n4,5,6\n")).toEqual({ dateKey: null, symbols: [] });
    expect(SUT.parseFnoBanSymbols("SL,SYMBOL,STATUS\n")).toEqual({ dateKey: null, symbols: [] });
    expect(SUT.parseFnoBanSymbols("RELIANCE\nHAL\nPNB\n")).toEqual({ dateKey: null, symbols: [] });
  });

  test("a date with no rows stays honest: the dateKey parses, the symbols stay []", () => {
    expect(SUT.parseFnoBanSymbols("no ban list table today, as on 2026-11-05")).toEqual({ dateKey: "2026-11-05", symbols: [] });
  });
});

describe("syncFnoBanList — the honest-degrade fetch half (fetch STUBBED, never live)", () => {
  test("a REJECTING fetch (the required degrade case) ⇒ {ok:false}, the documented note, zero writes, both locations tried in order", async () => {
    stubMode = { kind: "reject" };
    const r = await SUT.syncFnoBanList();
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.note).toContain("NSE ban-list unreachable from this network — the desktop build fetches it");
    expect(banRows.length).toBe(0);
    expect(fetchCalls).toEqual([SUT.FNO_BAN_PAGE_URL, SUT.FNO_BAN_CSV_URL]);
  }, 15_000);

  test("the 403 wall (this datacenter's lived reality) ⇒ the same honest unreachable note, zero writes", async () => {
    stubMode = { kind: "403" };
    const r = await SUT.syncFnoBanList();
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.note).toContain("NSE ban-list unreachable from this network — the desktop build fetches it");
    expect(r.note).toContain("HTTP 403");
    expect(banRows.length).toBe(0);
  }, 15_000);

  test("the page refused but the archived CSV served (the desktop ladder) ⇒ upserts under the CSV's own date, idempotent", async () => {
    stubMode = { kind: "serve", page: { status: 403 }, csv: { status: 200, body: CSV_FIXTURE } };
    const r = await SUT.syncFnoBanList();
    expect(fetchCalls).toEqual([SUT.FNO_BAN_PAGE_URL, SUT.FNO_BAN_CSV_URL]);
    expect(r.ok).toBe(true);
    expect(r.rowsWritten).toBe(5);
    expect(r.note).toContain("2026-11-04 (the page's own date)");
    expect(r.note).toContain("ban-list membership blocks fresh F&O positions — a ban day matters for swing liquidity, nothing here is option-chain data");
    expect(banRows.length).toBe(5);
    expect(banRows.map((x) => x.symbol).sort()).toEqual(["BAJAJ-AUTO", "HAL", "M&M", "PNB", "RELIANCE"]);
    expect(banRows.every((x) => x.dateKey === "2026-11-04")).toBe(true);

    const again = await SUT.syncFnoBanList();
    expect(again.ok).toBe(true);
    expect(again.rowsWritten).toBe(5);
    expect(banRows.length).toBe(5);
  }, 30_000);

  test("a served page with no date of its own ⇒ today's IST date stamped, LABELLED, rows landed, ladder stops at the first serving location", async () => {
    stubMode = { kind: "serve", page: { status: 200, body: UNDATED_HTML_FIXTURE }, csv: { status: 404 } };
    const r = await SUT.syncFnoBanList();
    expect(fetchCalls).toEqual([SUT.FNO_BAN_PAGE_URL]);
    expect(r.ok).toBe(true);
    expect(r.rowsWritten).toBe(1);
    expect(r.note).toContain("today's IST date stamped");
    const expected = expectedTodayIstKey();
    expect(banRows.length).toBe(1);
    expect(banRows[0]!.symbol).toBe("IDEA");
    expect(banRows[0]!.dateKey).toBe(expected);
  }, 15_000);

  test("a served but unparsable body at both locations ⇒ the honest no-rows note, zero writes (possibly a zero-ban day — never a fabricated row)", async () => {
    stubMode = { kind: "serve", page: { status: 200, body: "<html><body>maintenance</body></html>" }, csv: { status: 200, body: "1,2,3\n4,5,6\n" } };
    const r = await SUT.syncFnoBanList();
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.note).toContain("no parsable ban rows");
    expect(banRows.length).toBe(0);
  }, 15_000);
});
