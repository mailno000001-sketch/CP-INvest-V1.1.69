import { beforeEach, describe, expect, mock, test } from "bun:test";

type CaRow = {
  ticker: string | null;
  companyName: string;
  kind: string;
  dateKey: string;
  occurredAt: Date;
  valueCr: number | null;
  ratio: string | null;
  recordDateKey: string | null;
  exDateKey: string | null;
  title: string;
  snippet: string | null;
  sourceUrl: string | null;
  source: string;
  sector: string | null;
  marketCapCr: number | null;
};

let caRows: CaRow[] = [];
let companies: Array<{ ticker: string; name: string; sector: string | null; marketCapCr: number | null }> = [];
let liveStocks: Array<{ ticker: string; name: string; sector: string | null; marketCapCr: number | null }> = [];
let createManyThrows = false;

let fetchResponse: { status: number; body: string } | null = null;

const fakeDb = {
  corporateActionRow: {
    findMany: async () => caRows.map((r) => ({ companyName: r.companyName, dateKey: r.dateKey, title: r.title })),
    createMany: async (args: { data: CaRow[] }) => {
      if (createManyThrows) throw new Error("db blip");
      caRows.push(...args.data.map((d) => ({ ...d })));
      return { count: args.data.length };
    },
  },
  company: {
    findMany: async () => companies.map((c) => ({ ...c })),
  },
  liveStock: {
    findMany: async () => liveStocks.map((l) => ({ ...l })),
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/nse-corp-actions");

beforeEach(() => {
  caRows = [];
  companies = [];
  liveStocks = [];
  createManyThrows = false;
  fetchResponse = null;
  globalThis.fetch = (async () => {
    if (fetchResponse === null) throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
    return new Response(fetchResponse.body, { status: fetchResponse.status, headers: { "content-type": "text/csv" } });
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
});

const SUT = (await import(SUT_PATH + "?iso=lint-clean-fresh")) as typeof import("../../src/lib/market-data/nse-corp-actions");

const SAMPLE_CSV = [
  "SYMBOL,SERIES,FACE VALUE,SECURITY,PURPOSE,EX DATE,RECORD DATE",
  "RELIANCE,EQ,10,Reliance Industries Limited,Dividend(Rs. 5 Per Share),02-Jan-2026,02-Jan-2026",
  "TATASTEEL,EQ,10,Tata Steel Limited,Bonus 1:2,05-Jan-2026,05-Jan-2026",
  "INFY,EQ,5,Infosys Limited,Stock Split from Rs.5/- to Re.1/-,10-Jan-2026,10-Jan-2026",
  "HDFC,EQ,2,HDFC Bank Limited,Buy Back,12-Jan-2026,12-Jan-2026",
  "SUZLON,EQ,2,Suzlon Energy Limited,Rights Issue 5:7,15-Jan-2026,15-Jan-2026",
  "VEDL,EQ,1,Vedanta Limited,Amalgamation,20-Jan-2026,20-Jan-2026",
  "JIOFIN,EQ,10,Jio Financial Services,Demergers,22-Jan-2026,22-Jan-2026",
  "TATAPOWER,EQ,1,Tata Power Company Limited,Consolidation of Rs.1/- into Rs.10/-,25-Jan-2026,25-Jan-2026",
  "WEIRD,EQ,10,Weird Purpose Company,Some Unknown Purpose Type,26-Jan-2026,26-Jan-2026",
  "BADDATES,EQ,10,Bad Dates Company,Bonus 1:1,31-Feb-2026,99/99/2026",
  ",EQ,10,,Bonus 1:1,27-Jan-2026,27-Jan-2026",
].join("\n");

describe("parseNseDateKey — the strict NSE date shapes", () => {
  const p = SUT.parseNseDateKey;
  test("dd-Mon-YYYY (the CSV's own format), all three separators", () => {
    expect(p("02-Jan-2026")).toBe("2026-01-02");
    expect(p("5 Feb 2026")).toBe("2026-02-05");
    expect(p("15/Mar/2026")).toBe("2026-03-15");
    expect(p("09-Sept-2026")).toBe("2026-09-09");
  });
  test("dd/mm/yyyy + dd-mm-yyyy + yyyy-mm-dd", () => {
    expect(p("02/01/2026")).toBe("2026-01-02");
    expect(p("02-01-2026")).toBe("2026-01-02");
    expect(p("2026-01-02")).toBe("2026-01-02");
  });
  test("junk / empty / out-of-range → null, never a guess", () => {
    for (const bad of ["", "  ", "not-a-date", "32-Jan-2026", "31-Feb-2026" , "02-Jan-26", "99/99/2026", "2026-13-01", "02-Jan-1899"]) {
      expect(p(bad)).toBeNull();
    }
  });
});

describe("classifyNsePurpose — the NSE vocabulary onto the engine's kinds", () => {
  const c = SUT.classifyNsePurpose;
  test("every CSV purpose family classifies to the engine's own kind", () => {
    expect(c("Dividend(Rs. 5 Per Share)")).toBe("DIVIDEND");
    expect(c("Bonus 1:2")).toBe("BONUS");
    expect(c("Stock Split from Rs.5/- to Re.1/-")).toBe("SPLIT");
    expect(c("Face Value Split")).toBe("SPLIT");
    expect(c("Consolidation of Rs.1/- into Rs.10/-")).toBe("SPLIT");
    expect(c("Buy Back")).toBe("BUYBACK");
    expect(c("Rights Issue 5:7")).toBe("RIGHTS");
    expect(c("Amalgamation")).toBe("ACQUISITION");
    expect(c("Demergers")).toBe("ACQUISITION");
    expect(c("Annual General Meeting")).toBe("AGM");
    expect(c("Extra-ordinary General Meeting")).toBe("AGM");
    expect(c("Name Change")).toBe("NAME-CHANGE");
    expect(c("Delisting")).toBe("DELISTING");
  });
  test("unknown vocabulary → null (counted, never guessed)", () => {
    for (const bad of ["", "Some Unknown Purpose Type", "Annual Report"]) expect(c(bad)).toBeNull();
  });
});

describe("extractNseDividendAmounts — Indian grouping never becomes a decimal point", () => {
  const e = SUT.extractNseDividendAmounts;
  test("Rs 1,250 per share stays one thousand two hundred fifty rupees", () => {
    expect(e("Dividend(Rs. 1,250 Per Share)")).toEqual([1250]);
  });
  test("grouped + decimal: Rs 1,250.50 → 1250.5", () => {
    expect(e("Dividend(Rs. 1,250.50 Per Share)")).toEqual([1250.5]);
  });
  test("a plain decimal passes through: Rs 12.5 → 12.5", () => {
    expect(e("Dividend(Rs. 12.5 Per Share)")).toEqual([12.5]);
  });
  test("two trailing digits after a lone comma read as the European decimal: Rs 12,50 → 12.5", () => {
    expect(e("Dividend(Rs. 12,50 Per Share)")).toEqual([12.5]);
  });
  test("multiple amounts deduplicate; out-of-band values are rejected (never clamped)", () => {
    expect(e("Dividend Rs. 5 per share and Rs. 5 interim")).toEqual([5]);
    expect(e("Dividend(Rs. 50000 Per Share)")).toEqual([]);
  });
});

describe("parseNseCorpActionsCsv — the pure CSV parser", () => {
  test("the sample calendar: header aliased, rows parsed, junk skipped+counted, unclassified counted", () => {
    const r = SUT.parseNseCorpActionsCsv(SAMPLE_CSV);

    expect(r.lines).toBe(11);

    expect(r.rows.map((x) => x.symbol)).toEqual([
      "RELIANCE", "TATASTEEL", "INFY", "HDFC", "SUZLON", "VEDL", "JIOFIN", "TATAPOWER", "BADDATES",
    ]);
    expect(r.skipped).toBe(1);
    expect(r.unclassified).toBe(1);

    expect(SUT.classifyNsePurpose(r.rows[0]!.purpose)).toBe("DIVIDEND");

    const bad = r.rows.find((x) => x.symbol === "BADDATES")!;
    expect(bad.exDateKey).toBeNull();
    expect(bad.recordDateKey).toBeNull();
  });
  test("header alias tolerance: lower-case + underscore + reordered columns", () => {
    const csv = ["face_value,security_name,symbol,purpose,ex_date,record_date", "10,Testco Ltd,TESTCO,Bonus 1:1,02-Jan-2026,02-Jan-2026"].join("\n");
    const r = SUT.parseNseCorpActionsCsv(csv);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ symbol: "TESTCO", security: "Testco Ltd", purpose: "Bonus 1:1", exDateKey: "2026-01-02" });
  });
  test("quoted fields with embedded commas + empty text + no header → honest empties", () => {
    const csv = [
      'SYMBOL,SERIES,SECURITY,PURPOSE,EX DATE',
      '"CO,MMA",EQ,"Weird, Name Co",Bonus 1:1,02-Jan-2026',
    ].join("\n");
    const r = SUT.parseNseCorpActionsCsv(csv);
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]!.symbol).toBe("CO,MMA");
    expect(SUT.parseNseCorpActionsCsv("")).toMatchObject({ rows: [], note: expect.stringContaining("empty CSV") });
    expect(SUT.parseNseCorpActionsCsv("col1,col2\nx,y")).toMatchObject({ rows: [], note: expect.stringContaining("no recognizable header") });
  });
});

