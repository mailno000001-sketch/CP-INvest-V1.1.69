import { beforeEach, describe, expect, mock, test } from "bun:test";

type SectorRow = {
  id: string;
  indexKey: string;
  indexName: string;
  dateKey: string;
  open: number | null;
  high: number | null;
  low: number | null;
  close: number;
  volume: bigint | null;
  turnoverCrore: number | null;
  source: string;
};

let sectorRows: SectorRow[] = [];

let indicatorRows: Array<{ name: string; dateKey: string; value: number | null; source: string }> = [];

const fakeDb = {
  sectorIndexPoint: {
    upsert: async (args: {
      where: { indexKey_dateKey: { indexKey: string; dateKey: string } };
      create: Omit<SectorRow, "id">;
      update: Partial<Omit<SectorRow, "id" | "dateKey" | "indexKey">>;
    }) => {
      const w = args.where.indexKey_dateKey;
      const existing = sectorRows.find((r) => r.indexKey === w.indexKey && r.dateKey === w.dateKey);
      if (existing) {
        Object.assign(existing, { ...args.create, id: existing.id });
        return { ...existing };
      }
      const row: SectorRow = { id: `sip${sectorRows.length}`, ...args.create };
      sectorRows.push(row);
      return { ...row };
    },
  },
  marketIndicatorPoint: {
    findUnique: async (args: { where: { name_dateKey: { name: string; dateKey: string } } }) => {
      const w = args.where.name_dateKey;
      return indicatorRows.find((r) => r.name === w.name && r.dateKey === w.dateKey) ?? null;
    },
    upsert: async (args: {
      where: { name_dateKey: { name: string; dateKey: string } };
      create: { name: string; dateKey: string; value: number | null; source: string };
      update: { value: number | null; source: string };
    }) => {
      const w = args.where.name_dateKey;
      const existing = indicatorRows.find((r) => r.name === w.name && r.dateKey === w.dateKey);
      if (existing) {
        existing.value = args.update.value;
        existing.source = args.update.source;
        return { ...existing };
      }
      const row = { ...args.create };
      indicatorRows.push(row);
      return { ...row };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

type StubMode = { kind: "reject" } | { kind: "403" } | { kind: "404" } | { kind: "serve"; body: string };
let stubMode: StubMode = { kind: "403" };
let fetchCalls: string[] = [];

globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  fetchCalls.push(url);
  if (stubMode.kind === "reject") throw new Error("NETWORK POISONED — this suite must never reach the live network");
  if (stubMode.kind === "403") return new Response("refused", { status: 403 });
  if (stubMode.kind === "404") return new Response("not found", { status: 404 });
  return new Response(stubMode.body, { status: 200, headers: { "content-type": "text/csv" } });
}) as unknown as typeof fetch;

const SUT_PATH = require.resolve("../../src/lib/market-data/sector-index-levels");
const SUT_FRESH = SUT_PATH + "?iso=sector-index-levels-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const SUT = (await import(SUT_FRESH)) as typeof import("../../src/lib/market-data/sector-index-levels");

const MI_PATH = require.resolve("../../src/lib/market-data/market-indicators");

beforeEach(async () => {
  sectorRows = [];
  indicatorRows = [];
  stubMode = { kind: "403" };
  fetchCalls = [];

  mock.module("@/lib/db", () => ({ db: fakeDb }));
  mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));
  if (require.cache[MI_PATH]) delete require.cache[MI_PATH];
  const freshMI = (await import(MI_PATH + "?iso=sector-index-levels-test-mi")) as typeof import("../../src/lib/market-data/market-indicators");
  mock.module(MI_PATH, () => freshMI);
});

const IND_CLOSE_ALL_FIXTURE = [
  "Index Name,Index Date,Open,High,Low,Close,Volume,Turnover",
  "Nifty 50,30-Oct-2026,24771.80,24816.35,24700.15,24810.50,,27459.87",
  "Nifty IT,30-Oct-2026,37101.05,37201.35,36980.10,37150.25,0,4872.13",
  "Nifty Bank,30-Oct-2026,55012.40,55188.70,54876.20,55101.45,,7950.02",
  "Nifty 50 TR,30-Oct-2026,29011.20,29055.10,28975.40,29040.80,,0",
  "Nifty Alpha 50,30-Oct-2026,61000.00,61200.00,60800.00,61150.00,,0",
  "Nifty 50,30-Oct-2026,24771.80,24816.35,24700.15,99999.99,,0",
  "Nifty Realty,30-Oct-2026,,,,901.25,,0",
  "Nifty Metal,30-Oct-2026,9000.00,9050.00,8950.00,abc,,0",
  "Nifty Media,30-Oct-2026,1500.00,1510.00,1490.00,0,,0",
  "India VIX,30-Oct-2026,10.50,11.00,10.20,10.80,,0",

  "Nifty Corporate Bond Index,30-Oct-2026,2310.15,2315.40,2305.10,2312.80,,0",
  "Nifty 10 Yr Benchmark G-Sec,30-Oct-2026,101.45,101.60,101.20,101.52,,0",
].join("\n");

