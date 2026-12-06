import { describe, expect, test } from "bun:test";
import {
  DATA_SOURCE_DIRECTORY,
  DATA_SOURCE_DIRECTORY_COUNT,
  dataSourceDirectoryByCategory,
  dataSourceActiveCount,
  type DirectoryIntegration,
} from "../../src/lib/market-data/data-source-directory";

const VALID: ReadonlySet<DirectoryIntegration> = new Set(["LIVE-FETCH", "SEARCH-ANGLE", "AI-SOURCED", "DOCUMENTED"]);

describe("DATA_SOURCE_DIRECTORY — the owner's website list", () => {
  test("57 entries across 15 categories — V1.1.27: bot-blocked valueresearch removed, paisabazaar-mf + mfapi-in added", () => {
    expect(DATA_SOURCE_DIRECTORY_COUNT).toBe(57);
    expect(dataSourceDirectoryByCategory().length).toBe(15);
  });

  test("every entry is complete and honest (id, name, https url, category, provides, usage)", () => {
    const ids = new Set<string>();
    for (const e of DATA_SOURCE_DIRECTORY) {
      expect(e.id.length).toBeGreaterThan(2);
      expect(ids.has(e.id)).toBe(false);
      ids.add(e.id);
      expect(e.name.length).toBeGreaterThan(2);
      expect(e.url.startsWith("https://")).toBe(true);
      expect(VALID.has(e.integration)).toBe(true);
      expect(e.provides.length).toBeGreaterThan(20);
      expect(e.usage.length).toBeGreaterThan(20);
      expect(e.usage.length).toBeGreaterThan(10);
    }
  });

  test("the owner's headline sites are all present with the right categories", () => {
    const byId = new Map(DATA_SOURCE_DIRECTORY.map((e) => [e.id, e]));
    expect(byId.get("bseindia")?.integration).toBe("LIVE-FETCH");
    expect(byId.get("nseindia")?.category).toBe("Primary Sources & Depositories");
    expect(byId.get("screener-in")?.integration).toBe("LIVE-FETCH");
    expect(byId.get("amfi")?.integration).toBe("LIVE-FETCH");
    expect(byId.get("gem")?.category).toBe("Orders, Tenders & Clearances");
    expect(byId.get("eprocure")?.category).toBe("Orders, Tenders & Clearances");
    expect(byId.get("crisil-ratings")?.category).toBe("Credit Ratings & Solvency");
    expect(byId.get("paisabazaar-mf")?.category).toBe("Mutual Funds & ETFs");
    expect(byId.get("paisabazaar-mf")?.integration).toBe("LIVE-FETCH");
    expect(byId.get("mfapi-in")?.category).toBe("Mutual Funds & ETFs");
    expect(byId.get("mfapi-in")?.integration).toBe("LIVE-FETCH");
    expect(byId.get("valueresearch")).toBeUndefined();
    expect(byId.get("valuepickr")?.category).toBe("Ground Research & News");
    expect(byId.get("trendlyne")?.integration).toBe("SEARCH-ANGLE");
    expect(byId.get("stockedge")?.integration).toBe("SEARCH-ANGLE");
  });

  test("active counts add up to the total (no phantom sites)", () => {
    const a = dataSourceActiveCount();
    expect(a.live + a.search + a.ai + a.documented).toBe(DATA_SOURCE_DIRECTORY_COUNT);
    expect(a.live).toBeGreaterThan(3);
    expect(a.search).toBeGreaterThan(5);
    expect(a.ai).toBeGreaterThan(10);
  });

  test("category counts sum to the total", () => {
    const sum = dataSourceDirectoryByCategory().reduce((s, c) => s + c.count, 0);
    expect(sum).toBe(DATA_SOURCE_DIRECTORY_COUNT);

    expect(dataSourceDirectoryByCategory().find((c) => c.category === "Sector Regulators")?.count).toBe(8);
  });
});
