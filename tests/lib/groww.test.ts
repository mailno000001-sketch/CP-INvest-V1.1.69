import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { cacheClear } from "../../src/lib/market-data/cache";

const realFetch = globalThis.fetch;
const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
let fetchImpl: ((url: string, init?: RequestInit) => Promise<Response>) | null = null;

beforeEach(() => {
  fetchCalls.length = 0;
  cacheClear("groww:");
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

const { getGrowwProfile } = await import("../../src/lib/market-data/groww");

function pageHtml(stockData: Record<string, unknown>): string {
  return (
    "<!DOCTYPE html><html><head>" +
    `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: { pageProps: { stockData } },
    })}</script>` +
    '</head><body><div id="__next"></div></body></html>'
  );
}

function relianceState(): Record<string, unknown> {
  return {
    header: {
      searchId: "reliance-industries-ltd",
      isin: "INE002A01018",
      displayName: "Reliance Industries",
      growwCompanyId: "GSTK500325",
      industryName: "Oil",
      nseScriptCode: "RELIANCE",
      bseScriptCode: "500325",
    },
    details: {
      businessSummary: "Reliance Industries Limited is a Fortune Global 500 company and the largest private sector company in India.",
    },
    fundamentals: [
      { name: "Market Cap", shortName: "Mkt Cap", value: "₹17,60,650Cr" },
      { name: "ROE", shortName: "ROE", value: "8.94%" },
      { name: "P/E Ratio(TTM)", shortName: "P/E Ratio(TTM)", value: "19.97" },
    ],
    similarAssets: {
      type: "STOCK",
      peerList: [
        { companyHeader: { nseScriptCode: "IOC", bseScriptCode: "530965" } },
        { companyHeader: { nseScriptCode: "BPCL", bseScriptCode: "500547" } },
        { companyHeader: { nseScriptCode: null, bseScriptCode: null } },
      ],
    },
  };
}

const okHtml = (state: Record<string, unknown>) => new Response(pageHtml(state), { status: 200, headers: { "Content-Type": "text/html" } });

describe("getGrowwProfile — page-slug fallback (search blocked, page works)", () => {
  test("502 search → validated slug page → full honest profile mapping", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("error code: 502", { status: 502 });
      if (url.endsWith("/stocks/reliance-industries")) return new Response("404 page not found", { status: 404 });
      if (url.endsWith("/stocks/reliance-industries-ltd")) return okHtml(relianceState());
      if (url.includes("/analyst_ratings")) return new Response("{}", { status: 200 });
      return new Response("404 page not found", { status: 404 });
    };

    const p = await getGrowwProfile("RELIANCE", "Reliance Industries");
    expect(p.ticker).toBe("RELIANCE");
    expect(p.degraded).toBeNull();
    expect(p.growwId).toBe("GSTK500325");
    expect(p.about).toContain("Fortune Global 500");
    expect(p.sector).toBe("Oil");
    expect(p.marketCapCr).toBe(1_760_650);
    expect(p.pe).toBe(19.97);
    expect(p.peers).toEqual(["IOC", "BPCL"]);
    expect(p.analystRatings).toEqual({ buy: null, hold: null, sell: null, targetPrice: null });
    expect(p.source).toBe("groww");
    expect(p.fetchedAt).toBeTruthy();

    expect(fetchCalls.map((c) => c.url)).toEqual([
      "https://groww.in/v1/api/stocks_data/v1/search?q=RELIANCE",
      "https://groww.in/stocks/reliance-industries",
      "https://groww.in/stocks/reliance-industries-ltd",
      "https://groww.in/v1/api/stocks_data/v1/company/GSTK500325/analyst_ratings",
    ]);

    for (const c of fetchCalls) {
      const headers = new Headers(c.init?.headers);
      expect(headers.get("User-Agent")).toContain("Mozilla/5.0");
    }
  });

  test("200-but-empty search ({}) → same slug fallback works", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("{}", { status: 200 });
      if (url.endsWith("/stocks/reliance-industries-ltd")) return okHtml(relianceState());
      if (url.includes("/analyst_ratings")) return new Response("{}", { status: 200 });
      return new Response("404 page not found", { status: 404 });
    };
    const p = await getGrowwProfile("RELIANCE", "Reliance Industries");
    expect(p.degraded).toBeNull();
    expect(p.marketCapCr).toBe(1_760_650);
  });

  test("a DB-style name ('Reliance Industries Limited') tries the stripped -ltd slug FIRST", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("error code: 502", { status: 502 });
      if (url.endsWith("/stocks/reliance-industries-ltd")) return okHtml(relianceState());
      if (url.includes("/analyst_ratings")) return new Response("{}", { status: 200 });
      return new Response("404 page not found", { status: 404 });
    };
    const p = await getGrowwProfile("RELIANCE", "Reliance Industries Limited");
    expect(p.degraded).toBeNull();

    const pageCalls = fetchCalls.filter((c) => c.url.includes("/stocks/"));
    expect(pageCalls.map((c) => c.url)).toEqual(["https://groww.in/stocks/reliance-industries-ltd"]);
  });

  test("BSE-only page still validates when the bseScriptCode equals the ticker", async () => {
    const state = relianceState();
    (state.header as Record<string, unknown>).nseScriptCode = null;
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("{}", { status: 200 });
      if (url.endsWith("/stocks/reliance-industries-ltd")) return okHtml(state);
      return new Response("{}", { status: 200 });
    };
    const p = await getGrowwProfile("500325", "Reliance Industries");
    expect(p.degraded).toBeNull();
    expect(p.ticker).toBe("500325");
  });
});

