import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { fakeTable, type Row } from "../helpers/fake-prisma-table";

const REPO_RATE_OFFICIAL_NAME = "REPO_RATE_OFFICIAL";
const GSEC_10Y_CCIL_NAME = "GSEC_10Y_CCIL";

const points: Row[] = [
  { name: "REPO_RATE_OFFICIAL", dateKey: "2026-12-03", value: 6.5 },
  { name: "REPO_RATE", dateKey: "2026-12-03", value: 6.4 },
  { name: "GSEC_10Y_CCIL", dateKey: "2026-12-03", value: 6.85 },
  { name: "GSEC_10Y", dateKey: "2026-12-03", value: 6.95 },
];

let sweepFixture: Record<string, unknown> = {};
let readThrows = false;
let sweepThrows = false;

const db = {
  marketIndicatorPoint: fakeTable(points),
};

const realRbiModule = await import("../../src/lib/market-data/rbi-official");
const realRbiModuleSnapshot = { ...realRbiModule };
const rbiModule = () => ({
  ...realRbiModule,
  REPO_RATE_OFFICIAL_NAME,
  GSEC_10Y_CCIL_NAME,
  sweepRbiOfficialRates: async () => {
    if (sweepThrows) throw new Error("rbi site down");
    return { ...sweepFixture };
  },
});

const realDbModule = await import("../../src/lib/db");
const realDbModuleSnapshot = { ...realDbModule };
mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));
mock.module("@/lib/market-data/rbi-official", rbiModule);
mock.module(require.resolve("@/lib/market-data/rbi-official"), rbiModule);

const { GET, POST } = await import("../../src/app/api/rbi-official/route");
afterAll(() => {
  mock.module("@/lib/market-data/rbi-official", () => ({ ...realRbiModuleSnapshot }));
  mock.module(require.resolve("@/lib/market-data/rbi-official"), () => ({ ...realRbiModuleSnapshot }));
  mock.module("@/lib/db", () => ({ ...realDbModuleSnapshot }));
  mock.module(require.resolve("@/lib/db"), () => ({ ...realDbModuleSnapshot }));
});


beforeEach(() => {
  sweepFixture = { ok: true, pointsWritten: 2 };
  readThrows = false;
  sweepThrows = false;
});

describe("GET /api/rbi-official — the official-vs-sourced crosscheck", () => {
  test("both legs with gap + verdict under the 0.4pp tolerance", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ok: boolean;
      legs: {
        repo: { official: { value: number; asOfKey: string } | null; sourced: { value: number } | null; gapPp: number | null; verdict: string };
        gsec10y: { gapPp: number | null; verdict: string };
      };
      tolerancePp: number;
    };
    expect(body.ok).toBe(true);
    expect(body.tolerancePp).toBe(0.4);
    expect(body.legs.repo.official as Record<string, unknown> | null).toEqual({ value: 6.5, asOfKey: "2026-12-03" });
    expect(body.legs.repo.sourced as Record<string, unknown> | null).toEqual({ value: 6.4, asOfKey: "2026-12-03" });
    expect(body.legs.repo.gapPp).toBe(0.1);
    expect(body.legs.repo.verdict).toBe("agree");
    expect(body.legs.gsec10y.gapPp).toBe(0.1);
    expect(body.legs.gsec10y.verdict).toBe("agree");
  });

  test("wide gap → the differ verdict", async () => {
    const drifted: Row[] = [
      { name: "REPO_RATE_OFFICIAL", dateKey: "2026-12-03", value: 6.5 },
      { name: "REPO_RATE", dateKey: "2026-12-03", value: 5.0 },
    ];
    const driftedDb = { marketIndicatorPoint: fakeTable(drifted) };
    mock.module("@/lib/db", () => ({ db: driftedDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: driftedDb }));
    const fresh = await import(`../../src/app/api/rbi-official/route?iso=${("drift" as string)}`);
    const res = await fresh.GET();
    const body = (await res.json()) as { legs: { repo: { gapPp: number | null; verdict: string } } };
    expect(body.legs.repo.gapPp).toBe(1.5);
    expect(body.legs.repo.verdict).toBe("differ");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("missing official row → unavailable verdict, nulls never guessed", async () => {
    const sparse: Row[] = [{ name: "REPO_RATE", dateKey: "2026-12-03", value: 6.4 }];
    const sparseDb = { marketIndicatorPoint: fakeTable(sparse) };
    mock.module("@/lib/db", () => ({ db: sparseDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: sparseDb }));
    const fresh = await import(`../../src/app/api/rbi-official/route?iso=${("sparse" as string)}`);
    const res = await fresh.GET();
    const body = (await res.json()) as { legs: { repo: { official: null; gapPp: null; verdict: string } } };
    expect(body.legs.repo.official).toBeNull();
    expect(body.legs.repo.gapPp).toBeNull();
    expect(body.legs.repo.verdict).toBe("unavailable");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });

  test("read failure → ok:false 500 with the note", async () => {
    readThrows = true;
    const throwingDb = {
      marketIndicatorPoint: {
        findFirst: async () => {
          if (readThrows) throw new Error("indicator table busy");
          return null;
        },
      },
    };
    mock.module("@/lib/db", () => ({ db: throwingDb }));
    mock.module(require.resolve("@/lib/db"), () => ({ db: throwingDb }));
    const fresh = await import(`../../src/app/api/rbi-official/route?iso=${("throw" as string)}`);
    const res = await fresh.GET();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; legs: null; note: string };
    expect(body.ok).toBe(false);
    expect(body.legs).toBeNull();
    expect(body.note).toBe("indicator table busy");
    mock.module("@/lib/db", () => ({ db }));
    mock.module(require.resolve("@/lib/db"), () => ({ db }));
  });
});

describe("POST /api/rbi-official", () => {
  test("sweep result relayed under { ok, result }", async () => {
    const res = await POST();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; result: Record<string, unknown> };
    expect(body.ok).toBe(true);
    expect(body.result).toEqual(sweepFixture);
  });

  test("sweep failure → ok:false 500", async () => {
    sweepThrows = true;
    const res = await POST();
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; note: string };
    expect(body.ok).toBe(false);
    expect(body.note).toBe("rbi site down");
  });
});

