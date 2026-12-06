import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

interface CaRowFixture {
  id: string;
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
}

let caRows: CaRowFixture[] = [];
let createManyCalls = 0;

const fakeDb = {
  corporateActionRow: {

    findMany: async (args: {
      where: { companyName: { in: string[] }; dateKey: { in: string[] } };
      select?: Record<string, boolean>;
    }) =>
      caRows
        .filter(
          (r) => args.where.dateKey.in.includes(r.dateKey) && args.where.companyName.in.includes(r.companyName),
        )
        .map((r) => ({ companyName: r.companyName, dateKey: r.dateKey, title: r.title })),
    createMany: async (args: { data: Array<Omit<CaRowFixture, "id">> }) => {
      createManyCalls++;
      for (const d of args.data) caRows.push({ id: `ca${caRows.length}`, ...d });
      return { count: args.data.length };
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const SUT_PATH = require.resolve("../../src/lib/market-data/bse-corp-calendar");
const SUT_FRESH = SUT_PATH + "?iso=bse-corp-calendar-test";
if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];
const { parseBseCorpCalendar, syncBseCorpCalendar, BSE_CORP_CALENDAR_SOURCE } = (await import(
  SUT_FRESH
)) as typeof import("../../src/lib/market-data/bse-corp-calendar");

const realFetch = globalThis.fetch;
const fetchLog: string[] = [];
let fetchImpl: ((url: string) => Promise<Response>) | null = null;

beforeEach(() => {
  fetchLog.length = 0;
  caRows = [];
  createManyCalls = 0;
  globalThis.fetch = (async (url: string | URL | Request) => {
    const u = typeof url === "string" ? url : url instanceof URL ? url.toString() : url.url;
    fetchLog.push(u);
    if (fetchImpl) return fetchImpl(u);
    return new Response("", { status: 403 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fetchImpl = null;
});

const CALENDAR_FIXTURE = {
  Table: [
    {
      scrip_cd: "500325",
      symbol: "RELIANCE",
      SM_NAME: "Reliance Industries Ltd",
      Action: "Dividend",
      ExDate: "01-12-2026",
      RecordDate: "02-12-2026",
      Purpose: "Dividend of Rs 10/- per share",
    },
    {
      scrip_cd: "500180",
      SM_NAME: "HDFC Bank Ltd",
      Action: "Stock Split",
      ExDate: "2026-11-20T00:00:00",
      Purpose: "Sub-division of Rs 2/- each into 2 shares of Rs 1/-",
    },
    { scrip_cd: "JUNK", ExDate: "not-a-date" },
  ],
};

describe("parseBseCorpCalendar", () => {
  test("the 3-row fixture parses and normalizes exactly (junk row dropped)", () => {
    const rows = parseBseCorpCalendar(CALENDAR_FIXTURE);
    expect(rows.length).toBe(2);

    expect(rows[0]).toEqual({
      scripCode: "500325",
      symbol: "RELIANCE",
      companyName: "Reliance Industries Ltd",
      actionType: "Dividend",
      exDateKey: "2026-12-01",
      recordDateKey: "2026-12-02",
      details: "Dividend of Rs 10/- per share",
    });

    expect(rows[1]).toEqual({
      scripCode: "500180",
      symbol: null,
      companyName: "HDFC Bank Ltd",
      actionType: "Stock Split",
      exDateKey: "2026-11-20",
      recordDateKey: null,
      details: "Sub-division of Rs 2/- each into 2 shares of Rs 1/-",
    });
  });

  test("bare-array payloads land identically (container tolerance)", () => {
    const rows = parseBseCorpCalendar(CALENDAR_FIXTURE.Table);
    expect(rows.length).toBe(2);
    expect(rows[0].exDateKey).toBe("2026-12-01");
    expect(rows[0].recordDateKey).toBe("2026-12-02");
    expect(rows[1].exDateKey).toBe("2026-11-20");
    expect(rows[1].recordDateKey).toBe(null);
  });

  test("empty / garbage payloads → 0 rows, never a crash", () => {
    const junk: unknown[] = [
      null,
      undefined,
      42,
      "garbage",
      {},
      { Table: [] },
      { table: [] },
      { data: [] },
      [],
      [null, 7, "x", true],
    ];
    for (const j of junk) {
      expect(parseBseCorpCalendar(j).length).toBe(0);
    }
  });

  test("impossible dates normalize to null — never a fabricated key", () => {
    const rows = parseBseCorpCalendar([
      {
        scrip_cd: "533174",
        SM_NAME: "Impossible Dates Ltd",
        Action: "AGM",
        ExDate: "32-13-2026",
        RecordDate: "2026-02-31",
      },
    ]);
    expect(rows.length).toBe(1);
    expect(rows[0].actionType).toBe("AGM");
    expect(rows[0].exDateKey).toBe(null);
    expect(rows[0].recordDateKey).toBe(null);
  });

  test("a purpose-only row derives its action type from the purpose text", () => {
    const rows = parseBseCorpCalendar([
      { scrip_cd: "532540", SM_NAME: "Purpose Only Ltd", Purpose: "Bonus issue of 1:1" },
    ]);
    expect(rows.length).toBe(1);
    expect(rows[0].actionType).toBe("BONUS");
    expect(rows[0].details).toBe("Bonus issue of 1:1");
    expect(rows[0].exDateKey).toBe(null);
    expect(rows[0].recordDateKey).toBe(null);
  });
});

describe("syncBseCorpCalendar", () => {
  test("datacenter reality: both ladder legs 403 → the honest desktop note, nothing written", async () => {
    const res = await syncBseCorpCalendar();
    expect(res.ok).toBe(false);
    expect(res.rowsWritten).toBe(0);
    expect(res.note).toBe(
      "BSE corp-action calendar Akamai-blocked from this datacenter — runs on the owner's desktop build",
    );

    expect(fetchLog.length).toBe(2);
    expect(fetchLog[0]).toContain("api.bseindia.com/BseDataAPI/CorpAction/w");
    expect(fetchLog[0]).toContain("FromDate=");
    expect(fetchLog[1]).toContain("api.bseindia.com/BseIndiaAPI/api/AnnSubCategoryGetData/Page");
    expect(fetchLog[1]).toContain("strSrc=corporateaction");

    expect(createManyCalls).toBe(0);
    expect(caRows.length).toBe(0);
  });

  test("desktop path: a reachable calendar stores tracker-shaped rows honestly", async () => {
    fetchImpl = () =>
      Promise.resolve(new Response(JSON.stringify(CALENDAR_FIXTURE), { status: 200 }));
    const res = await syncBseCorpCalendar();
    expect(res.ok).toBe(true);
    expect(res.rowsWritten).toBe(2);

    expect(res.note).toBe("2 corporate-action calendar rows stored (0 skipped honestly — never guessed)");
    expect(fetchLog.length).toBe(1);

    expect(caRows.length).toBe(2);

    expect(caRows[0].ticker).toBe("RELIANCE");
    expect(caRows[0].companyName).toBe("Reliance Industries Ltd");
    expect(caRows[0].kind).toBe("DIVIDEND");
    expect(caRows[0].dateKey).toBe("2026-12-01");
    expect(caRows[0].exDateKey).toBe("2026-12-01");
    expect(caRows[0].recordDateKey).toBe("2026-12-02");
    expect(caRows[0].occurredAt.toISOString().slice(0, 10)).toBe("2026-12-01");
    expect(caRows[0].valueCr).toBe(null);
    expect(caRows[0].ratio).toBe(null);
    expect(caRows[0].source).toBe("bse-corp-calendar");
    expect(BSE_CORP_CALENDAR_SOURCE).toBe("bse-corp-calendar");

    expect(caRows[1].ticker).toBe(null);
    expect(caRows[1].companyName).toBe("HDFC Bank Ltd");
    expect(caRows[1].kind).toBe("SPLIT");
    expect(caRows[1].dateKey).toBe("2026-11-20");
    expect(caRows[1].exDateKey).toBe("2026-11-20");
    expect(caRows[1].recordDateKey).toBe(null);
    expect(caRows[1].valueCr).toBe(null);
    expect(caRows[1].source).toBe("bse-corp-calendar");
  });

  test("re-sync of the same calendar dedupes by company+date+title — never doubles", async () => {
    fetchImpl = () =>
      Promise.resolve(new Response(JSON.stringify(CALENDAR_FIXTURE), { status: 200 }));
    const first = await syncBseCorpCalendar();
    expect(first.ok).toBe(true);
    expect(first.rowsWritten).toBe(2);
    expect(caRows.length).toBe(2);
    expect(createManyCalls).toBe(1);

    const second = await syncBseCorpCalendar();
    expect(second.ok).toBe(false);
    expect(second.rowsWritten).toBe(0);
    expect(second.note).toContain("duplicates");

    expect(caRows.length).toBe(2);
    expect(createManyCalls).toBe(1);
  });
});
