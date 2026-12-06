import { beforeEach, describe, expect, mock, test } from "bun:test";

await import("../../src/lib/db");

interface PointRow {
  id: string;
  name: string;
  dateKey: string;
  value: number;
  source: string;
  createdAt: Date;
}

const rows: PointRow[] = [];
let nextRowId = 1;

let modelThrows = false;

const fakeDb = {
  marketIndicatorPoint: {
    findUnique: async (args: { where: { name_dateKey: { name: string; dateKey: string } } }) => {
      if (modelThrows) throw new Error("simulated db failure");
      const k = args?.where?.name_dateKey;
      const row = rows.find((r) => r.name === k?.name && r.dateKey === k?.dateKey);
      return row ? { ...row } : null;
    },
    findMany: async (args?: {
      where?: { name?: string };
      orderBy?: { dateKey?: "asc" | "desc" };
      take?: number;
      select?: unknown;
    }) => {
      if (modelThrows) throw new Error("simulated db failure");
      let out = rows.filter((r) => !args?.where?.name || r.name === args.where.name);
      out = out
        .slice()
        .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : 0));
      if (args?.orderBy?.dateKey === "desc") out.reverse();
      if (typeof args?.take === "number") out = out.slice(0, args.take);
      return out.map((r) => ({ ...r }));
    },
    upsert: async (args: {
      where: { name_dateKey: { name: string; dateKey: string } };
      create: { name: string; dateKey: string; value: number; source: string };
      update: { value: number; source: string };
    }) => {
      if (modelThrows) throw new Error("simulated db failure");
      const k = args.where.name_dateKey;
      const existing = rows.find((r) => r.name === k.name && r.dateKey === k.dateKey);
      if (existing) {
        existing.value = args.update.value;
        existing.source = args.update.source;
        return { ...existing };
      }
      const row: PointRow = {
        id: `row-${nextRowId++}`,
        name: args.create.name,
        dateKey: args.create.dateKey,
        value: args.create.value,
        source: args.create.source,
        createdAt: new Date(0),
      };
      rows.push(row);
      return { ...row };
    },
    count: async () => rows.length,
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const MI_PATH = require.resolve("../../src/lib/market-data/market-indicators");
if (require.cache[MI_PATH]) delete require.cache[MI_PATH];
const { persistIndicatorPoints, istDateKey } = (await import(
  MI_PATH + "?iso=t12-macro-accumulator"
)) as typeof import("../../src/lib/market-data/market-indicators");

function seedRow(name: string, dateKey: string, value: number): void {
  rows.push({ id: `seed-${nextRowId++}`, name, dateKey, value, source: "fixture", createdAt: new Date(0) });
}

const rowsFor = (name: string): PointRow[] => rows.filter((r) => r.name === name);

function prevDay(dateKey: string): string {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

beforeEach(() => {
  rows.length = 0;
  nextRowId = 1;
  modelThrows = false;
});

describe("persistIndicatorPoints — the T1.2 persistence layer", () => {
  test("creates exactly ONE row per series for TODAY's IST dateKey", async () => {
    const res = await persistIndicatorPoints([
      { name: "GSEC_10Y", value: 7.06 },
      { name: "REPO_RATE", value: 5.25 },
    ]);
    expect(res).toHaveLength(2);
    for (const r of res) {
      expect(r.ok).toBe(true);
      expect(r.action).toBe("created");
      expect(r.written).toBe(1);
      expect(r.value).not.toBeNull();
      expect(r.dateKey).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
    const g = rowsFor("GSEC_10Y");
    expect(g).toHaveLength(1);
    expect(g[0]!.value).toBe(7.06);
    expect(g[0]!.dateKey).toBe(res[0]!.dateKey);
    expect(g[0]!.source).toBe("tradingeconomics");
    expect(rowsFor("REPO_RATE")).toHaveLength(1);
    expect(rowsFor("REPO_RATE")[0]!.value).toBe(5.25);
  });

  test("IDEMPOTENT for the same dateKey: a re-run with the same value writes 0, keeps ONE row", async () => {
    const first = await persistIndicatorPoints([{ name: "CPI_YOY", value: 4.82 }]);
    expect(first[0]!.action).toBe("created");
    const second = await persistIndicatorPoints([{ name: "CPI_YOY", value: 4.82 }]);
    expect(second[0]!.ok).toBe(true);
    expect(second[0]!.action).toBe("unchanged");
    expect(second[0]!.written).toBe(0);
    expect(second[0]!.dateKey).toBe(first[0]!.dateKey);
    const stored = rowsFor("CPI_YOY");
    expect(stored).toHaveLength(1);
    expect(stored[0]!.value).toBe(4.82);
  });

  test("a re-run with a DIFFERENT value refreshes TODAY's row only — no duplicate", async () => {
    const first = await persistIndicatorPoints([{ name: "USDINR", value: 96.13 }]);
    const second = await persistIndicatorPoints([{ name: "USDINR", value: 96.4 }]);
    expect(second[0]!.ok).toBe(true);
    expect(second[0]!.action).toBe("refreshed");
    expect(second[0]!.written).toBe(1);
    expect(second[0]!.dateKey).toBe(first[0]!.dateKey);
    const stored = rowsFor("USDINR");
    expect(stored).toHaveLength(1);
    expect(stored[0]!.value).toBe(96.4);
  });

  test("a PAST dateKey is never overwritten — a seeded past observation survives untouched", async () => {

    const first = await persistIndicatorPoints([{ name: "GSEC_10Y", value: 7.5 }]);
    const todayKey = first[0]!.dateKey;
    const pastKey = prevDay(todayKey);
    seedRow("GSEC_10Y", pastKey, 7.2);
    const second = await persistIndicatorPoints([{ name: "GSEC_10Y", value: 6.9 }]);
    expect(second[0]!.action).toBe("refreshed");
    const g = rowsFor("GSEC_10Y");
    expect(g).toHaveLength(2);
    const past = g.find((r) => r.dateKey === pastKey);
    expect(past?.value).toBe(7.2);
    const today = g.find((r) => r.dateKey === todayKey);
    expect(today?.value).toBe(6.9);
  });

  test("null / NaN / ±Infinity values are skipped honestly — nothing stored, never a guess", async () => {
    const res = await persistIndicatorPoints([
      { name: "BRENT_CRUDE", value: null },
      { name: "BRENT_CRUDE", value: NaN },
      { name: "BRENT_CRUDE", value: Infinity },
      { name: "BRENT_CRUDE", value: -Infinity },
    ]);
    expect(res).toHaveLength(4);
    for (const r of res) {
      expect(r.ok).toBe(false);
      expect(r.action).toBe("skipped");
      expect(r.written).toBe(0);
      expect(r.value).toBeNull();
    }
    expect(rowsFor("BRENT_CRUDE")).toHaveLength(0);
  });

  test("a db failure → an honest per-series failure, NEVER a throw", async () => {
    modelThrows = true;
    const res = await persistIndicatorPoints([{ name: "GSEC_10Y", value: 7.0 }]);
    expect(res).toHaveLength(1);
    expect(res[0]!.ok).toBe(false);
    expect(res[0]!.action).toBe("failed");
    expect(res[0]!.note).toBeTruthy();
    modelThrows = false;
    expect(rowsFor("GSEC_10Y")).toHaveLength(0);
  });
});

describe("istDateKey — the layer's day key (imported sanity)", () => {
  test("today's key is a well-formed IST dateKey", () => {
    expect(istDateKey(new Date())).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
