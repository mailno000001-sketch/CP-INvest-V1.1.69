import { describe, expect, test } from "bun:test";
import { pcrAndBuildup, classifyBuildup, PCR_BAND } from "../../src/lib/market-data/options-oi";
import { BROADER_LEGS, NIFTY_500_NOTE } from "../../src/lib/market-data/benchmark-broader";
import { membershipEvents } from "../../src/lib/engine/truth-archive";

describe("options-oi — the PCR + build-up math (pure)", () => {
  test("the PCR is put OI / call OI — 60k/40k = 1.5, banded", () => {
    const r = pcrAndBuildup({ callOi: 40_000, putOi: 60_000, callOiChange: 0, putOiChange: 0, spot: 100 });
    expect(r.pcr).toBeCloseTo(1.5, 6);
  });

  test("zero call OI ⇒ the ratio is undefined, never guessed", () => {
    const r = pcrAndBuildup({ callOi: 0, putOi: 5000, callOiChange: 0, putOiChange: 0, spot: 100 });
    expect(r.pcr).toBeNull();
    expect(r.buildup).toBe("UNKNOWN");
  });

  test("an implausible aggregate (outside the band) is dropped, never stored", () => {
    const r = pcrAndBuildup({ callOi: 1, putOi: 1_000_000, callOiChange: 0, putOiChange: 0, spot: 100 });
    expect(r.pcr).toBeNull();
    expect(PCR_BAND.min).toBe(0.05);
    expect(PCR_BAND.max).toBe(20);
  });

  test("the four-quadrant build-up table (price × OI direction)", () => {
    expect(classifyBuildup(1.2, 5)).toBe("LONG_BUILDUP");
    expect(classifyBuildup(-0.8, 5)).toBe("SHORT_BUILDUP");
    expect(classifyBuildup(1.2, -5)).toBe("SHORT_COVERING");
    expect(classifyBuildup(-0.8, -5)).toBe("LONG_UNWINDING");
    expect(classifyBuildup(null, 5)).toBe("UNKNOWN");
    expect(classifyBuildup(1.0, null)).toBe("UNKNOWN");
    expect(classifyBuildup(0, 0)).toBe("LONG_BUILDUP");
  });
});

describe("benchmark-broader — the delivered legs (structural honesty)", () => {

  test("exactly five legs: NEXT 50 TRI + MIDCAP 150 TRI + SMALLCAP 250 price-only + SMALLCAP 250 TRI proxy + NIFTY 500 price-only", () => {
    expect(BROADER_LEGS.map((l) => l.symbol).sort()).toEqual(
      ["NIFTY_500", "NIFTY_MIDCAP_150_TRI", "NIFTY_NEXT_50_TRI", "NIFTY_SMALLCAP_250", "NIFTY_SMALLCAP_250_TRI"].sort(),
    );
    const tri = BROADER_LEGS.filter((l) => l.isTri).map((l) => l.symbol).sort();
    expect(tri).toEqual(["NIFTY_MIDCAP_150_TRI", "NIFTY_NEXT_50_TRI", "NIFTY_SMALLCAP_250_TRI"]);
    const priceOnly = BROADER_LEGS.filter((l) => !l.isTri).map((l) => l.symbol);
    expect(priceOnly).toEqual(["NIFTY_SMALLCAP_250", "NIFTY_500"]);
  });

  test("every leg carries its Yahoo symbol, source tag and honesty caveat", () => {
    for (const l of BROADER_LEGS) {
      expect(l.yahooSymbol.length).toBeGreaterThan(3);
      expect(l.source.length).toBeGreaterThan(5);
      expect(l.caveat.length).toBeGreaterThan(60);
    }

    const sc = BROADER_LEGS.find((l) => l.symbol === "NIFTY_SMALLCAP_250")!;
    expect(sc.caveat).toContain("OVERSTATED");
    const n5 = BROADER_LEGS.find((l) => l.symbol === "NIFTY_500")!;
    expect(n5.caveat).toContain("OVERSTATED");
  });

  test("the NIFTY 500 leg is the ^CRSLDX price index — PRICE-ONLY, never a silent TRI claim", () => {
    const n5 = BROADER_LEGS.find((l) => l.symbol === "NIFTY_500")!;
    expect(n5.yahooSymbol).toBe("^CRSLDX");
    expect(n5.isTri).toBe(false);
    expect(n5.display).toContain("price-only");
    expect(n5.caveat).toContain("PRICE-ONLY");
  });

  test("the NIFTY 500 note records the delivery honestly — price-only, the TRI gap named, the history kept", () => {
    expect(NIFTY_500_NOTE).toContain("NIFTY 500");
    expect(NIFTY_500_NOTE).toContain("PRICE-ONLY");
    expect(NIFTY_500_NOTE).toContain("^CRSLDX");
    expect(NIFTY_500_NOTE).toContain("2026-10-24");

    expect(NIFTY_500_NOTE).toContain("2026-10-22");
    expect(NIFTY_500_NOTE).toContain("NOT delivered");

    expect(NIFTY_500_NOTE).toContain("No free NIFTY 500 TRI series exists");
  });
});

describe("truth-archive membershipEvents — the index in/out ledger (pure)", () => {
  test("join/exit derivation across snapshots; the first snapshot's members carry no event", () => {
    const ev = membershipEvents([
      { asOfKey: "2026-01-01", indexName: "NIFTY 50", ticker: "A" },
      { asOfKey: "2026-01-01", indexName: "NIFTY 50", ticker: "B" },
      { asOfKey: "2026-06-01", indexName: "NIFTY 50", ticker: "A" },
      { asOfKey: "2026-06-01", indexName: "NIFTY 50", ticker: "C" },
    ]);
    expect(ev.length).toBe(2);
    expect(ev.some((e) => e.event === "JOIN" && e.ticker === "C" && e.prevAsOfKey === "2026-01-01")).toBe(true);
    expect(ev.some((e) => e.event === "EXIT" && e.ticker === "B" && e.asOfKey === "2026-06-01")).toBe(true);
    expect(ev.every((e) => e.ticker !== "A")).toBe(true);
  });

  test("indices are independent ledgers (a NIFTY 50 exit is not a MIDCAP 150 event)", () => {
    const ev = membershipEvents([
      { asOfKey: "2026-01-01", indexName: "NIFTY 50", ticker: "X" },
      { asOfKey: "2026-06-01", indexName: "NIFTY 50", ticker: "Y" },
      { asOfKey: "2026-01-01", indexName: "NIFTY MIDCAP 150", ticker: "X" },
      { asOfKey: "2026-06-01", indexName: "NIFTY MIDCAP 150", ticker: "X" },
    ]);
    expect(ev.length).toBe(2);
    expect(ev.every((e) => e.indexName === "NIFTY 50")).toBe(true);
    expect(ev.some((e) => e.event === "EXIT" && e.ticker === "X")).toBe(true);
    expect(ev.some((e) => e.event === "JOIN" && e.ticker === "Y")).toBe(true);
  });

  test("unsorted input days are handled (the days are sorted internally)", () => {
    const ev = membershipEvents([
      { asOfKey: "2026-06-01", indexName: "I", ticker: "B" },
      { asOfKey: "2026-01-01", indexName: "I", ticker: "A" },
      { asOfKey: "2026-06-01", indexName: "I", ticker: "A" },
    ]);
    expect(ev.length).toBe(1);
    expect(ev[0]!.event).toBe("JOIN");
    expect(ev[0]!.ticker).toBe("B");
    expect(ev[0]!.prevAsOfKey).toBe("2026-01-01");
  });
});