describe("getGrowwProfile — search API resolves (residential network)", () => {
  test("search hit (nseScriptCode match) → page fetched by the returned slug", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) {
        expect(url).toContain("q=RELIANCE");
        return new Response(JSON.stringify([{ id: "GSTK500325", nseScriptCode: "RELIANCE", name: "Reliance Industries", searchId: "reliance-industries-ltd" }]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (url.endsWith("/stocks/reliance-industries-ltd")) return okHtml(relianceState());
      if (url.includes("/analyst_ratings")) return new Response("{}", { status: 200 });
      return new Response("404 page not found", { status: 404 });
    };
    const p = await getGrowwProfile("RELIANCE");
    expect(p.degraded).toBeNull();
    expect(p.growwId).toBe("GSTK500325");

    expect(fetchCalls).toHaveLength(3);
  });

  test("search returns OTHER companies only (no ticker match) → slug fallback takes over", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) {
        return new Response(JSON.stringify([{ id: "GSTK500547", nseScriptCode: "BPCL", name: "Bharat Petroleum" }]), { status: 200 });
      }
      if (url.endsWith("/stocks/reliance-industries-ltd")) return okHtml(relianceState());
      if (url.includes("/analyst_ratings")) return new Response("{}", { status: 200 });
      return new Response("404 page not found", { status: 404 });
    };
    const p = await getGrowwProfile("RELIANCE", "Reliance Industries");
    expect(p.degraded).toBeNull();
    expect(p.ticker).toBe("RELIANCE");
  });

  test("a search-resolved slug whose page does NOT match the ticker is rejected", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) {
        return new Response(JSON.stringify([{ id: "GSTK295560", nseScriptCode: "RELIANCE", searchId: "reliance-industries-ltd" }]), { status: 200 });
      }
      if (url.endsWith("/stocks/reliance-industries-ltd")) {
        const wrong = relianceState();
        (wrong.header as Record<string, unknown>).nseScriptCode = "TCS";
        return okHtml(wrong);
      }
      return new Response("404 page not found", { status: 404 });
    };
    const p = await getGrowwProfile("RELIANCE");
    expect(p.degraded).toBeTruthy();
    expect(p.about).toBeNull();
  });
});

