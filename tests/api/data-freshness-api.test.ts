import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

interface MainGroup {
  sourceId: string;
  entityKind: string;
  _count: { _all: number };
  _sum: { evictions: number | null };
  _max: { lastServedAt: Date | null; lastFailedAt: Date | null };
}

interface CompleteGroup {
  sourceId: string;
  entityKind: string;
  _count: { complete: number };
}

interface FailingGroup {
  sourceId: string;
  entityKind: string;
  _count: { _all: number };
}

interface GroupByArgs {
  by: string[];
  _count?: Record<string, boolean>;
  _sum?: Record<string, boolean>;
  _max?: Record<string, boolean>;
  where?: Record<string, unknown>;
}

let mainGroups: MainGroup[] = [];
let completeGroups: CompleteGroup[] = [];
let failingGroups: FailingGroup[] = [];
let groupByThrows = false;

const db = {
  dataSourceFlag: {
    groupBy: async (args: GroupByArgs): Promise<Array<Record<string, unknown>>> => {
      if (groupByThrows) throw new Error("flag ledger locked");
      if (args.where != null && "complete" in args.where) return completeGroups.map((g) => ({ ...g }));
      if (args.where != null && "failCount" in args.where) return failingGroups.map((g) => ({ ...g }));
      return mainGroups.map((g) => ({ ...g }));
    },
  },
};

mock.module("@/lib/db", () => ({ db }));
mock.module(require.resolve("@/lib/db"), () => ({ db }));

await import("next/server");

const { GET } = (await import(
  require.resolve("../../src/app/api/data-freshness/route") + "?iso=data-freshness-api-test"
)) as typeof import("../../src/app/api/data-freshness/route");

afterAll(() => {
  mock.restore();
});

beforeEach(() => {
  mainGroups = [];
  completeGroups = [];
  failingGroups = [];
  groupByThrows = false;
});

