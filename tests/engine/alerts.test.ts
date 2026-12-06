import { describe, expect, test } from "bun:test";
import {
  evaluateAlerts,
  countBySeverity,
  type AlertInput,
} from "../../src/lib/engine/alerts";

const NOW = Date.parse("2026-03-30T12:00:00Z");

function input(partial: Partial<AlertInput> & Pick<AlertInput, "ticker" | "name">): AlertInput {
  return {
    price: null,
    week52Low: null,
    week52High: null,
    changePct30d: null,
    iiScore: null,
    megaOrderWinPctOfMcap: null,
    ...partial,
  };
}

describe("evaluateAlerts — MEGA order win (URGENT)", () => {
  test("≥ 20% of mcap fires the alert with the % quoted", () => {
    const out = evaluateAlerts([input({ ticker: "TEXRAIL", name: "Texmaco Rail", megaOrderWinPctOfMcap: 139.5 })], NOW);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("URGENT");
    expect(out[0].key).toBe("mega-order:TEXRAIL");
    expect(out[0].title).toContain("139.5%");
    expect(out[0].detail).toContain("Texmaco Rail");
  });
  test("boundary: exactly 20% fires, 19.9% does not", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", megaOrderWinPctOfMcap: 20 })], NOW)).toHaveLength(1);
    expect(evaluateAlerts([input({ ticker: "A", name: "A", megaOrderWinPctOfMcap: 19.9 })], NOW)).toHaveLength(0);
  });
  test("null → no alert (honest gap)", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A" })], NOW)).toHaveLength(0);
  });
});

describe("evaluateAlerts — near 52-week low (WATCH)", () => {
  test("within 5% of the low fires", () => {
    const out = evaluateAlerts([input({ ticker: "ITC", name: "ITC", price: 410, week52Low: 400, week52High: 500 })], NOW);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("WATCH");
    expect(out[0].key).toBe("52w-low:ITC");
    expect(out[0].detail).toContain("₹410");
    expect(out[0].detail).toContain("₹400");
  });
  test("boundary: exactly 5% above the low fires", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", price: 105, week52Low: 100, week52High: 200 })], NOW)).toHaveLength(1);
  });
  test("mid-range → no alert", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", price: 130, week52Low: 100, week52High: 200 })], NOW)).toHaveLength(0);
  });
  test("missing price or band → no alert (never guessed)", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", week52Low: 100, week52High: 200 })], NOW)).toHaveLength(0);
    expect(evaluateAlerts([input({ ticker: "A", name: "A", price: 100, week52High: 200 })], NOW)).toHaveLength(0);
  });
});

describe("evaluateAlerts — at 52-week high (INFO)", () => {
  test("≥ 95% of the high fires an INFO (momentum, not a warning)", () => {
    const out = evaluateAlerts([input({ ticker: "HDFC", name: "HDFC Bank", price: 1900, week52Low: 1400, week52High: 2000 })], NOW);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("INFO");
    expect(out[0].key).toBe("52w-high:HDFC");
    expect(out[0].detail).toContain("highs are not sells");
  });
  test("price ABOVE the high (bad data) is sanity-banded out", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", price: 2500, week52Low: 1400, week52High: 2000 })], NOW)).toHaveLength(0);
  });
  test("exactly at the high fires", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", price: 2000, week52Low: 1400, week52High: 2000 })], NOW)).toHaveLength(1);
  });
});

describe("evaluateAlerts — II score drop (WATCH)", () => {
  test("drop ≥ 5 pts fires with the two scores quoted", () => {
    const out = evaluateAlerts([input({ ticker: "A", name: "A", iiScore: 61, iiScorePrev: 70 })], NOW);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("WATCH");
    expect(out[0].key).toBe("ii-drop:A");
    expect(out[0].detail).toContain("70");
    expect(out[0].detail).toContain("61");
  });
  test("drop below 5 pts stays quiet", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", iiScore: 66, iiScorePrev: 70 })], NOW)).toHaveLength(0);
  });
  test("score rise → no alert", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", iiScore: 80, iiScorePrev: 70 })], NOW)).toHaveLength(0);
  });
  test("either score missing → no alert (needs history)", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", iiScore: 50 })], NOW)).toHaveLength(0);
    expect(evaluateAlerts([input({ ticker: "A", name: "A", iiScorePrev: 70 })], NOW)).toHaveLength(0);
  });
});

