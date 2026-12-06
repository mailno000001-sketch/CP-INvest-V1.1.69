import { beforeEach, describe, expect, test } from "bun:test";
import { cacheGet, cacheSet, cached, cacheClear, cacheStats, cacheApproxBytes, TTL } from "../../src/lib/market-data/cache";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let seq = 0;
function key(): string {
  return `test:${Date.now()}:${seq++}`;
}

beforeEach(() => {

  cacheClear("test:");
});

describe("cacheGet / cacheSet — roundtrip & freshness", () => {
  test("miss → null; hit → value with fetchedAt, not stale", () => {
    const k = key();
    expect(cacheGet(k)).toBeNull();
    cacheSet(k, { a: 42 }, TTL.quote);
    const hit = cacheGet<{ a: number }>(k);
    expect(hit).not.toBeNull();
    expect(hit!.value).toEqual({ a: 42 });
    expect(hit!.stale).toBe(false);
    expect(hit!.fetchedAt).toBeGreaterThan(0);
  });
  test("expired entry is still served, flagged stale", async () => {
    const k = key();
    cacheSet(k, "old", 30);
    expect(cacheGet(k)!.stale).toBe(false);
    await sleep(60);
    const hit = cacheGet<string>(k);
    expect(hit).not.toBeNull();
    expect(hit!.value).toBe("old");
    expect(hit!.stale).toBe(true);
  });
  test("re-setting a key overwrites the value", () => {
    const k = key();
    cacheSet(k, 1, TTL.fundamentals);
    cacheSet(k, 2, TTL.fundamentals);
    expect(cacheGet<number>(k)!.value).toBe(2);
  });
  test("types are per-call — the cache never coerces", () => {
    const k = key();
    cacheSet(k, { n: 7 }, TTL.quote);
    expect(cacheGet<{ n: number }>(k)!.value.n).toBe(7);
  });
});

describe("cached — fetch-through semantics", () => {
  test("fresh hit: loader is NOT called, fromCache=true", async () => {
    const k = key();
    cacheSet(k, "warm", TTL.fundamentals);
    let calls = 0;
    const r = await cached(k, TTL.fundamentals, async () => {
      calls++;
      return "fresh";
    });
    expect(calls).toBe(0);
    expect(r.fromCache).toBe(true);
    expect(r.value).toBe("warm");
  });
  test("miss: loader runs once, result is cached and returned", async () => {
    const k = key();
    let calls = 0;
    const r1 = await cached(k, TTL.fundamentals, async () => {
      calls++;
      return `v${calls}`;
    });
    expect(calls).toBe(1);
    expect(r1.fromCache).toBe(false);
    expect(r1.value).toBe("v1");

    const r2 = await cached(k, TTL.fundamentals, async () => {
      calls++;
      return `v${calls}`;
    });
    expect(calls).toBe(1);
    expect(r2.fromCache).toBe(true);
    expect(r2.value).toBe("v1");
  });
  test("expired + loader fails → stale copy is served (better than empty UI)", async () => {
    const k = key();
    cacheSet<string>(k, "stale-but-good", 30);
    await sleep(60);
    const r = await cached<string>(k, TTL.fundamentals, async () => {
      throw new Error("network down");
    });
    expect(r.fromCache).toBe(true);
    expect(r.value).toBe("stale-but-good");
  });
  test("miss + loader fails with no stale copy → error propagates honestly", async () => {
    const k = key();
    await expect(
      cached(k, TTL.fundamentals, async () => {
        throw new Error("429 too many requests");
      }),
    ).rejects.toThrow("429");
  });
});

