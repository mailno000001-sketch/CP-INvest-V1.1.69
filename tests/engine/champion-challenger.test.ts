import { describe, expect, test } from "bun:test";
import { challengeGate } from "../../src/lib/engine/champion-challenger";

describe("champion-challenger — the promotion with teeth", () => {
  const better: number[] = [];
  const worse: number[] = [];
  for (let i = 0; i < 30; i++) {
    better.push(1 + (i % 5) * 0.1);
    worse.push(0.5 + (i % 5) * 0.1);
  }

  test("a uniformly better challenger with a higher hit rate promotes", () => {
    const r = challengeGate({ championLosses: better, challengerLosses: worse, championHitRatePct: 60, challengerHitRatePct: 65, trialsThisCycle: 1, label: "better" });
    expect(r.verdict).toBe("PROMOTE");
    expect(r.dsr?.verdict).toBe("SIGNIFICANT");
    expect(r.logLine).toContain("DM");
    expect(r.logLine).toContain("DSR");
    expect(r.logLine).toContain("+5pp");
  });

  test("a measured regression holds with both reasons named", () => {
    const r = challengeGate({ championLosses: worse, challengerLosses: better, championHitRatePct: 65, challengerHitRatePct: 55, trialsThisCycle: 1, label: "worse" });
    expect(r.verdict).toBe("HOLD");
    expect(r.reason).toContain("regressed");
    expect(r.reason).toContain("CHAMPION is significantly better");
  });

  test("a hit-rate regression alone holds; an insufficient sample refuses to guess", () => {
    const tie: number[] = [];
    for (let i = 0; i < 30; i++) tie.push(1 + (i % 5) * 0.1);
    const regression = challengeGate({ championLosses: tie, challengerLosses: [...tie], championHitRatePct: 70, challengerHitRatePct: 60, trialsThisCycle: 1, label: "reg" });
    expect(regression.verdict).toBe("HOLD");
    expect(regression.reason).toContain("regressed");
    const thin = challengeGate({ championLosses: [1, 2, 3], challengerLosses: [0.5, 1, 2], championHitRatePct: null, challengerHitRatePct: null, trialsThisCycle: 1, label: "thin" });
    expect(thin.verdict).toBe("HOLD");
    expect(thin.reason).toMatch(/refuses to guess|INSUFFICIENT/);
  });

  test("a thin edge in independent noise holds; the trials haircut only ever costs", () => {
    const noise: number[] = [];
    const edge: number[] = [];
    for (let i = 0; i < 40; i++) {
      noise.push(1 + ((i * 37) % 11 - 5) * 0.8);
      edge.push(1 + ((i * 53) % 13 - 6) * 0.8 - 0.1);
    }
    const first = challengeGate({ championLosses: noise, challengerLosses: edge, championHitRatePct: 50, challengerHitRatePct: 51, trialsThisCycle: 2, label: "first" });
    const twentieth = challengeGate({ championLosses: noise, challengerLosses: edge, championHitRatePct: 50, challengerHitRatePct: 51, trialsThisCycle: 20, label: "20th" });
    expect(first.verdict).toBe("HOLD");
    expect(twentieth.verdict).toBe("HOLD");
    expect((twentieth.dsr?.expectedMaxSharpe ?? 0)).toBeGreaterThanOrEqual((first.dsr?.expectedMaxSharpe ?? 0) - 1e-9);
  });
});
