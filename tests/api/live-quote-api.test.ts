import { afterAll, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const liveStocks: Row[] = [
  { ticker: "RELIANCE", name: "Reliance Industries", price: 1290.5, marketCapCr: 1750000, week52High: 1600, week52Low: 1100, updatedAt: new Date("2026-12-03T10:00:00Z"), lastYahooAt: new Date("2026-12-04T09:30:00Z") },
  { ticker: "INFY", name: "Infosys", price: 1850, marketCapCr: 770000, week52High: 2000, week52Low: 1400, updatedAt: new Date("2026-12-04T09:00:00Z"), lastYahooAt: null },
];

const db = {
  liveStock: fakeTable(liveStocks),
};

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

const { GET } = await import("../../src/app/api/live/quote/route");
afterAll(() => {
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

describe("GET /api/live/quote", () => {
  test("missing tickers → honest 400 naming the limit", async () => {
    const res = await GET(req("http://localhost/api/live/quote"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("tickers is required (comma-separated, max 20)");
  });

  test("mixed known/unknown tickers → live-stock rows + honest no-row holes", async () => {
    const res = await GET(req("http://localhost/api/live/quote?tickers=reliance,INFY,UNKNOWNCO"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; quotes: Array<Record<string, unknown>> };
    expect(body.ok).toBe(true);
    expect(body.quotes).toHaveLength(3);
    expect(body.quotes[0]).toMatchObject({ ticker: "RELIANCE", name: "Reliance Industries", price: 1290.5, source: "live-stock", updatedAt: "2026-12-04T09:30:00.000Z" });
    expect(body.quotes[1]).toMatchObject({ ticker: "INFY", source: "live-stock", updatedAt: "2026-12-04T09:00:00.000Z" });
    expect(body.quotes[2]).toMatchObject({ ticker: "UNKNOWNCO", name: null, price: null, source: "no-row" });
  });

  test("comma + whitespace separated, duplicates collapsed, capped at 20", async () => {
    const many = Array.from({ length: 25 }, (_, i) => `T${i}`).join(", ");
    const res = await GET(req(`http://localhost/api/live/quote?tickers=${encodeURIComponent(many)}`));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { quotes: Array<Record<string, unknown>> };
    expect(body.quotes).toHaveLength(20);
    expect(body.quotes[0].ticker).toBe("T0");
    expect(body.quotes[19].ticker).toBe("T19");
  });

  test("duplicate tickers answer once each", async () => {
    const res = await GET(req("http://localhost/api/live/quote?ticker=RELIANCE,reliance"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { quotes: Array<Record<string, unknown>> };
    expect(body.quotes).toHaveLength(1);
    expect(body.quotes[0].ticker).toBe("RELIANCE");
  });
});

