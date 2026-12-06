import { describe, expect, test } from "bun:test";
import { dedupeAndCreateMany, dedupeWhere } from "../../src/lib/market-data/persist-dedupe";

interface Row {
  companyName: string;
  dateKey: string;
  title: string | null;
  ticker?: string;
}

function makeFake(existing: Row[], inserted: Row[]) {
  return {
    findExisting: async () => existing,
    createMany: async (fresh: Row[]) => {
      inserted.push(...fresh);
      return fresh.length;
    },
  };
}

describe("dedupeAndCreateMany — the [companyName, dateKey, title] key", () => {
  test("empty input → 0, no queries at all", async () => {
    let asked = 0;
    const n = await dedupeAndCreateMany<Row>([], {
      findExisting: async () => {
        asked++;
        return [];
      },
      createMany: async () => 0,
    });
    expect(n).toBe(0);
    expect(asked).toBe(0);
  });

  test("rows already in the table are skipped; new rows inserted once", async () => {
    const inserted: Row[] = [];
    const fns = makeFake(
      [{ companyName: "Reliance", dateKey: "2026-09-10", title: "T1" }],
      inserted,
    );
    const rows: Row[] = [
      { companyName: "Reliance", dateKey: "2026-09-10", title: "T1" },
      { companyName: "Reliance", dateKey: "2026-09-11", title: "T2" },
      { companyName: "TCS", dateKey: "2026-09-10", title: "T1" },
    ];
    const n = await dedupeAndCreateMany(rows, fns);
    expect(n).toBe(2);
    expect(inserted).toHaveLength(2);
    expect(inserted.map((r) => r.title).sort()).toEqual(["T1", "T2"]);
  });

  test("in-batch duplicates collapse too (same triple twice → inserted once)", async () => {
    const inserted: Row[] = [];
    const fns = makeFake([], inserted);
    const rows: Row[] = [
      { companyName: "IRFC", dateKey: "2026-09-10", title: "order" },
      { companyName: "IRFC", dateKey: "2026-09-10", title: "order" },
    ];
    expect(await dedupeAndCreateMany(rows, fns)).toBe(1);
    expect(inserted).toHaveLength(1);
  });

  test("all-duplicate input → 0 inserted, createMany never called", async () => {
    let created = 0;
    const n = await dedupeAndCreateMany<Row>(
      [{ companyName: "A", dateKey: "d", title: null }],
      {
        findExisting: async () => [{ companyName: "A", dateKey: "d", title: null }],
        createMany: async () => {
          created++;
          return 0;
        },
      },
    );
    expect(n).toBe(0);
    expect(created).toBe(0);
  });

  test("null titles: `${null}` stringifies to \"null\" — a null title and the literal string \"null\" share ONE key (original semantics preserved)", async () => {
    const inserted: Row[] = [];
    const fns = makeFake([{ companyName: "A", dateKey: "d", title: null }], inserted);
    expect(await dedupeAndCreateMany([{ companyName: "A", dateKey: "d", title: null }], fns)).toBe(0);

    expect(await dedupeAndCreateMany([{ companyName: "A", dateKey: "d", title: "null" }], fns)).toBe(0);
    expect(await dedupeAndCreateMany([{ companyName: "A", dateKey: "d", title: "real" }], fns)).toBe(1);
  });
});

describe("dedupeWhere — the shared where/select shape", () => {
  test("names and dateKeys are the row-derived unique sets", () => {
    const w = dedupeWhere([
      { companyName: "A", dateKey: "d1", title: null },
      { companyName: "A", dateKey: "d1", title: null },
      { companyName: "B", dateKey: "d2", title: null },
    ]);
    expect(w.where.companyName.in.sort()).toEqual(["A", "B"]);
    expect(w.where.dateKey.in.sort()).toEqual(["d1", "d2"]);
    expect(w.select).toEqual({ companyName: true, dateKey: true, title: true });
  });

  test("empty rows → empty in-sets (callers short-circuit before this anyway)", () => {
    const w = dedupeWhere([]);
    expect(w.where.companyName.in).toEqual([]);
    expect(w.where.dateKey.in).toEqual([]);
  });
});
