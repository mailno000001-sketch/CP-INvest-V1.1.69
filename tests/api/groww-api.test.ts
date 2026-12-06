import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const companies: Row[] = [{ ticker: "RELIANCE", name: "Reliance Industries" }];

let profileFixture: Record<string, unknown> = {};
let profileCalls: Array<{ ticker: string; name: string | null }> = [];
let profileThrows = false;

const db = {
  company: fakeTable(companies),
};

const realGrowwModule = await import("../../src/lib/market-data/groww");
const realGrowwModuleSnapshot = { ...realGrowwModule };
const growwModule = () => ({
  ...realGrowwModule,
  getGrowwProfile: async (ticker: string, name: string | null) => {
    profileCalls.push({ ticker, name });
    if (profileThrows) throw new Error("groww unreachable");
    return { ...profileFixture, ticker };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/groww", growwModule);
mock.module(require.resolve("@/lib/market-data/groww"), growwModule);

const { GET } = await import("../../src/app/api/groww/route");
afterAll(() => {
  mock.module("@/lib/market-data/groww", () => ({ ...realGrowwModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/groww"), () => ({ ...realGrowwModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);

beforeEach(() => {
  profileFixture = { source: "groww", about: "Energy conglomerate" };
  profileCalls = [];
  profileThrows = false;
});

describe("GET /api/groww", () => {
  test("missing ?ticker → honest 400", async () => {
    const res = await GET(req("http://localhost/api/groww"));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Missing ?ticker");
  });

  test("ticker without ?name resolves the company name from the local db first", async () => {
    const res = await GET(req("http://localhost/api/groww?ticker=reliance"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({ ...profileFixture, ticker: "RELIANCE" });
    expect(profileCalls).toEqual([{ ticker: "RELIANCE", name: "Reliance Industries" }]);
  });

  test("explicit ?name wins and skips the db lookup", async () => {
    const res = await GET(req("http://localhost/api/groww?ticker=ZZZ&name=Named%20Co"));
    expect(res.status).toBe(200);
    expect(profileCalls).toEqual([{ ticker: "ZZZ", name: "Named Co" }]);
  });

  test("unknown ticker → name stays null, profile still requested", async () => {
    const res = await GET(req("http://localhost/api/groww?ticker=UNKNOWNCO"));
    expect(res.status).toBe(200);
    expect(profileCalls).toEqual([{ ticker: "UNKNOWNCO", name: null }]);
  });

  test("source failure → honest 500 with generic copy", async () => {
    profileThrows = true;
    const res = await GET(req("http://localhost/api/groww?ticker=RELIANCE"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("Groww source failed");
  });
});