describe("evaluateAlerts — 30-day drawdown (only when derivable)", () => {
  test("null changePct30d → rule silently skipped", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", changePct30d: null })], NOW)).toHaveLength(0);
  });
  test("≤ −25% fires a WATCH", () => {
    const out = evaluateAlerts([input({ ticker: "A", name: "A", changePct30d: -30 })], NOW);
    expect(out).toHaveLength(1);
    expect(out[0].key).toBe("drawdown-30d:A");
    expect(out[0].detail).toContain("30.0%");
  });
  test("−20% stays quiet", () => {
    expect(evaluateAlerts([input({ ticker: "A", name: "A", changePct30d: -20 })], NOW)).toHaveLength(0);
  });
});

describe("evaluateAlerts — ordering and structure", () => {
  test("URGENT sorts before WATCH before INFO", () => {
    const out = evaluateAlerts(
      [
        input({ ticker: "Z", name: "Z", price: 2000, week52Low: 1400, week52High: 2000 }),
        input({ ticker: "A", name: "A", megaOrderWinPctOfMcap: 50 }),
        input({ ticker: "B", name: "B", price: 102, week52Low: 100, week52High: 300 }),
      ],
      NOW,
    );
    expect(out.map((a) => a.severity)).toEqual(["URGENT", "WATCH", "INFO"]);
  });
  test("stable severity tie-break by ticker", () => {
    const out = evaluateAlerts(
      [
        input({ ticker: "BBB", name: "b", price: 102, week52Low: 100, week52High: 300 }),
        input({ ticker: "AAA", name: "a", price: 102, week52Low: 100, week52High: 300 }),
      ],
      NOW,
    );
    expect(out.map((a) => a.ticker)).toEqual(["AAA", "BBB"]);
  });
  test("one company can fire several alerts (one per rule, distinct keys)", () => {
    const out = evaluateAlerts(
      [
        input({
          ticker: "A", name: "A",
          price: 102, week52Low: 100, week52High: 300,
          iiScore: 60, iiScorePrev: 70,
          megaOrderWinPctOfMcap: 30,
        }),
      ],
      NOW,
    );
    expect(out).toHaveLength(3);
    expect(new Set(out.map((a) => a.key)).size).toBe(3);
  });
  test("empty inputs → empty output", () => {
    expect(evaluateAlerts([], NOW)).toEqual([]);
  });
  test("no rule text ever contains a BUY/SELL word — information, not advice", () => {
    const out = evaluateAlerts(
      [input({ ticker: "A", name: "A", price: 102, week52Low: 100, week52High: 300, iiScore: 50, iiScorePrev: 70, megaOrderWinPctOfMcap: 40, changePct30d: -30 })],
      NOW,
    );
    for (const a of out) {
      expect(a.title).not.toMatch(/\b(buy|sell|recommend)\b/i);
      expect(a.detail).not.toMatch(/\b(buy|sell|recommend)\b/i);
    }
  });
});

describe("countBySeverity", () => {
  test("tallies each severity", () => {
    const out = evaluateAlerts(
      [
        input({ ticker: "A", name: "A", megaOrderWinPctOfMcap: 50 }),
        input({ ticker: "B", name: "B", price: 102, week52Low: 100, week52High: 300 }),
        input({ ticker: "C", name: "C", price: 2000, week52Low: 1400, week52High: 2000 }),
      ],
      NOW,
    );
    expect(countBySeverity(out)).toEqual({ INFO: 1, WATCH: 1, URGENT: 1 });
  });
  test("empty → zeros", () => {
    expect(countBySeverity([])).toEqual({ INFO: 0, WATCH: 0, URGENT: 0 });
  });
});
