import { describe, expect, test } from "bun:test";
import { buildBreadthAtlas, breadthZoneFor } from "../../src/lib/engine/market-breadth";

describe("market-breadth — the atlas over stored prices", () => {
  const facts = [
    { ticker: "A", advancing: true, above50Dma: true, above200Dma: true, at52wHigh: true, at52wLow: false },
    { ticker: "B", advancing: true, above50Dma: false, above200Dma: true, at52wHigh: false, at52wLow: false },
    { ticker: "C", advancing: true, above50Dma: null, above200Dma: true, at52wHigh: false, at52wLow: false },
    { ticker: "D", advancing: false, above50Dma: false, above200Dma: false, at52wHigh: false, at52wLow: true },
    { ticker: "E", advancing: false, above50Dma: true, above200Dma: false, at52wHigh: false, at52wLow: false },
  ];

  test("the 5-ticker fixture: every leg hand-derived", () => {
    const a = buildBreadthAtlas(facts);
    expect(a.universeCount).toBe(5);
    expect(a.advancing).toBe(3);
    expect(a.declining).toBe(2);
    expect(a.advDeclRatio).toBe(1.5);
    expect(a.pctAbove50Dma).toBe(50);
    expect(a.pctAbove200Dma).toBe(60);
    expect(a.newHighs52w).toBe(1);
    expect(a.newLows52w).toBe(1);
    expect(a.compositePct).toBe(43);
    expect(a.zone).toBe("NEUTRAL");
    expect(a.legsUsed).toBe(4);
  });

  test("a missing DMA leg drops out of the average — never counts as zero", () => {
    const no50 = buildBreadthAtlas(facts.map((f) => ({ ...f, above50Dma: null })));
    expect(no50.pctAbove50Dma).toBeNull();
    expect(no50.compositePct).toBe(40);
    expect(no50.legsUsed).toBe(3);
  });

  test("the all-advancing edge: 0 decliners reads as the advancing count", () => {
    const all = buildBreadthAtlas(facts.map((f) => ({ ...f, advancing: true })));
    expect(all.advDeclRatio).toBe(5);
  });

  test("the empty universe: honest zeros, composite null, NEUTRAL placeholder", () => {
    const empty = buildBreadthAtlas([]);
    expect(empty.universeCount).toBe(0);
    expect(empty.compositePct).toBeNull();
    expect(empty.zone).toBe("NEUTRAL");
  });

  test("the zone ladder boundaries", () => {
    expect(breadthZoneFor(0)).toBe("FROZEN");
    expect(breadthZoneFor(24)).toBe("FROZEN");
    expect(breadthZoneFor(25)).toBe("WEAK");
    expect(breadthZoneFor(39)).toBe("WEAK");
    expect(breadthZoneFor(40)).toBe("NEUTRAL");
    expect(breadthZoneFor(59)).toBe("NEUTRAL");
    expect(breadthZoneFor(60)).toBe("BROAD");
    expect(breadthZoneFor(79)).toBe("BROAD");
    expect(breadthZoneFor(80)).toBe("EUPHORIC");
    expect(breadthZoneFor(100)).toBe("EUPHORIC");
  });
});