describe("GET /api/data-freshness — last good fetch per source", () => {
  test("mixed fixtures → ok:true, ordered lastServedAt desc, zero-entity source omitted, label + site resolved, ISO timestamps", async () => {
    mainGroups = [
      { sourceId: "yahoo", entityKind: "stock", _count: { _all: 42 }, _sum: { evictions: 0 }, _max: { lastServedAt: new Date("2026-02-14T12:00:00Z"), lastFailedAt: null } },
      { sourceId: "amfi", entityKind: "mf", _count: { _all: 120 }, _sum: { evictions: 3 }, _max: { lastServedAt: new Date("2026-02-11T06:30:00Z"), lastFailedAt: new Date("2026-02-12T08:00:00Z") } },
      { sourceId: "mystery", entityKind: "stock", _count: { _all: 0 }, _sum: { evictions: 0 }, _max: { lastServedAt: new Date("2026-02-13T00:00:00Z"), lastFailedAt: null } },
      { sourceId: "groww", entityKind: "mf", _count: { _all: 7 }, _sum: { evictions: 1 }, _max: { lastServedAt: new Date("2026-02-14T18:00:00Z"), lastFailedAt: null } },
    ];
    completeGroups = [
      { sourceId: "amfi", entityKind: "mf", _count: { complete: 90 } },
      { sourceId: "groww", entityKind: "mf", _count: { complete: 4 } },
      { sourceId: "yahoo", entityKind: "stock", _count: { complete: 10 } },
    ];
    failingGroups = [{ sourceId: "amfi", entityKind: "mf", _count: { _all: 2 } }];

    const r = await GET();
    expect(r.status).toBe(200);
    const d = (await r.json()) as {
      ok: boolean;
      generatedAt: string;
      sources: Array<{
        sourceId: string;
        entityKind: string;
        label: string;
        site: string;
        entities: number;
        completeEntities: number;
        failingFlags: number;
        evictions: number;
        lastServedAt: string | null;
        lastFailedAt: string | null;
      }>;
    };
    expect(d.ok).toBe(true);
    expect(Number.isFinite(Date.parse(d.generatedAt))).toBe(true);
    expect(d.sources).toEqual([
      {
        sourceId: "groww",
        entityKind: "mf",
        label: "Groww",
        site: "groww.in",
        entities: 7,
        completeEntities: 4,
        failingFlags: 0,
        evictions: 1,
        lastServedAt: "2026-02-14T18:00:00.000Z",
        lastFailedAt: null,
      },
      {
        sourceId: "yahoo",
        entityKind: "stock",
        label: "Yahoo Finance",
        site: "finance.yahoo.com",
        entities: 42,
        completeEntities: 10,
        failingFlags: 0,
        evictions: 0,
        lastServedAt: "2026-02-14T12:00:00.000Z",
        lastFailedAt: null,
      },
      {
        sourceId: "amfi",
        entityKind: "mf",
        label: "AMFI India",
        site: "amfiindia.com",
        entities: 120,
        completeEntities: 90,
        failingFlags: 2,
        evictions: 3,
        lastServedAt: "2026-02-11T06:30:00.000Z",
        lastFailedAt: "2026-02-12T08:00:00.000Z",
      },
    ]);
    expect(d.sources.some((s) => s.sourceId === "mystery")).toBe(false);
  });

  test("null lastServedAt sorts last; unknown sourceId and unknown entityKind fall back to the raw id and '—' site", async () => {
    mainGroups = [
      { sourceId: "screener-in", entityKind: "stock", _count: { _all: 5 }, _sum: { evictions: 0 }, _max: { lastServedAt: new Date("2026-02-10T09:00:00Z"), lastFailedAt: null } },
      { sourceId: "orphan-src", entityKind: "stock", _count: { _all: 2 }, _sum: { evictions: null }, _max: { lastServedAt: null, lastFailedAt: new Date("2026-02-09T09:00:00Z") } },
      { sourceId: "odd-engine", entityKind: "bond", _count: { _all: 3 }, _sum: { evictions: 0 }, _max: { lastServedAt: new Date("2026-02-12T09:00:00Z"), lastFailedAt: null } },
    ];

    const r = await GET();
    expect(r.status).toBe(200);
    const d = (await r.json()) as {
      ok: boolean;
      sources: Array<{ sourceId: string; label: string; site: string; entities: number; evictions: number; lastServedAt: string | null; lastFailedAt: string | null }>;
    };
    expect(d.ok).toBe(true);
    expect(d.sources.map((s) => s.sourceId)).toEqual(["odd-engine", "screener-in", "orphan-src"]);
    expect(d.sources[0]).toMatchObject({ sourceId: "odd-engine", entityKind: "bond", label: "odd-engine", site: "—" });
    expect(d.sources[1]).toMatchObject({ sourceId: "screener-in", label: "Screener.in", site: "screener.in", entities: 5 });
    expect(d.sources[2]).toMatchObject({ sourceId: "orphan-src", label: "orphan-src", site: "—", evictions: 0, lastServedAt: null, lastFailedAt: "2026-02-09T09:00:00.000Z" });
  });

  test("an EMPTY flag ledger → 200 {ok:true, sources: [], generatedAt} — never an error (honest pre-fetch state)", async () => {
    const r = await GET();
    expect(r.status).toBe(200);
    const d = (await r.json()) as { ok: boolean; generatedAt: string; sources: unknown[] };
    expect(d.ok).toBe(true);
    expect(d.sources).toEqual([]);
    expect(typeof d.generatedAt).toBe("string");
  });

  test("a thrown groupBy → 500 {ok:false, error} (J176: a failed read is a 5xx, never a 200)", async () => {
    groupByThrows = true;
    const r = await GET();
    expect(r.status).toBe(500);
    const d = (await r.json()) as { ok: boolean; error: string };
    expect(d.ok).toBe(false);
    expect(d.error).toContain("Failed to build the data freshness read");
  });
});