const UPPERCASE_COMMA_FIXTURE = [
  "Index Name,Index Date,Open,High,Low,Close,Volume,Turnover",
  '"NIFTY 50","30-Oct-2026","24,700.00","24,850.00","24,650.00","24,812.60","",27000.00',
  '"NIFTY IT","30-Oct-2026","37,000.00","37,300.00","36,900.00","37,250.10","1200000",4900.00',
].join("\n");

const UNDATED_FIXTURE = [
  "Index Name,Index Date,Open,High,Low,Close,Volume,Turnover",
  "Nifty 50,30/10/2026,1,2,3,24810.50,,0",
  "Nifty IT,30/10/2026,1,2,3,37150.25,,0",
].join("\n");

const VALUED_FIXTURE = [
  "Index Name,Index Date,Open,High,Low,Close,Volume,Turnover,P/E,P/B,Div Yield",
  "Nifty 50,30-Oct-2026,24771.80,24816.35,24700.15,24810.50,,27459.87,22.35,3.92,1.24",
  "Nifty IT,30-Oct-2026,37101.05,37201.35,36980.10,37150.25,0,4872.13,,7.10,2.10",
].join("\n");

describe("sector-index-levels — the URL builder (the documented NSE convention)", () => {
  test("exact dates: 2026-10-30 → ind_close_all_30102026.csv (DDMMYYYY day-stamped)", () => {
    expect(SUT.indCloseAllUrlFor("2026-10-30")).toBe("https://archives.nseindia.com/content/indices/ind_close_all_30102026.csv");

    expect(SUT.indCloseAllUrlFor("2026-01-05")).toBe("https://archives.nseindia.com/content/indices/ind_close_all_05012026.csv");
    expect(SUT.indCloseAllUrlFor("2027-12-31")).toBe("https://archives.nseindia.com/content/indices/ind_close_all_31122027.csv");
  });
});

