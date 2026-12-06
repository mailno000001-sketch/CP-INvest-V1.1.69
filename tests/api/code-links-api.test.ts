import { describe, expect, test } from "bun:test";
import { GET } from "../../src/app/api/code-links/route";

function req(params: Record<string, string>): Request {
  const qs = new URLSearchParams(params).toString();
  return new Request(`http://localhost/api/code-links${qs ? `?${qs}` : ""}`);
}

function json(r: Response) {
  return r.json() as Promise<Record<string, unknown>>;
}

describe("GET /api/code-links — the app's own source map", () => {

  test.skipIf(process.env.SANDBOX_NO_NET === "1")("base view: full link database with honest stats over the real tree", async () => {
    const r = await GET(req({}));
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.ok).toBe(true);
    const stats = d.stats as Record<string, number | string>;

    expect(stats.files as number).toBeGreaterThanOrEqual(460);
    expect(stats.srcFiles as number).toBeGreaterThanOrEqual(330);
    expect(stats.testFiles as number).toBeGreaterThanOrEqual(120);

    expect(stats.functions as number).toBeGreaterThanOrEqual(1200);
    expect(stats.exportedSymbols as number).toBeGreaterThanOrEqual(2000);
    expect(stats.internalEdges as number).toBeGreaterThanOrEqual(1300);

    expect(stats.externalPackages as number).toBeGreaterThanOrEqual(30);
    expect(stats.scanMs as number).toBeGreaterThanOrEqual(0);
    expect(typeof stats.generatedAt).toBe("string");

    const direct = stats.coverageDirect as number;
    const reached = stats.coverageReached as number;
    const none = stats.coverageNone as number;
    expect(direct + reached + none).toBe(stats.srcFiles as number);
    expect(stats.coveragePctFiles as number).toBeGreaterThanOrEqual(0);
    expect(stats.coveragePctFiles as number).toBeLessThanOrEqual(100);

    const hubs = d.hubs as Array<{ name: string; importerCount: number; importers: string[]; file: string }>;
    expect(hubs.length).toBeGreaterThan(0);
    expect(hubs[0].importerCount).toBeGreaterThanOrEqual(hubs[hubs.length - 1].importerCount);
    expect(hubs[0].importerCount).toBeGreaterThanOrEqual(10);
    const files = d.files as Array<{ path: string; testStatus: string }>;
    expect(files.length).toBeGreaterThanOrEqual(460);
    expect(files.some((f) => f.path === "src/lib/utils.ts")).toBe(true);

    const duplicates = d.duplicates as Array<{ match: string; crossFile: boolean; copies: Array<{ name: string }> }>;
    expect(duplicates.filter((c) => c.match === "exact")).toHaveLength(0);
    expect(duplicates.length).toBeGreaterThanOrEqual(1);
    expect((d.uncovered as unknown[]).length).toBeGreaterThan(0);

    expect(stats.deadExports as number).toBe(0);
    expect((d.orphans as unknown[]).length).toBe(0);
  });

  test("?q= search: symbol rows carry the change-impact list", async () => {

    const r = await GET(req({ q: "getQuotesReliable" }));
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.ok).toBe(true);
    const symbols = d.symbols as Array<{ name: string; file: string; importerCount: number; importers: string[] }>;
    const target = symbols.find((s) => s.name === "getQuotesReliable")!;
    expect(target).toBeDefined();
    expect(target.file).toBe("src/lib/market-data/quote-fallback.ts");
    expect(target.importerCount).toBeGreaterThanOrEqual(1);
    expect(target.importers).toContain("scripts/data-fetch-simulation.ts");
  });

  test("?file= detail: one file's full wiring incl. test reachability", async () => {
    const r = await GET(req({ file: "src/lib/market-data/quote-fallback.ts" }));
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.ok).toBe(true);
    const file = d.file as { path: string; testStatus: string };
    expect(file.path).toBe("src/lib/market-data/quote-fallback.ts");
    expect(file.testStatus).toBe("direct-test");
    const testedBy = d.testedBy as string[];
    expect(testedBy).toContain("tests/lib/quote-fallback.test.ts");
    expect(Array.isArray(d.imports)).toBe(true);
    expect(Array.isArray(d.exports)).toBe(true);
  });

  test("?symbol= detail: the blast-radius answer", async () => {
    const r = await GET(req({ symbol: "getQuotesReliable" }));
    expect(r.status).toBe(200);
    const d = await json(r);
    expect(d.ok).toBe(true);
    const defs = d.definitions as Array<{ file: string; importerCount: number; transitiveAffected: number }>;
    expect(defs).toHaveLength(1);
    expect(defs[0].file).toBe("src/lib/market-data/quote-fallback.ts");
    expect(defs[0].transitiveAffected).toBeGreaterThanOrEqual(defs[0].importerCount);
  });

  test("unknown symbol / file → honest 404, ?refresh=1 works", async () => {
    const r404a = await GET(req({ symbol: "zzzNopeNotHere" }));
    expect(r404a.status).toBe(404);
    const r404b = await GET(req({ file: "src/lib/zzz-not-here.ts" }));
    expect(r404b.status).toBe(404);
    const rRefresh = await GET(req({ refresh: "1" }));
    expect(rRefresh.status).toBe(200);
    const d = await json(rRefresh);
    expect(d.ok).toBe(true);
  });
});
