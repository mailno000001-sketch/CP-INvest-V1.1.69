import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { fetchKiteNamedScrips, kiteDormantStocks, type KiteScrip } from "../../src/lib/market-data/kite";

const realFetch = globalThis.fetch;
const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
let fetchImpl: ((url: string) => Promise<Response>) | null = null;

const HEADER =
  "instrument_token,exchange_token,tradingsymbol,name,last_price,expiry,strike,tick_size,lot_size,instrument_type,segment,exchange";

function line(token: string, exchToken: string, sym: string, name: string, tail = ",0,,0,0.05,1,EQ,BSE,BSE"): string {
  return `${token},${exchToken},${sym},${name}${tail}`;
}

const csvRes = (text: string) => new Response(text, { status: 200, headers: { "Content-Type": "text/csv" } });

const dump = (lines: string[]) => [HEADER, ...lines].join("\n") + "\n";

function serveCsv(text: string) {
  fetchImpl = async (url) => {
    if (url === "https://api.kite.trade/instruments") return csvRes(text);
    return new Response("not found", { status: 404 });
  };
}

const G = globalThis as unknown as {
  __kiteStore?: { at: number; named: KiteScrip[]; inFlight: Promise<KiteScrip[]> | null };
};
const freshStore = () => {
  G.__kiteStore = { at: 0, named: [], inFlight: null };
};

