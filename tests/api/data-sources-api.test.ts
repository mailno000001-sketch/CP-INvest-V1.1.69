import { describe, expect, test } from "bun:test";
import { GET } from "../../src/app/api/data-sources/route";
import { DATA_SOURCE_DIRECTORY_COUNT } from "../../src/lib/market-data/data-source-directory";

function json(r: Response) {
  return r.json() as Promise<{
    ok: boolean;
    total: number;
    active: { live: number; search: number; ai: number; documented: number };
    categories: Array<{ category: string; count: number }>;
    sources: Array<{ id: string; integration: string; url: string; usage: string }>;
    error?: string;
  }>;
}

describe("GET /api/data-sources — the owner's website directory", () => {
  test("returns the full directory with honest active counts", async () => {
    const r = await GET();
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.ok).toBe(true);
    expect(d.total).toBe(DATA_SOURCE_DIRECTORY_COUNT);
    expect(d.total).toBeGreaterThanOrEqual(55);
    expect(d.sources).toHaveLength(d.total);
    expect(d.categories.length).toBe(15);
    expect(d.active.live + d.active.search + d.active.ai + d.active.documented).toBe(d.total);

    const bse = d.sources.find((s) => s.id === "bseindia");
    expect(bse?.integration).toBe("LIVE-FETCH");
    const gem = d.sources.find((s) => s.id === "gem");
    expect(gem?.integration).toBe("SEARCH-ANGLE");
    const crisil = d.sources.find((s) => s.id === "crisil-ratings");
    expect(crisil?.integration).toBe("AI-SOURCED");

    for (const s of d.sources) {
      expect(s.usage.length).toBeGreaterThan(20);
      expect(s.url.startsWith("https://")).toBe(true);
    }
  });
});