describe("fetchNseCorpActionsDirect — the deterministic fetch+persist", () => {
  test("ok path: rows resolve BY TICKER (Company first, LiveStock fallback), dates anchor on ex-date, dedupe on re-fetch", async () => {
    companies = [{ ticker: "RELIANCE", name: "Reliance Industries Limited", sector: "Energy", marketCapCr: 1_900_000 }];
    liveStocks = [{ ticker: "TATASTEEL", name: "Tata Steel Limited", sector: "Metals", marketCapCr: 200_000 }];
    fetchResponse = { status: 200, body: SAMPLE_CSV };
    const r = await SUT.fetchNseCorpActionsDirect();
    expect(r.ok).toBe(true);

    expect(r.rowsSeen).toBe(9);
    expect(r.rowsWritten).toBe(8);
    expect(caRows).toHaveLength(8);
    const reli = caRows.find((x) => x.companyName === "Reliance Industries Limited")!;
    expect(reli.ticker).toBe("RELIANCE");
    expect(reli.kind).toBe("DIVIDEND");
    expect(reli.dateKey).toBe("2026-01-02");
    expect(reli.exDateKey).toBe("2026-01-02");
    expect(reli.valueCr).toBeNull();
    expect(reli.ratio).toBeNull();
    expect(reli.source).toBe("NSE corporate-actions calendar (deterministic CSV)");
    const tsl = caRows.find((x) => x.companyName === "Tata Steel Limited")!;
    expect(tsl.ticker).toBe("TATASTEEL");
    expect(tsl.kind).toBe("BONUS");

    const again = await SUT.fetchNseCorpActionsDirect();
    expect(again.rowsWritten).toBe(0);
    expect(caRows).toHaveLength(8);
    expect(r.note).toContain("deterministic");
  });
  test("HTTP 403 (the datacenter reality) → honest degrade, nothing written, the note names the fallback", async () => {
    fetchResponse = { status: 403, body: "" };
    const r = await SUT.fetchNseCorpActionsDirect();
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(caRows).toHaveLength(0);
    expect(r.note).toContain("Akamai blocks datacenter IPs");
  });
  test("network throw + persist failure → honest degrade, never a throw", async () => {
    fetchResponse = null;
    await expect(SUT.fetchNseCorpActionsDirect()).resolves.toMatchObject({ ok: false });
    fetchResponse = { status: 200, body: SAMPLE_CSV };
    createManyThrows = true;
    const r = await SUT.fetchNseCorpActionsDirect();
    expect(r.ok).toBe(false);
    expect(r.note).toContain("persist failed");
  });
});
