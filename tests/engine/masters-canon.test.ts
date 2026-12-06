import { describe, expect, test } from "bun:test";
import {
  MASTERS_CANON_COUNTS,
  MASTER_WHITELIST,
  MUKHERJEA_CANON,
  LYNCH_CANON,
  GREENBLATT_CANON,
  MINERVINI_CANON,
  HALAN_CANON,
  type MasterCanonItem,
} from "@/lib/engine/masters-canon";

const CANONS: Record<string, MasterCanonItem[]> = {
  "saurabh-mukherjea": MUKHERJEA_CANON,
  "peter-lynch": LYNCH_CANON,
  "joel-greenblatt": GREENBLATT_CANON,
  "mark-minervini": MINERVINI_CANON,
  "monika-halan": HALAN_CANON,
};

describe("masters-canon — the single source of truth for the five whitelisted investors", () => {
  test("the whitelist is exactly the owner's five investors mapped to their designated categories", () => {
    expect(Object.keys(MASTER_WHITELIST).sort()).toEqual(
      ["joel-greenblatt", "mark-minervini", "monika-halan", "peter-lynch", "saurabh-mukherjea"].sort(),
    );
    expect(MASTER_WHITELIST["saurabh-mukherjea"].categories).toEqual(["LT"]);
    expect(MASTER_WHITELIST["peter-lynch"].categories).toEqual(["LT"]);
    expect(MASTER_WHITELIST["joel-greenblatt"].categories).toEqual(["ST", "LT"]);
    expect(MASTER_WHITELIST["mark-minervini"].categories).toEqual(["SW"]);
    expect(MASTER_WHITELIST["monika-halan"].categories).toEqual(["MF"]);
  });

  test("every canon slice holds ONLY its investor's whitelisted categories (no leakage)", () => {
    for (const [id, canon] of Object.entries(CANONS)) {
      const allowed = new Set(MASTER_WHITELIST[id].categories);
      for (const item of canon) expect(allowed.has(item.category)).toBe(true);
    }
  });

  test("the canon counts are internally consistent — every slice equals its MASTERS_CANON_COUNTS pin, ids unique (drift gate)", () => {
    for (const [id, canon] of Object.entries(CANONS)) {
      const counts = MASTERS_CANON_COUNTS[id];
      expect(canon.length).toBe(counts.total);
      const byCat: Record<string, number> = { ST: 0, LT: 0, MF: 0, SW: 0 };
      const seen = new Set<string>();
      for (const item of canon) {
        const key = `${item.category}:${item.id}`;
        expect(seen.has(key)).toBe(false);
        seen.add(key);
        byCat[item.category] = (byCat[item.category] ?? 0) + 1;
      }
      for (const cat of ["ST", "LT", "MF", "SW"] as const) {
        expect(byCat[cat]).toBe(counts[cat]);
      }
    }
  });

  test("the totals pin: 1645 whitelisted items across the five investors (Minervini 95 → 532; Greenblatt 45 → 375; Halan 96 → 485 two-book merge, all 2026-12-05)", () => {
    const total = Object.values(MASTERS_CANON_COUNTS).reduce((s, c) => s + c.total, 0);
    expect(total).toBe(1645);
    expect(MUKHERJEA_CANON.length).toBe(60);
    expect(LYNCH_CANON.length).toBe(193);
    expect(GREENBLATT_CANON.length).toBe(375);
    expect(MINERVINI_CANON.length).toBe(532);
    expect(HALAN_CANON.length).toBe(485);
    const minerviniFiles = MASTERS_CANON_COUNTS["mark-minervini"].file.split(" + ");
    expect(minerviniFiles).toHaveLength(2);
    const greenblattFiles = MASTERS_CANON_COUNTS["joel-greenblatt"].file.split(" + ");
    expect(greenblattFiles).toHaveLength(2);
    expect(GREENBLATT_CANON.filter((i) => i.id.startsWith("GB-")).length).toBe(330);
    expect(GREENBLATT_CANON.filter((i) => i.source.includes("text re-verified against JOEL GREENBLATT")).length).toBe(37);
    expect(GREENBLATT_CANON.filter((i) => i.source.includes("cross-referenced to JOEL GREENBLATT")).length).toBe(8);
    const halanFiles = MASTERS_CANON_COUNTS["monika-halan"].file.split(" + ");
    expect(halanFiles).toHaveLength(2);
    expect(HALAN_CANON.filter((i) => i.id.startsWith("MH-")).length).toBe(389);
    expect(HALAN_CANON.filter((i) => i.source.includes("text re-verified against MONIKA HALAN MUTUAL FUND INVEST AI.json")).length).toBe(81);
    expect(HALAN_CANON.filter((i) => i.source.includes("cross-referenced to MONIKA HALAN MUTUAL FUND INVEST AI.json")).length).toBe(15);
  });

  test("every item cites its extraction file, category and id in the source string (provenance preserved)", () => {
    for (const [id, canon] of Object.entries(CANONS)) {
      const files = MASTERS_CANON_COUNTS[id].file.split(" + ");
      for (const item of canon) {
        expect(files.some((f) => item.source.includes(f))).toBe(true);
        expect(item.source.includes(item.id)).toBe(true);
        expect(item.text.length).toBeGreaterThan(0);
      }
    }
  });
});
