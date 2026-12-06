import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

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

const EF_PATH = require.resolve("../../src/lib/market-data/exchange-feeds");
const EF_FRESH = EF_PATH + "?iso=exchange-feeds-self-test";
if (require.cache[EF_PATH]) delete require.cache[EF_PATH];
const {
  tryBseAnnouncements,
  tryExchangeAnnouncements,
  BSE_ANNOUNCEMENTS_URL,
  parseFeedDateMs,
} = (await import(EF_FRESH)) as typeof import("../../src/lib/market-data/exchange-feeds");

const istKeyOf = (ms: number): string => new Date(ms + 5.5 * 3_600_000).toISOString().slice(0, 10);

const okJson = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

describe("tryBseAnnouncements — direct feed attempt", () => {
  test("HTTP 200 with a table payload → parsed rows (title/date/url/scrip)", async () => {
    fetchImpl = async () =>
      okJson({
        table: [
          {
            NEWSSUB: "Board Meeting Intimation",
            SCRIP_CD: "500325",
            news_submission_dt: "2026-09-04 11:20:00",
            sb: "",
            ATTACHMENTNAME: "BM_Intimation.pdf",
            URL: "https://www.bseindia.com/xml-file/corpfiling/AttachLive/x.pdf",
          },
          { NEWSSUB: "", SCRIP_CD: "1" },
          { NEWSSUB: "Outcome of Board Meeting", SCRIP_CD: "532540", sb: "2026-09-03 18:00:00", Url: "https://www.bseindia.com/x2.pdf" },
        ],
      });
    const rows = await tryBseAnnouncements();
    expect(rows).not.toBeNull();
    expect(rows).toHaveLength(2);
    expect(rows![0]).toMatchObject({
      title: "Board Meeting Intimation",
      date: "2026-09-04 11:20:00",
      url: "https://www.bseindia.com/xml-file/corpfiling/AttachLive/x.pdf",
      scripCode: "500325",
      category: "BM_Intimation.pdf",
      source: "bse-announcements",
    });

    expect(rows![1].date).toBe("2026-09-03 18:00:00");
    expect(rows![1].scripCode).toBe("532540");
  });

  test("HTTP 403 (Akamai) → honest null, never a throw", async () => {
    fetchImpl = async () => new Response("Access Denied", { status: 403 });
    const rows = await tryBseAnnouncements();
    expect(rows).toBeNull();
  });

  test("network error → null (graceful degradation)", async () => {
    fetchImpl = async () => {
      throw new Error("fetch failed: connection refused");
    };
    const rows = await tryBseAnnouncements();
    expect(rows).toBeNull();
  });

  test("malformed JSON body → null", async () => {
    fetchImpl = async () => new Response("<html>not json</html>", { status: 200 });
    const rows = await tryBseAnnouncements();
    expect(rows).toBeNull();
  });

  test("empty table → null (reachable but nothing to parse)", async () => {
    fetchImpl = async () => okJson({ table: [] });
    const rows = await tryBseAnnouncements();
    expect(rows).toBeNull();
  });

  test("sends a desktop User-Agent with a Referer to the documented URL", async () => {
    fetchImpl = async () => new Response("denied", { status: 403 });
    await tryBseAnnouncements();
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe(BSE_ANNOUNCEMENTS_URL);
    const headers = new Headers(fetchCalls[0].init?.headers);
    expect(headers.get("User-Agent")).toContain("Mozilla/5.0");
    expect(headers.get("Referer")).toContain("bseindia.com");
  });

  test("custom timeout is honoured via AbortController (no hang)", async () => {
    fetchImpl = (_u, init) =>
      new Promise((_resolve, reject) => {

        const signal = init?.signal;
        signal?.addEventListener("abort", () => reject(new Error("The operation was aborted")));
      });
    const rows = await tryBseAnnouncements(30);
    expect(rows).toBeNull();
  });
});

describe("tryExchangeAnnouncements — one best-effort pass", () => {
  test("blocked BSE → null feed + the honest note string", async () => {
    fetchImpl = async () => new Response("Access Denied", { status: 403 });
    const res = await tryExchangeAnnouncements();
    expect(res.bse).toBeNull();
    expect(res.note).toContain("BSE direct feed unreachable");
    expect(res.note).toContain("NSE direct feed: not attempted");
  });

  test("reachable BSE → rows counted in the note", async () => {
    fetchImpl = async () =>
      okJson({ table: [{ NEWSSUB: "Disclosure", SCRIP_CD: "500325", news_submission_dt: "2026-09-04 10:00:00" }] });
    const res = await tryExchangeAnnouncements();
    expect(res.bse).toHaveLength(1);
    expect(res.note).toContain("BSE direct feed: 1 rows");
  });
});

void mock;

describe("parseFeedDateMs — IST-explicit feed dates (v4.16.5)", () => {
  test("naive 'YYYY-MM-DD HH:mm:ss' reads as IST (19:30 IST stays the SAME day)", () => {
    const ms = parseFeedDateMs("2026-09-12 19:30:00");
    expect(ms).not.toBeNull();
    expect(istKeyOf(ms as number)).toBe("2026-09-12");

    expect(new Date((ms as number) + 5.5 * 3_600_000).toISOString().slice(11, 16)).toBe("19:30");
  });
  test("naive morning time stays the same day too", () => {
    const ms = parseFeedDateMs("2026-09-12 09:15:00");
    expect(istKeyOf(ms as number)).toBe("2026-09-12");
  });
  test("date-only 'YYYY-MM-DD' keeps the UTC-midnight convention", () => {
    const ms = parseFeedDateMs("2026-09-12");
    expect(ms).toBe(Date.UTC(2026, 8, 12));
  });
  test("timezone-marked strings parse as-is (Z suffix honoured)", () => {
    const ms = parseFeedDateMs("2026-09-12T14:00:00Z");
    expect(ms).toBe(Date.UTC(2026, 8, 12, 14, 0, 0));
  });
  test("offset-marked strings parse as-is (+05:30 honoured)", () => {
    const ms = parseFeedDateMs("2026-09-12T19:30:00+05:30");
    expect(ms).toBe(Date.UTC(2026, 8, 12, 14, 0, 0));
  });
  test("unparseable junk → null (callers fall back to their own resolution)", () => {
    expect(parseFeedDateMs("not a date")).toBeNull();
    expect(parseFeedDateMs("")).toBeNull();
  });
});