describe("getGrowwProfile — validation and honest degradation", () => {
  test("all slug candidates mismatch → degraded profile, never a throw, slug list named", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("error code: 502", { status: 502 });
      if (url.endsWith("/stocks/tcs-ltd")) return okHtml(relianceState());
      return new Response("404 page not found", { status: 404 });
    };
    const p = await getGrowwProfile("TCS", "Tata Consultancy Services");
    expect(p.ticker).toBe("TCS");
    expect(p.degraded).toContain("no matching page for TCS");
    expect(p.degraded).toContain("tried:");
    expect(p.about).toBeNull();
    expect(p.analystRatings).toEqual({ buy: null, hold: null, sell: null, targetPrice: null });
    expect(p.peers).toEqual([]);
  });

  test("slug attempts are bounded (≤6 pages) even when everything 404s", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("error code: 502", { status: 502 });
      return new Response("404 page not found", { status: 404 });
    };
    await getGrowwProfile("XYZLTD", "Xyz Limited");
    const pageCalls = fetchCalls.filter((c) => c.url.includes("/stocks/"));

    expect(pageCalls).toHaveLength(5);
    expect(pageCalls.length).toBeLessThanOrEqual(6);
  });

  test("network error (fetch throws) → degraded, no throw", async () => {
    fetchImpl = async () => {
      throw new Error("fetch failed: connection refused");
    };
    const p = await getGrowwProfile("RELIANCE", "Reliance Industries");
    expect(p.degraded).toBeTruthy();
    expect(p.ticker).toBe("RELIANCE");
  });

  test("the degraded shell is NOT cached — a retry refetches", async () => {
    fetchImpl = async () => new Response("404 page not found", { status: 404 });
    await getGrowwProfile("RELIANCE", "Reliance Industries");
    const callsAfterFirst = fetchCalls.length;
    await getGrowwProfile("RELIANCE", "Reliance Industries");
    expect(fetchCalls.length).toBeGreaterThan(callsAfterFirst);
  });

  test("missing fundamentals → honest nulls (never zeros)", async () => {
    const state = relianceState();
    state.fundamentals = [];
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("{}", { status: 200 });
      if (url.endsWith("/stocks/reliance-industries-ltd")) return okHtml(state);
      if (url.includes("/analyst_ratings")) return new Response("{}", { status: 200 });
      return new Response("404 page not found", { status: 404 });
    };
    const p = await getGrowwProfile("RELIANCE", "Reliance Industries");
    expect(p.marketCapCr).toBeNull();
    expect(p.pe).toBeNull();
    expect(p.degraded).toBeNull();
  });
});

describe("getGrowwProfile — analyst ratings and the 6h cache", () => {
  test("analyst_ratings payload is tolerantly mapped when Groww serves one", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("{}", { status: 200 });
      if (url.endsWith("/stocks/reliance-industries-ltd")) return okHtml(relianceState());
      if (url.includes("/analyst_ratings")) {
        return new Response(JSON.stringify({ buy: 12, hold: 3, sell: 1, targetPrice: 1600 }), { status: 200 });
      }
      return new Response("404 page not found", { status: 404 });
    };
    const p = await getGrowwProfile("RELIANCE", "Reliance Industries");
    expect(p.analystRatings).toEqual({ buy: 12, hold: 3, sell: 1, targetPrice: 1600 });
  });

  test("analyst_ratings unreachable (403) → nulls, profile still fine", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("{}", { status: 200 });
      if (url.endsWith("/stocks/reliance-industries-ltd")) return okHtml(relianceState());
      if (url.includes("/analyst_ratings")) return new Response("Access Denied", { status: 403 });
      return new Response("404 page not found", { status: 404 });
    };
    const p = await getGrowwProfile("RELIANCE", "Reliance Industries");
    expect(p.degraded).toBeNull();
    expect(p.analystRatings).toEqual({ buy: null, hold: null, sell: null, targetPrice: null });
  });

  test("successful profile is cached 6h — a second call does not refetch", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("{}", { status: 200 });
      if (url.endsWith("/stocks/reliance-industries-ltd")) return okHtml(relianceState());
      if (url.includes("/analyst_ratings")) return new Response("{}", { status: 200 });
      return new Response("404 page not found", { status: 404 });
    };
    const first = await getGrowwProfile("RELIANCE", "Reliance Industries");
    const callsAfterFirst = fetchCalls.length;
    const second = await getGrowwProfile("RELIANCE", "Reliance Industries");
    expect(fetchCalls.length).toBe(callsAfterFirst);
    expect(second.about).toBe(first.about);
    expect(second.marketCapCr).toBe(1_760_650);
  });

  test("no company name → slug candidates still built from the ticker", async () => {
    fetchImpl = async (url) => {
      if (url.includes("/v1/api/stocks_data/v1/search")) return new Response("error code: 502", { status: 502 });
      if (url.endsWith("/stocks/reliance")) return okHtml(relianceState());
      return new Response("404 page not found", { status: 404 });
    };
    const p = await getGrowwProfile("RELIANCE");

    expect(p.degraded).toBeNull();
  });
});

void mock;