describe("cacheClear — selective invalidation", () => {
  test("no prefix clears everything and returns the count", () => {
    const k1 = key();
    const k2 = key();
    cacheSet(k1, 1, TTL.fundamentals);
    cacheSet(k2, 2, TTL.fundamentals);
    const n = cacheClear();
    expect(n).toBeGreaterThanOrEqual(2);
    expect(cacheGet(k1)).toBeNull();
    expect(cacheGet(k2)).toBeNull();
  });
  test("prefix clears only matching keys", () => {
    const qKey = `q:${key()}`;
    const sKey = `sum:${key()}`;
    cacheSet(qKey, "quote", TTL.quote);
    cacheSet(sKey, "summary", TTL.fundamentals);
    const n = cacheClear("q:");
    expect(n).toBe(1);
    expect(cacheGet(qKey)).toBeNull();
    expect(cacheGet(sKey)!.value).toBe("summary");
  });

  test("v1.9.2 ghost-byte fix — clearing gives the byte budget BACK", () => {

    const p = `bb:${key()}:`;
    const payload = "x".repeat(2_000);
    cacheSet(`${p}a`, payload, TTL.fundamentals);
    cacheSet(`${p}b`, payload, TTL.fundamentals);
    const before = cacheApproxBytes();
    const n = cacheClear(p);
    const after = cacheApproxBytes();
    expect(n).toBe(2);
    expect(after).toBeLessThan(before);

    expect(before - after).toBeGreaterThanOrEqual(4_000);

    cacheClear();
    expect(cacheApproxBytes()).toBeLessThanOrEqual(after);
  });
});

describe("cacheStats — honest accounting", () => {
  test("counts fresh vs stale vs total", async () => {
    const fresh1 = key();
    const fresh2 = key();
    const stale1 = key();
    cacheSet(fresh1, 1, TTL.fundamentals);
    cacheSet(fresh2, 2, TTL.fundamentals);
    cacheSet(stale1, 3, 30);
    await sleep(60);
    const before = cacheStats();
    expect(before.entries).toBeGreaterThanOrEqual(3);
    expect(before.fresh).toBeGreaterThanOrEqual(2);
    expect(before.stale).toBeGreaterThanOrEqual(1);

    expect(before.fresh + before.stale).toBe(before.entries);
  });
});

describe("bounded store — hard cap 60,000 (v4.7 no-limits raise) with oldest-first eviction", () => {
  test("overflow evicts the oldest-inserted entries, keeping the recent ones", () => {
    const base = `evict:${Date.now()}:`;

    for (let i = 0; i < 60_000; i++) cacheSet(`${base}fill:${i}`, i, TTL.profile);
    expect(cacheStats().entries).toBe(60_000);

    cacheSet(`${base}overflow`, "new", TTL.profile);
    expect(cacheStats().entries).toBeLessThanOrEqual(60_000);
    expect(cacheGet(`${base}fill:0`)).toBeNull();
    expect(cacheGet(`${base}fill:59999`)!.value).toBe(59999);
    expect(cacheGet(`${base}overflow`)!.value).toBe("new");
    cacheClear(base);
  });
  test("re-setting a key refreshes its insertion position (pseudo-LRU)", () => {
    const base = `lru:${Date.now()}:`;
    for (let i = 0; i < 60_000; i++) cacheSet(`${base}k:${i}`, i, TTL.profile);

    cacheSet(`${base}k:0`, 0, TTL.profile);

    cacheSet(`${base}new`, 1, TTL.profile);
    expect(cacheGet(`${base}k:0`)!.value).toBe(0);
    expect(cacheGet(`${base}k:1`)).toBeNull();
    cacheClear(base);
  });
});

describe("TTL constants — the documented freshness ladder", () => {
  test("quotes are sub-minute, fundamentals are hours, news is minutes", () => {
    expect(TTL.quote).toBe(60_000);
    expect(TTL.quoteBatch).toBeLessThanOrEqual(TTL.quote);
    expect(TTL.fundamentals).toBe(6 * 3600_000);
    expect(TTL.profile).toBeGreaterThan(TTL.fundamentals);
    expect(TTL.news).toBe(30 * 60_000);
    expect(TTL.search).toBeGreaterThan(0);
    expect(TTL.chart).toBeGreaterThan(0);
    expect(TTL.universe).toBeGreaterThan(0);
  });
});