describe("parseSectorIndexCsv — the documented fixture (PURE)", () => {
  test("exactly the 7 allow-listed rows land (5 sector rows + the two lane-3a bond rows): verbatim names, ISO date, OHLC/volume/turnover hand-derived; TR/Alpha twins excluded", () => {
    const r = SUT.parseSectorIndexCsv(IND_CLOSE_ALL_FIXTURE);
    expect(r.rows.length).toBe(7);
    expect(r.rowsSeen).toBe(10);
    const byKey = new Map(r.rows.map((x) => [x.indexKey, x]));
    const n50 = byKey.get("nifty-50")!;
    expect(n50.indexName).toBe("Nifty 50");
    expect(n50.dateKey).toBe("2026-10-30");
    expect(n50.open).toBeCloseTo(24771.8, 9);
    expect(n50.high).toBeCloseTo(24816.35, 9);
    expect(n50.low).toBeCloseTo(24700.15, 9);
    expect(n50.close).toBeCloseTo(24810.5, 9);
    expect(n50.volume).toBeNull();
    expect(n50.turnoverCrore).toBeCloseTo(27459.87, 9);
    expect(byKey.get("nifty-it")!.volume).toBe(BigInt(0));
    const realty = byKey.get("nifty-realty")!;
    expect(realty.open).toBeNull();
    expect(realty.high).toBeNull();
    expect(realty.low).toBeNull();
    expect(realty.close).toBeCloseTo(901.25, 9);
    expect(byKey.has("nifty-metal")).toBe(false);
    expect(byKey.has("nifty-media")).toBe(false);
    expect(byKey.has("india-vix")).toBe(true);

    const corpBond = byKey.get("nifty-corporate-bond")!;
    expect(corpBond.indexName).toBe("Nifty Corporate Bond Index");
    expect(corpBond.close).toBeCloseTo(2312.8, 9);
    expect(byKey.get("nifty-10yr-benchmark-gsec")!.close).toBeCloseTo(101.52, 9);
  });

  test("missing[] names every allow-listed index the file did NOT carry (a rename/retire surfaced, never filled)", () => {
    const r = SUT.parseSectorIndexCsv(IND_CLOSE_ALL_FIXTURE);
    expect(r.missing.length).toBe(SUT.SECTOR_INDEX_ALLOWLIST.length - 7);
    expect(r.missing).toContain("nifty-auto");
    expect(r.missing).toContain("nifty-pharma");
    expect(r.missing).toContain("nifty-dividend-opportunities-50");
    expect(r.missing).not.toContain("nifty-50");
    expect(r.missing).not.toContain("nifty-corporate-bond");
  });

  test("the allow-list: ~29 liquid headline indices, no TR/equal-weight twins", () => {
    expect(SUT.SECTOR_INDEX_ALLOWLIST.length).toBeGreaterThanOrEqual(25);
    expect(SUT.SECTOR_INDEX_ALLOWLIST.length).toBeLessThanOrEqual(32);
    const names = SUT.SECTOR_INDEX_ALLOWLIST.map((e) => e.name);
    for (const must of ["Nifty 50", "Nifty Bank", "Nifty IT", "Nifty Auto", "Nifty FMCG", "Nifty Pharma", "Nifty Metal", "Nifty Energy", "Nifty Realty", "Nifty Media", "Nifty PSU Bank", "India VIX"]) {
      expect(names).toContain(must);
    }
    expect(names.some((n) => / TR$/i.test(n))).toBe(false);
    expect(names.some((n) => /equal weight/i.test(n))).toBe(false);
  });

  test("UPPERCASE spellings match the allow-list case-insensitively; quoted Indian-comma numbers parse exactly", () => {
    const r = SUT.parseSectorIndexCsv(UPPERCASE_COMMA_FIXTURE);
    expect(r.rows.length).toBe(2);
    const n50 = r.rows.find((x) => x.indexKey === "nifty-50")!;
    expect(n50.indexName).toBe("NIFTY 50");
    expect(n50.close).toBeCloseTo(24812.6, 9);
    expect(n50.open).toBeCloseTo(24700, 9);
    const it = r.rows.find((x) => x.indexKey === "nifty-it")!;
    expect(it.volume).toBe(BigInt(1200000));
  });

  test("a header-only file, an empty body and a headerless list all refuse honestly", () => {
    expect(SUT.parseSectorIndexCsv("Index Name,Index Date,Open,High,Low,Close,Volume,Turnover\n").rows).toEqual([]);
    expect(SUT.parseSectorIndexCsv("").rows).toEqual([]);
    expect(SUT.parseSectorIndexCsv("Nifty 50,30-Oct-2026,1,2,3,24810.50,,0\nNifty IT,30-Oct-2026,1,2,3,37150.25,,0\n").rows).toEqual([]);
  });

  test("a header the documented format does not recognise ⇒ parse refused (never mis-stored)", () => {
    const r = SUT.parseSectorIndexCsv("Foo,Bar,Baz\n1,2,3\n4,5,6\n");
    expect(r.rows).toEqual([]);
    expect(r.note).toContain("did not match");
  });

  test("an allow-listed day with EVERY row failing the close gate ⇒ refusal with the honest no-rows note", () => {
    const csv = [
      "Index Name,Index Date,Open,High,Low,Close,Volume,Turnover",
      "Nifty 50,30-Oct-2026,1,2,3,-,,0",
      "Nifty Bank,30-Oct-2026,1,2,3,na,,0",
    ].join("\n");
    const r = SUT.parseSectorIndexCsv(csv);
    expect(r.rows).toEqual([]);
    expect(r.note).toContain("no allow-listed index rows parsed");
  });
});

