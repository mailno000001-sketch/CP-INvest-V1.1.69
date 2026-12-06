import { describe, expect, test } from "bun:test";
import { chunkByPayloadBudget } from "../../src/lib/market-data/payload-chunk";

function serializedChunk(chunk: Array<{ name?: string | null; snippet?: string | null }>): string {
  return JSON.stringify(
    chunk.map((c, i) => ({ idx: i, title: (c.name ?? "").slice(0, 200), snippet: (c.snippet ?? "")?.slice(0, 200) })),
  );
}

function realisticItem(i: number) {
  return {
    name: `Promoter buys shares of Company ${i} India Ltd — bulk deal disclosure on NSE worth Rs 12.5 crore`,
    snippet: `Mumbai: The promoter of Company ${i} India Ltd purchased 45 lakh equity shares in a bulk deal on the NSE at an average price of Rs 278.60 per share, taking the promoter stake up by 1.2 percentage points.`,
    url: `https://example.com/item-${i}`,
    date: "2026-09-14",
  };
}

describe("chunkByPayloadBudget — the Rule-15 payload-budget chunker", () => {
  test("short items → a single chunk under both bounds", () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ name: `Item ${i}`, snippet: "short" }));
    const chunks = chunkByPayloadBudget(items, 8_000, 24);

    expect(chunks.length).toBe(2);
    expect(chunks[0].length).toBe(24);
    expect(chunks[1].length).toBe(6);
    expect(chunks.flat()).toEqual(items);
  });

  test("realistic-length snippets at the 16k cap: EVERY item still reaches the LLM", () => {

    const items = Array.from({ length: 80 }, (_, i) => realisticItem(i));
    const chunks = chunkByPayloadBudget(items, 16_000, 80);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(serializedChunk(chunk).length).toBeLessThanOrEqual(16_000);
      expect(chunk.length).toBeLessThanOrEqual(80);
    }

    expect(chunks.flat().map((c) => c.name)).toEqual(items.map((c) => c.name));
  });

  test("realistic-length snippets at the 8k cap (order/IPO): no drops, every chunk within budget", () => {

    const items = Array.from({ length: 48 }, (_, i) => realisticItem(i));
    const chunks = chunkByPayloadBudget(items, 8_000, 24);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(serializedChunk(chunk).length).toBeLessThanOrEqual(8_000);
      expect(chunk.length).toBeLessThanOrEqual(24);
    }
    expect(chunks.flat()).toEqual(items);
  });

  test("200-char maxima (worst case snippets): still no drops at the 8k cap", () => {
    const items = Array.from({ length: 24 }, (_, _i) => ({
      name: "N".repeat(200),
      snippet: "S".repeat(200),
    }));
    const chunks = chunkByPayloadBudget(items, 8_000, 24);
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(serializedChunk(chunk).length).toBeLessThanOrEqual(8_000);
    }
    expect(chunks.flat().length).toBe(24);
  });

  test("a single oversized item proceeds alone — never dropped", () => {
    const items = [
      { name: "A".repeat(200), snippet: "B".repeat(200) },
      { name: "tiny", snippet: "x" },
    ];

    const chunks = chunkByPayloadBudget(items, 40, 10);
    expect(chunks.length).toBe(2);
    expect(chunks[0]).toEqual([items[0]]);
    expect(chunks[1]).toEqual([items[1]]);
  });

  test("empty input → no chunks", () => {
    expect(chunkByPayloadBudget([], 8_000, 24)).toEqual([]);
  });

  test("concatenating the chunks re-creates the input exactly", () => {
    const items = Array.from({ length: 137 }, (_, i) => realisticItem(i));
    const chunks = chunkByPayloadBudget(items, 16_000, 80);
    expect(chunks.flat()).toEqual(items);

    for (const chunk of chunks) expect(chunk.length).toBeGreaterThan(0);
  });
});
