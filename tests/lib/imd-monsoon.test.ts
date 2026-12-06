import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ImdRainRow } from "@/lib/market-data/imd-monsoon";

mock.module("@/lib/db", () => ({ db: {} }));
mock.module(require.resolve("@/lib/db"), () => ({ db: {} }));

const SUT_PATH = require.resolve("../../src/lib/market-data/imd-monsoon");

beforeEach(() => {
  globalThis.fetch = (async () => {
    throw new Error("NETWORK POISONED — the leg must never reach the network unstubbed");
  }) as unknown as typeof fetch;
  if (require.cache[SUT_PATH]) delete require.cache[SUT_PATH];

  (globalThis as typeof globalThis & { __ccImdMonsoon?: unknown }).__ccImdMonsoon = undefined;
});

async function freshSut() {
  const suffix = `?t=${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return import(SUT_PATH + suffix);
}

const rowOf = (rows: ImdRainRow[], region: string): ImdRainRow => rows.find((r) => r.region === region)!;

describe("parseImdRainfallJson — shape (a): a bare array of district/state/region rows", () => {
  test('"All India" + a served ISO date → ALLINDIA, the figure, the date\'s ISO week — pinned "2026-W44"', async () => {
    const SUT = await freshSut();

    const rows = SUT.parseImdRainfallJson([
      { district: "All India", rainfall: 58.4, date: "2026-10-27" },

      { district: "Maharashtra", rainfall: 41.2, date: "2026-10-27" },

      { region: "Central", rainfall: 20.5, date: "2026-10-28" },

      { district: "East & Northeast", rain: 30.4, week: "2026-W44" },
    ]);
    expect(rows.length).toBe(3);
    const all = rowOf(rows, "ALLINDIA");
    expect(all.rainMm).toBe(58.4);
    expect(all.periodLabel).toBe("2026-W44");
    expect(rowOf(rows, "CENTRAL").rainMm).toBe(20.5);
    expect(rowOf(rows, "CENTRAL").periodLabel).toBe("2026-W44");
    expect(rowOf(rows, "EASTNORTHEAST").rainMm).toBe(30.4);
    expect(rowOf(rows, "EASTNORTHEAST").periodLabel).toBe("2026-W44");
  });
});

describe("parseImdRainfallJson — shape (b): {data:[…]} / {records:[…]} wrappers", () => {
  test('"South Peninsular" → SOUTHPENINSULA and "East and Northeast" → EASTNORTHEAST under the data wrapper', async () => {
    const SUT = await freshSut();
    const wrapped = SUT.parseImdRainfallJson({
      data: [
        { region: "South Peninsular", rainfall: 112.7, week: "2026-W44" },
        { region: "East and Northeast", rain: 30.4, week: "2026-W44" },
      ],
    });
    expect(wrapped.length).toBe(2);
    expect(rowOf(wrapped, "SOUTHPENINSULA").rainMm).toBe(112.7);
    expect(rowOf(wrapped, "SOUTHPENINSULA").periodLabel).toBe("2026-W44");
    expect(rowOf(wrapped, "EASTNORTHEAST").rainMm).toBe(30.4);
    expect(rowOf(wrapped, "EASTNORTHEAST").periodLabel).toBe("2026-W44");
  });

  test('the records wrapper too: the "NW" abbreviation and a served DD-MM-YYYY date (27-10-2026 → "2026-W44")', async () => {
    const SUT = await freshSut();
    const records = SUT.parseImdRainfallJson({
      records: [
        { subdivision: "NW", rf_mm: 9.8, date: "27-10-2026" },
        { subdivision: "Central", rainfall: 22.3, date: "27-10-2026" },
      ],
    });
    expect(records.length).toBe(2);
    expect(rowOf(records, "NORTHWEST").rainMm).toBe(9.8);
    expect(rowOf(records, "NORTHWEST").periodLabel).toBe("2026-W44");
    expect(rowOf(records, "CENTRAL").rainMm).toBe(22.3);
    expect(rowOf(records, "CENTRAL").periodLabel).toBe("2026-W44");
  });
});

describe("parseImdRainfallJson — shape (c): the nested {allIndia, regions} object", () => {
  test("the All-India figure + the four homogeneous regions; the envelope's own week is the fallback period", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseImdRainfallJson({
      week: "2026-10-27",
      allIndia: { rainfall: 61.2 },
      regions: {
        "North West": { rainfall: 12.9 },
        Central: { rain: 44.5 },
        "South Peninsular": { rf_mm: 88.3 },

        "East & Northeast": { rainfall: 35.6, date: "2026-10-28" },
      },
    });
    expect(rows.length).toBe(5);
    expect(rowOf(rows, "ALLINDIA").rainMm).toBe(61.2);
    expect(rowOf(rows, "NORTHWEST").rainMm).toBe(12.9);
    expect(rowOf(rows, "CENTRAL").rainMm).toBe(44.5);
    expect(rowOf(rows, "SOUTHPENINSULA").rainMm).toBe(88.3);
    expect(rowOf(rows, "EASTNORTHEAST").rainMm).toBe(35.6);
    expect(rows.every((r: ImdRainRow) => r.periodLabel === "2026-W44")).toBe(true);
  });

  test("the All-India value may be the bare figure and the regions container an array of named rows", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseImdRainfallJson({
      week: "2026-W44",
      allIndia: 61.2,
      regions: [
        { name: "Northwest", rainfall: 12.9 },
        { name: "NE", rf_mm: 35.6 },
      ],
    });
    expect(rows.length).toBe(3);
    expect(rowOf(rows, "ALLINDIA").rainMm).toBe(61.2);
    expect(rowOf(rows, "ALLINDIA").periodLabel).toBe("2026-W44");
    expect(rowOf(rows, "NORTHWEST").rainMm).toBe(12.9);
    expect(rowOf(rows, "EASTNORTHEAST").rainMm).toBe(35.6);
  });
});

describe("isoWeekLabel — the Thursday-based ISO 8601 week law (pure)", () => {
  test("the pinned edges, each derived honestly", async () => {
    const SUT = await freshSut();

    expect(SUT.isoWeekLabel(new Date("2026-01-01T00:00:00Z"))).toBe("2026-W01");

    expect(SUT.isoWeekLabel(new Date("2025-12-29T00:00:00Z"))).toBe("2026-W01");

    expect(SUT.isoWeekLabel(new Date("2026-12-28T00:00:00Z"))).toBe("2026-W53");

    expect(SUT.isoWeekLabel(new Date("2027-01-01T00:00:00Z"))).toBe("2026-W53");
    expect(SUT.isoWeekLabel(new Date("2027-01-04T00:00:00Z"))).toBe("2027-W01");

    expect(SUT.isoWeekLabel(new Date("not-a-date"))).toBe("");
  });
});

describe("honest degrade — the [0, 2000] weekly band pre-filter and garbage (pure)", () => {
  test("out-of-band rain (−5, 5000) and an unreadable period SKIP the row; 0 mm (a dry week) is a real figure", async () => {
    const SUT = await freshSut();
    const rows = SUT.parseImdRainfallJson([
      { region: "All India", rainfall: -5, week: "2026-W44" },
      { region: "All India", rain: 5000, week: "2026-W44" },
      { region: "North West", rainfall: 15.2 },
      { region: "Central", rainfall: 0, week: "2026-W44" },
      { region: "East & Northeast", rainfall: 42.1, week: "2026-W44" },
    ]);
    expect(rows.length).toBe(2);
    expect(rowOf(rows, "CENTRAL").rainMm).toBe(0);
    expect(rowOf(rows, "EASTNORTHEAST").rainMm).toBe(42.1);
    expect(rows.every((r: ImdRainRow) => r.rainMm >= 0 && r.rainMm <= 2000)).toBe(true);
  });

  test("garbage of every kind → [], never a throw (a cyclic structure terminates on the depth guard)", async () => {
    const SUT = await freshSut();
    const cyclic: { data: unknown } = { data: null };
    cyclic.data = cyclic;
    const garbages: unknown[] = [
      null,
      undefined,
      42,
      "garbage",
      [],
      {},
      { data: [] },
      { records: "nope" },
      { nonsense: true },
      cyclic,
    ];
    for (const garbage of garbages) {
      expect(() => SUT.parseImdRainfallJson(garbage)).not.toThrow();
      expect(SUT.parseImdRainfallJson(garbage)).toEqual([]);
    }

    expect(SUT.parseImdRainfallJson([{ rainfall: 58.4, date: "2026-10-27" }])).toEqual([]);
    expect(SUT.parseImdRainfallJson([{ region: "All India", rainfall: "NA", week: "2026-W44" }])).toEqual([]);
  });
});