beforeEach(() => {
  fetchCalls.length = 0;
  fetchImpl = null;
  freshStore();
  globalThis.fetch = (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    fetchCalls.push({ url: u, init });
    if (fetchImpl) return fetchImpl(u);
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  fetchImpl = null;
  freshStore();
});

describe("fetchKiteNamedScrips — happy path", () => {
  test("clean BSE equity rows parse to { ticker, name, bseCode }", async () => {
    serveCsv(dump([

      line("512097", "500325", "RELIANCE", "Reliance Industries Limited"),
      line("5135", "513164", "harcr", "Haria Exports Limited"),
    ]));

    const scrips = await fetchKiteNamedScrips();
    expect(scrips).toEqual([
      { ticker: "RELIANCE", name: "Reliance Industries Limited", bseCode: "500325" },
      { ticker: "HARCR", name: "Haria Exports Limited", bseCode: "513164" },
    ]);

    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe("https://api.kite.trade/instruments");
    const headers = new Headers(fetchCalls[0].init?.headers);
    expect(headers.get("User-Agent")).toContain("Mozilla/5.0");
    expect(headers.get("Accept")).toBe("text/csv");
  });

  test("empty text / header-only / blank-lines-only → [] (never a throw)", async () => {
    for (const text of ["", HEADER + "\n", HEADER, "\n\n\n"]) {
      serveCsv(text);
      expect(await fetchKiteNamedScrips()).toEqual([]);
    }
  });

  test("CRLF endings, trailing spaces and blank lines between rows are tolerated", async () => {
    serveCsv(
      HEADER + "\r\n" +
      "\r\n" +
      line("512097", "500325", "RELIANCE", "Reliance Industries Limited") + " \r\n" +
      "\r\n" +
      line("5135", "513164", "HARCR", "Haria Exports Limited") + "\r\n",
    );
    const scrips = await fetchKiteNamedScrips();
    expect(scrips.map((s) => s.ticker)).toEqual(["RELIANCE", "HARCR"]);
  });
});

describe("fetchKiteNamedScrips — junk filters", () => {
  test("only lines ending ',EQ,BSE,BSE' survive the fast path (NSE and non-EQ lines dropped)", async () => {
    serveCsv(dump([
      line("5860", "RELIANCE", "RELIANCE", "Reliance Industries Limited", ",0,,0,0.05,1,EQ,NSE,NSE"),
      line("1", "2", "NIFTY_F1", "Nifty Future", ",0,2026-10-29,24500,0.05,75,FUTIDX,NSE,NSE"),
      line("512097", "500325", "RELIANCE", "Reliance Industries Limited"),
    ]));
    const scrips = await fetchKiteNamedScrips();
    expect(scrips.map((s) => s.ticker)).toEqual(["RELIANCE"]);
  });

  test("debt codes are dropped: dash-suffixed G-Sec/SDL codes and digits-letters-digits codes", async () => {
    serveCsv(dump([
      line("1", "11", "810TVSH29-N0", "810TVSH29-N0 GOI SR"),
      line("2", "22", "773GJSDL29", "773GJSDL29 SDL"),
      line("3", "33", "736IOCL29", "736IOCL29 GOI SR"),
      line("4", "44", "540730", "Numeric Symbol Co"),
      line("5", "55", "3MINDIA", "3M India Limited"),
    ]));
    const scrips = await fetchKiteNamedScrips();
    expect(scrips.map((s) => s.ticker)).toEqual(["540730", "3MINDIA"]);
  });

  test("INAV lines are dropped (substring match on the symbol)", async () => {
    serveCsv(dump([
      line("1", "11", "INAVNIFTY", "Nifty BeES iNAV"),
      line("2", "22", "GOLD-INAV", "Gold ETF iNAV"),
      line("3", "33", "RELIANCE", "Reliance Industries Limited"),
    ]));
    const scrips = await fetchKiteNamedScrips();
    expect(scrips.map((s) => s.ticker)).toEqual(["RELIANCE"]);
  });

  test("fund / debt NAMES are dropped — but honest edge names survive", async () => {
    serveCsv(dump([
      line("1", "11", "SBIMF", "SBI MUTUAL FUND - GROWTH"),
      line("2", "22", "GOI726", "7.26 GOI SR 2026"),
      line("3", "33", "GOILOAN", "GOI LOAN 2035"),
      line("4", "44", "TBILL", "TREASURY BILL 91"),
      line("5", "55", "SDL726", "SDL 7.26 GOI 2028"),
      line("6", "66", "3MINDIA", "3M INDIA LTD"),
      line("7", "77", "TVSHOLD", "TVS HOLDINGS LIMITED"),
      line("8", "88", "NONAME", ""),
    ]));
    const scrips = await fetchKiteNamedScrips();
    expect(scrips.map((s) => s.ticker)).toEqual(["3MINDIA", "TVSHOLD"]);
  });

  test("empty symbol or empty exchange_token → dropped (even with a clean name)", async () => {
    serveCsv(dump([
      line("1", "11", "", "No Symbol Co"),
      line("2", "", "NO_CODE", "No Code Co"),
      line("3", "33", "RELIANCE", "Reliance Industries Limited"),
    ]));
    const scrips = await fetchKiteNamedScrips();
    expect(scrips.map((s) => s.ticker)).toEqual(["RELIANCE"]);
  });

  test("short lines (< 12 columns) that still end with the magic suffix are dropped", async () => {
    serveCsv(dump([
      "512097,500325,RELIANCE,Reliance Industries Limited,0,,0,0.05,EQ,BSE,BSE",
      line("5135", "513164", "HARCR", "Haria Exports Limited"),
    ]));
    const scrips = await fetchKiteNamedScrips();
    expect(scrips.map((s) => s.ticker)).toEqual(["HARCR"]);
  });

  test("duplicate tradingsymbols dedupe to the FIRST row (dedupe key is the symbol, not the code)", async () => {
    serveCsv(dump([
      line("1", "111", "DUP", "First Company"),
      line("2", "222", "DUP", "Second Company"),
    ]));
    const scrips = await fetchKiteNamedScrips();
    expect(scrips).toEqual([{ ticker: "DUP", name: "First Company", bseCode: "111" }]);
  });

  test("quoted names: embedded commas stay one field, doubled quotes unescape", async () => {
    serveCsv(dump([
      line("1", "11", "COMMA", '"Reliance Industries, Limited"'),
      line("2", "22", "QUOTED", '"THE ""REAL"" COMPANY"'),
    ]));
    const scrips = await fetchKiteNamedScrips();
    expect(scrips.map((s) => s.name)).toEqual(['Reliance Industries, Limited', 'THE "REAL" COMPANY']);
  });
});

describe("fetchKiteNamedScrips — store lifecycle and honest failures", () => {
  test("24 h cache: an immediate second call fetches NOTHING", async () => {
    serveCsv(dump([line("512097", "500325", "RELIANCE", "Reliance Industries Limited")]));
    await fetchKiteNamedScrips();
    const again = await fetchKiteNamedScrips();
    expect(fetchCalls).toHaveLength(1);
    expect(again.map((s) => s.ticker)).toEqual(["RELIANCE"]);
  });

  test("force = true refetches even inside the TTL window", async () => {
    serveCsv(dump([line("512097", "500325", "RELIANCE", "Reliance Industries Limited")]));
    await fetchKiteNamedScrips();
    await fetchKiteNamedScrips(true);
    expect(fetchCalls).toHaveLength(2);
  });

  test("HTTP error → [] (kite never throws — unlike yahoo-screener)", async () => {
    fetchImpl = async () => new Response("service unavailable", { status: 503 });
    expect(await fetchKiteNamedScrips()).toEqual([]);
  });

  test("network failure → [] (honest empty, never a throw)", async () => {
    fetchImpl = async () => {
      throw new Error("fetch failed: connection refused");
    };
    expect(await fetchKiteNamedScrips()).toEqual([]);
  });

  test("stale-serve: an EXPIRED store survives a fetch failure with the previous snapshot", async () => {

    G.__kiteStore = {
      at: Date.now() - 25 * 3600_000,
      named: [{ ticker: "STALE", name: "Stale Company", bseCode: "999" }],
      inFlight: null,
    };
    fetchImpl = async () => {
      throw new Error("fetch failed: connection refused");
    };
    const scrips = await fetchKiteNamedScrips();
    expect(scrips).toEqual([{ ticker: "STALE", name: "Stale Company", bseCode: "999" }]);
  });
});

describe("kiteDormantStocks — BSE-only companies no live source covers", () => {
  test("scrips whose ticker is NOT in the covered set are returned", async () => {
    serveCsv(dump([
      line("512097", "500325", "RELIANCE", "Reliance Industries Limited"),
      line("1", "11", "TCS", "Tata Consultancy Services"),
      line("5135", "513164", "HARCR", "Haria Exports Limited"),
    ]));
    const dormant = await kiteDormantStocks(new Set(["RELIANCE", "TCS"]));
    expect(dormant).toEqual([{ ticker: "HARCR", name: "Haria Exports Limited", bseCode: "513164" }]);
  });

  test("everything covered → empty list (and the shared fetch cache means ONE dump fetch)", async () => {
    serveCsv(dump([line("512097", "500325", "RELIANCE", "Reliance Industries Limited")]));
    const dormant = await kiteDormantStocks(new Set(["RELIANCE"]));
    expect(dormant).toEqual([]);
    expect(fetchCalls).toHaveLength(1);
  });
});