describe("fetchSectorIndexLevels — the honest-degrade fetch half (fetch STUBBED, never live)", () => {
  test("the 403 wall (this datacenter's lived reality, live-probe 2026-11-03) ⇒ {ok:false}, the Akamai note, zero writes", async () => {
    stubMode = { kind: "403" };
    const r = await SUT.fetchSectorIndexLevels("2026-10-30");
    expect(r.ok).toBe(false);
    expect(r.rowsWritten).toBe(0);
    expect(r.note).toContain("HTTP 403");
    expect(r.note).toContain("the desktop build fetches this leg");
    expect(r.note).toContain("the day stays honestly absent");
    expect(sectorRows.length).toBe(0);
    expect(fetchCalls).toEqual([SUT.indCloseAllUrlFor("2026-10-30")]);
  });

  test("a 404 (weekend/holiday/ahead of publication) ⇒ the nothing-stored note", async () => {
    stubMode = { kind: "404" };
    const r = await SUT.fetchSectorIndexLevels("2026-10-31");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("no index-close file");
    expect(r.note).toContain("nothing stored, nothing guessed");
  });

  test("a REJECTING fetch ⇒ {ok:false} with the failure note, never a thrown error", async () => {
    stubMode = { kind: "reject" };
    const r = await SUT.fetchSectorIndexLevels("2026-10-30");
    expect(r.ok).toBe(false);
    expect(r.note).toContain("fetch failed");
  });

  test("a served file ⇒ upserts under the FILE's own date (not the requested one when they differ), idempotent on re-fetch", async () => {
    stubMode = { kind: "serve", body: IND_CLOSE_ALL_FIXTURE };

    const r = await SUT.fetchSectorIndexLevels("2026-10-29");
    expect(r.ok).toBe(true);
    expect(r.storedDateKey).toBe("2026-10-30");
    expect(r.rowsWritten).toBe(7);
    expect(r.note).toContain("the file's own date");
    expect(r.note).toContain("allow-listed index(es) absent");
    expect(r.missing.length).toBe(SUT.SECTOR_INDEX_ALLOWLIST.length - 7);
    expect(sectorRows.length).toBe(7);
    expect(sectorRows.every((x) => x.dateKey === "2026-10-30")).toBe(true);
    expect(sectorRows.find((x) => x.indexKey === "nifty-50")!.source).toBe("nse-ind-close-all");

    const again = await SUT.fetchSectorIndexLevels("2026-10-29");
    expect(again.ok).toBe(true);
    expect(again.rowsWritten).toBe(7);
    expect(sectorRows.length).toBe(7);
  });

  test("a served file with NO parsable date ⇒ the REQUESTED date stamped, LABELLED in the note", async () => {
    stubMode = { kind: "serve", body: UNDATED_FIXTURE };
    const r = await SUT.fetchSectorIndexLevels("2026-10-30");
    expect(r.ok).toBe(true);
    expect(r.storedDateKey).toBe("2026-10-30");
    expect(r.note).toContain("stamped and labelled");
    expect(sectorRows.length).toBe(2);
    expect(sectorRows.every((x) => x.dateKey === "2026-10-30")).toBe(true);
  });
});

describe("sector-index-levels — the deterministic NIFTY 50 valuation lane (the 2026-11-13 pass)", () => {
  test("PURE parse: a file vintage WITH the P/E,P/B,Div Yield columns carries them null-honest (blank cells stay null)", () => {
    const r = SUT.parseSectorIndexCsv(VALUED_FIXTURE);
    expect(r.rows).toHaveLength(2);
    const byKey = new Map(r.rows.map((x) => [x.indexKey, x]));
    expect(byKey.get("nifty-50")!.pe).toBe(22.35);
    expect(byKey.get("nifty-50")!.pb).toBe(3.92);
    expect(byKey.get("nifty-50")!.divYield).toBe(1.24);

    expect(byKey.get("nifty-it")!.pe).toBeNull();
    expect(byKey.get("nifty-it")!.pb).toBe(7.10);
  });

  test("PURE parse: the documented 8-column vintage (no valuation columns) ⇒ pe/pb/divYield all null (an absent column is a fact, never a guess)", () => {
    const r = SUT.parseSectorIndexCsv(IND_CLOSE_ALL_FIXTURE);
    for (const row of r.rows) {
      expect(row.pe).toBeNull();
      expect(row.pb).toBeNull();
      expect(row.divYield).toBeNull();
    }
  });

  test("FETCH half: a served valued file persists the NIFTY 50 PE/PB/DY points with source \"nse-ind-close-all\" (the deterministic primary; the websearch-llm sweep's polite skip then yields)", async () => {
    stubMode = { kind: "serve", body: VALUED_FIXTURE };

    const SUT_FRESH_HERE = (await import(SUT_PATH + "?iso=sector-index-levels-test-fetchlane")) as typeof import("../../src/lib/market-data/sector-index-levels");
    const r = await SUT_FRESH_HERE.fetchSectorIndexLevels("2026-10-30");
    expect(r.ok).toBe(true);
    expect(r.rowsWritten).toBe(2);
    expect(r.note).toContain("3 NIFTY 50 valuation point(s) stored (deterministic nse-ind-close-all lane)");
    const byName = new Map(indicatorRows.map((x) => [x.name, x]));
    expect(byName.get("NIFTY50_PE")!.value).toBe(22.35);
    expect(byName.get("NIFTY50_PB")!.value).toBe(3.92);
    expect(byName.get("NIFTY50_DY")!.value).toBe(1.24);
    expect(new Set(indicatorRows.map((x) => x.source))).toEqual(new Set(["nse-ind-close-all"]));
  });

  test("FETCH half: the 8-column vintage persists NO valuation points (the lane honestly writes nothing)", async () => {
    stubMode = { kind: "serve", body: IND_CLOSE_ALL_FIXTURE };
    const r = await SUT.fetchSectorIndexLevels("2026-10-30");
    expect(r.ok).toBe(true);
    expect(indicatorRows).toHaveLength(0);
    expect(r.note).not.toContain("valuation point");
  });
});
