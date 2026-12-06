import { describe, expect, test } from "bun:test";
import { deliveryReading } from "../../src/lib/engine/delivery-analysis";

describe("delivery-analysis — the scrip's own-history percentile, direction-qualified", () => {
  const hist = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

  test("the direction matrix (hand-derived on the 10-print fixture)", () => {
    expect(deliveryReading({ latestPct: 40, history: hist, priceChangePct: 1.2 }).percentilePct).toBe(30);
    expect(deliveryReading({ latestPct: 85, history: hist, priceChangePct: 2.0 }).verdict).toBe("ACCUMULATION-LEANING");
    expect(deliveryReading({ latestPct: 90, history: hist, priceChangePct: -1.5 }).verdict).toBe("DISTRIBUTION-LEANING");
    expect(deliveryReading({ latestPct: 10, history: hist, priceChangePct: 0.8 }).verdict).toBe("FROTH");
    expect(deliveryReading({ latestPct: 40, history: hist, priceChangePct: 1.2 }).verdict).toBe("NEUTRAL");
  });

  test("unknown direction is honestly direction-agnostic (extremes labelled unsaid)", () => {
    const high = deliveryReading({ latestPct: 85, history: hist, priceChangePct: null });
    expect(high.verdict).toBe("NEUTRAL");
    expect(high.note).toContain("TOP QUARTILE");
    expect(high.note).toContain("stays unsaid");
  });

  test("honesty: NSE blanks, thin history, out-of-band junk", () => {
    expect(deliveryReading({ latestPct: null, history: hist, priceChangePct: 1 }).deliveryPct).toBeNull();
    const thin = deliveryReading({ latestPct: 50, history: [10, 20, 30], priceChangePct: 1 });
    expect(thin.percentilePct).toBeNull();
    expect(thin.note).toContain("3 stored");
    const junk = deliveryReading({ latestPct: 50, history: [...hist, -5, 150, Number.NaN], priceChangePct: 0 });
    expect(junk.deliveryPct).toBe(50);
    expect(deliveryReading({ latestPct: 150, history: hist, priceChangePct: 1 }).deliveryPct).toBeNull();
  });
});
