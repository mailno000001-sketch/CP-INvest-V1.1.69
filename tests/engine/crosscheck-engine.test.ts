import { describe, expect, test } from "bun:test";
import {
  crosscheckVerifiedFetch,
  crosscheckEngineSelfTest,
  CROSSCHECK_PRICE_TOL_PCT,
} from "../../src/lib/engine/crosscheck-engine";

describe("crosscheck-engine — sequential verified fetch + auto-repair (the zero-mistakes gate)", () => {
  test("two independent sources agreeing within tolerance → VERIFIED, secondary applied", async () => {
    const out = await crosscheckVerifiedFetch({
      entityKey: "TCS",
      legs: [
        { sourceId: "yahoo", fetch: async () => ({ price: 100, marketCapCr: 1000, week52High: 120, week52Low: 80 }) },
        { sourceId: "screener-in", fetch: async () => ({ price: 101, marketCapCr: 1010, week52High: 121, week52Low: 81 }) },
      ],
    });
    expect(out.verdict).toBe("VERIFIED");
    expect(out.servedBy).toBe("yahoo");
    expect(out.confirmedBy).toEqual(["yahoo", "screener-in"]);
    expect(out.accepted.price).toBe(101);
    expect(out.accepted.marketCapCr).toBe(1010);
    expect(out.conflicts).toEqual([]);
    expect(out.reason).toContain("confirmed by screener-in");
  });

  test("price match with lagging derived field → PARTIAL with the lagging field named", async () => {
    const out = await crosscheckVerifiedFetch({
      entityKey: "INFY",
      legs: [
        { sourceId: "a", fetch: async () => ({ price: 100, marketCapCr: 1000 }) },
        { sourceId: "b", fetch: async () => ({ price: 100.5, marketCapCr: 1200 }) },
      ],
    });
    expect(out.verdict).toBe("PARTIAL");
    expect(out.lagging).toContain("marketCapCr");
    expect(out.accepted.marketCapCr).toBe(1000);
  });

  test("2-of-3 majority overrules the outlier primary → REPAIRED with the repair named", async () => {
    const out = await crosscheckVerifiedFetch({
      entityKey: "SAIL",
      legs: [
        { sourceId: "yahoo", fetch: async () => ({ price: 100 }) },
        { sourceId: "tradingview", fetch: async () => ({ price: 160 }) },
        { sourceId: "google-finance", fetch: async () => ({ price: 162 }) },
      ],
    });
    expect(out.verdict).toBe("REPAIRED");
    expect(out.repairs).toHaveLength(1);
    expect(out.repairs[0]!.from).toBe("yahoo");
    expect(out.repairs[0]!.to).toBe("google-finance");
    expect(out.accepted.price).toBe(162);
    expect(out.dissentBy).toEqual(["yahoo"]);
    expect(out.reason).toContain("auto-repair");
  });

  test("genuine split with no majority → REJECTED: primary kept for display, never written", async () => {
    const out = await crosscheckVerifiedFetch({
      entityKey: "IRFC",
      legs: [
        { sourceId: "a", fetch: async () => ({ price: 100 }) },
        { sourceId: "b", fetch: async () => ({ price: 160 }) },
      ],
    });
    expect(out.verdict).toBe("REJECTED");
    expect(out.conflicts).toEqual(["price"]);
    expect(out.accepted.price).toBe(100);
    expect(out.reason).toContain("NEVER written");
  });

  test("cooldown + failing legs are skipped in order — the next source serves immediately (sequential failover)", async () => {
    const order: string[] = [];
    const out = await crosscheckVerifiedFetch({
      entityKey: "RELIANCE",
      legs: [
        {
          sourceId: "yahoo",
          fetch: async () => {
            order.push("yahoo");
            throw new Error("[http] circuit OPEN for query1.finance.yahoo.com (43s left) — skipped instantly");
          },
        },
        {
          sourceId: "screener-in",
          fetch: async () => {
            order.push("screener-in");
            return null;
          },
        },
        {
          sourceId: "tradingview",
          fetch: async () => {
            order.push("tradingview");
            return { price: 2500 };
          },
        },
      ],
    });
    expect(order).toEqual(["yahoo", "screener-in", "tradingview"]);
    expect(out.attempts.map((a) => a.sourceId)).toEqual(["yahoo", "screener-in", "tradingview"]);
    expect(out.attempts[0]!.note).toMatch(/^cooldown:/);
    expect(out.attempts[0]!.ok).toBe(false);
    expect(out.servedBy).toBe("tradingview");
    expect(out.verdict).toBe("UNVERIFIED");
    expect(out.accepted.price).toBe(2500);
  });

  test("single source → honestly UNVERIFIED (a lone value is never claimed verified)", async () => {
    const out = await crosscheckVerifiedFetch({
      entityKey: "TITAN",
      legs: [{ sourceId: "yahoo", fetch: async () => ({ price: 3400 }) }],
    });
    expect(out.verdict).toBe("UNVERIFIED");
    expect(out.accepted.price).toBe(3400);
    expect(out.reason).toContain("single-source");
  });

  test("every leg failed → UNVERIFIED with zero accepted fields, all attempts recorded", async () => {
    const out = await crosscheckVerifiedFetch({
      entityKey: "VEDL",
      legs: [
        { sourceId: "a", fetch: async () => null },
        { sourceId: "b", fetch: async () => { throw new Error("Yahoo crumb fetch failed (HTTP 429 — rate-limited)"); } },
      ],
    });
    expect(out.verdict).toBe("UNVERIFIED");
    expect(out.servedBy).toBeNull();
    expect(out.accepted).toEqual({});
    expect(out.attempts).toHaveLength(2);
    expect(out.attempts[1]!.note).toMatch(/^cooldown:/);
  });

  test("junk prices (zero / negative / NaN) are invalid legs — auto-repair continues to the next source", async () => {
    const out = await crosscheckVerifiedFetch({
      entityKey: "ADANIENT",
      legs: [
        { sourceId: "a", fetch: async () => ({ price: 0 }) },
        { sourceId: "b", fetch: async () => ({ price: -5 }) },
        { sourceId: "c", fetch: async () => ({ price: Number.NaN }) },
        { sourceId: "d", fetch: async () => ({ price: 3100 }) },
      ],
    });
    expect(out.servedBy).toBe("d");
    expect(out.attempts.filter((a) => !a.ok)).toHaveLength(3);
    expect(out.attempts.every((a) => !a.ok || a.sourceId === "d")).toBe(true);
  });

  test("the price tolerance is the app-wide quote tolerance (2%)", () => {
    expect(CROSSCHECK_PRICE_TOL_PCT).toBe(2);
  });

  test("crosscheckEngineSelfTest passes every hand-derived vector", async () => {
    const st = await crosscheckEngineSelfTest();
    for (const c of st.checks) {
      expect(c.pass).toBe(true);
    }
    expect(st.ok).toBe(true);
  });
});
