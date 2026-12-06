import { describe, expect, test } from "bun:test";
import {
  SWING_REVIEW_SESSIONS,
  backtestSwingSetups,
  swingSetupLegsAt,
} from "../../src/lib/engine/swing-backtest";
import {
  REWARD_R,
  swingSetup,
  type SwingBar,
} from "../../src/lib/engine/swing-setup";
import { roundTripRatePct } from "../../src/lib/engine/trade-cost";

const RT = roundTripRatePct();

function bar(i: number, close: number): SwingBar {
  return {
    dateKey: `2025-${String(Math.floor(i / 28) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
    high: close * 1.004,
    low: close * 0.996,
    close,
  };
}

function firingPrefix(): SwingBar[] {
  const bars: SwingBar[] = [];
  let c = 100;
  for (let i = 0; i < 60; i++) {
    bars.push(bar(i, c));
    c *= 1.008;
  }
  for (let i = 60; i < 68; i++) {
    c *= 0.98;
    bars.push(bar(i, c));
  }
  return bars;
}

function tapeTarget(): SwingBar[] {
  const bars = firingPrefix();
  let c = bars[bars.length - 1]!.close;
  for (let i = 68; i < 78; i++) {
    c *= 1.025;
    bars.push(bar(i, c));
  }
  return bars;
}

function tapeStop(): SwingBar[] {
  const bars = firingPrefix();
  let c = bars[bars.length - 1]!.close;
  for (let i = 68; i < 78; i++) {
    c *= 0.97;
    bars.push(bar(i, c));
  }
  return bars;
}

function tapeReview(): SwingBar[] {
  const bars = firingPrefix();
  let c = bars[bars.length - 1]!.close;
  for (let i = 68; i < 80; i++) {
    c *= 1 + (i % 2 === 0 ? 0.001 : -0.001);
    bars.push(bar(i, c));
  }
  return bars;
}

function tapeWildBar(): SwingBar[] {
  const bars = firingPrefix();
  const last = bars[bars.length - 1]!;
  bars.push({
    dateKey: "2025-03-11",
    high: last.close * 1.10,
    low: last.close * 0.90,
    close: last.close,
  });
  return bars;
}

function tapeOpen(): SwingBar[] {
  const bars = firingPrefix();
  let c = bars[bars.length - 1]!.close;
  for (let i = 68; i < 71; i++) {
    c *= 1.001;
    bars.push(bar(i, c));
  }
  return bars;
}

function tapeNeverFires(): SwingBar[] {
  const bars: SwingBar[] = [];
  let c = 100;
  for (let i = 0; i < 90; i++) {
    bars.push(bar(i, c));
    c *= 1.008;
  }
  return bars;
}

describe("swing-backtest — the mirror never drifts (the one-definition law)", () => {
  test("swingSetupLegsAt(bars, last) agrees with the live swingSetup on trend · setup · quality · RSI", () => {
    for (const tape of [tapeTarget(), tapeStop(), tapeReview(), tapeWildBar(), tapeOpen(), tapeNeverFires()]) {
      const live = swingSetup("MIRROR", tape);
      const mirror = swingSetupLegsAt(tape, tape.length - 1);
      expect(mirror).not.toBeNull();
      expect(mirror!.trend).toBe(live.trend);
      expect(mirror!.setup).toBe(live.setup);
      expect(mirror!.quality).toBe(live.quality);
      expect(mirror!.rsi14).toBe(live.rsi14);
    }
  });

  test("no look-ahead: mutating the FUTURE bars never moves a reading at bar i", () => {
    const base = tapeTarget();
    const mutated = [...base];

    for (let i = 68; i < mutated.length; i++) {
      const c = 80 + ((i * 37) % 61);
      mutated[i] = bar(i, c);
    }
    const a = swingSetupLegsAt(base, 67);
    const b = swingSetupLegsAt(mutated, 67);
    expect(a).toEqual(b);
  });
});

describe("swing-backtest — the trade walk (the detector's own geometry)", () => {
  test("the firing tape fires a PULLBACK_TO_SUPPORT at the last drop bar, with the detector's geometry", () => {
    const bt = backtestSwingSetups("T1", tapeTarget());
    expect(bt).not.toBeNull();
    expect(bt!.trades.length).toBeGreaterThan(0);
    const first = bt!.trades[0]!;
    expect(first.entryIdx).toBe(67);
    expect(first.setup).toBe("PULLBACK_TO_SUPPORT");

    const risk = first.entryPrice - first.stopPrice;
    expect(risk).toBeGreaterThan(0);
    expect(first.targetPrice).toBeCloseTo(first.entryPrice + REWARD_R * risk, 6);

    expect(first.rMultiple).not.toBeNull();
  });

  test("a rally that touches the target first → exitKind target, exit AT the level, R = +2.000", () => {
    const bt = backtestSwingSetups("T1", tapeTarget())!;
    const first = bt.trades[0]!;
    expect(first.exitKind).toBe("target");
    expect(first.exitPrice).toBeCloseTo(first.targetPrice, 6);
    expect(first.rMultiple).toBeCloseTo(REWARD_R, 3);

    expect(first.retNetPct).toBeCloseTo(first.retPct! - RT, 4);
    expect(first.barsHeld).toBeGreaterThan(0);
  });

  test("a crash that touches the stop first → exitKind stop, exit AT the level, R = −1.000", () => {
    const bt = backtestSwingSetups("T2", tapeStop())!;
    const first = bt.trades[0]!;
    expect(first.exitKind).toBe("stop");
    expect(first.exitPrice).toBeCloseTo(first.stopPrice, 6);
    expect(first.rMultiple).toBeCloseTo(-1, 3);
    expect(first.retNetPct).toBeCloseTo(first.retPct! - RT, 4);
  });

  test("the wild bar that spans BOTH barriers → the STOP first (the pessimistic tie-break)", () => {
    const bt = backtestSwingSetups("T3", tapeWildBar())!;
    const first = bt.trades[0]!;
    expect(first.exitKind).toBe("stop");
    expect(first.exitPrice).toBeCloseTo(first.stopPrice, 6);
    expect(first.barsHeld).toBe(1);
  });

  test("no barrier touched in ≈8 sessions → the REVIEW exit at that close", () => {
    const tape = tapeReview();
    const bt = backtestSwingSetups("T4", tape)!;
    const first = bt.trades[0]!;
    expect(first.exitKind).toBe("review");
    expect(first.barsHeld).toBe(SWING_REVIEW_SESSIONS);
    expect(first.exitPrice).toBe(tape[first.entryIdx + SWING_REVIEW_SESSIONS]!.close);
    expect(first.exitDateKey).toBe(tape[first.entryIdx + SWING_REVIEW_SESSIONS]!.dateKey);
  });

  test("the review window past the series end → OPEN: counted, never rated", () => {
    const bt = backtestSwingSetups("T5", tapeOpen())!;
    expect(bt.trades.length).toBeGreaterThan(0);
    const first = bt.trades[0]!;
    expect(first.exitKind).toBe("open");
    expect(first.exitPrice).toBeNull();
    expect(first.exitDateKey).toBeNull();
    expect(first.barsHeld).toBeNull();
    expect(first.retPct).toBeNull();
    expect(first.retNetPct).toBeNull();
    expect(first.rMultiple).toBeNull();

    const all = bt.stats.find((s) => s.group === "ALL")!;
    expect(all.openCount).toBe(bt.trades.filter((t) => t.exitKind === "open").length);
    expect(all.closedCount).toBe(all.n - all.openCount);
  });
});

describe("swing-backtest — the aggregates reconcile with the trade records", () => {
  test("the ALL stats recompute exactly from bt.trades (rates · expectancy · mean bars)", () => {
    for (const tape of [tapeTarget(), tapeStop(), tapeReview(), tapeWildBar()]) {
      const bt = backtestSwingSetups("AGG", tape)!;
      const all = bt.stats.find((s) => s.group === "ALL")!;
      const closed = bt.trades.filter((t) => t.exitKind !== "open");
      expect(all.n).toBe(bt.trades.length);
      expect(all.closedCount).toBe(closed.length);
      const rate = (k: string) => (closed.length === 0 ? null : (closed.filter((t) => t.exitKind === k).length / closed.length) * 100);
      if (closed.length > 0) {
        expect(all.targetRatePct).toBeCloseTo(rate("target")!, 2);
        expect(all.stopRatePct).toBeCloseTo(rate("stop")!, 2);
        expect(all.reviewRatePct).toBeCloseTo(rate("review")!, 2);
        const rMean = closed.reduce((s, t) => s + t.rMultiple!, 0) / closed.length;
        expect(all.expectancyR).toBeCloseTo(rMean, 3);
        for (const [k, got] of [["target", all.meanBarsToTarget], ["stop", all.meanBarsToStop], ["review", all.meanBarsToReview]] as const) {
          const xs = closed.filter((t) => t.exitKind === k).map((t) => t.barsHeld!);
          if (xs.length === 0) expect(got).toBeNull();
          else expect(got).toBeCloseTo(xs.reduce((s, x) => s + x, 0) / xs.length, 2);
        }
      }

      if (closed.length > 0) {
        const netMean = closed.reduce((s, t) => s + t.retPct! - RT, 0) / closed.length;
        expect(all.meanNetRetPct).toBeCloseTo(netMean, 3);
      }
    }
  });

  test("the per-setup-type stats appear only for types that fired, and reconcile", () => {
    const bt = backtestSwingSetups("GRP", tapeTarget())!;
    expect(bt.stats[0]!.group).toBe("ALL");
    const groups = bt.stats.slice(1).map((s) => s.group);
    for (const g of groups) {
      const ts = bt.trades.filter((t) => t.setup === g);
      expect(ts.length).toBeGreaterThan(0);
      expect(bt.stats.find((s) => s.group === g)!.n).toBe(ts.length);
    }
  });
});

describe("swing-backtest — the honest refusals and the zero sample", () => {
  test("fewer than 60 bars → null (the detector's own history floor)", () => {
    const short: SwingBar[] = [];
    let c = 100;
    for (let i = 0; i < 59; i++) {
      short.push(bar(i, c));
      c *= 1.008;
    }
    expect(backtestSwingSetups("SHORT", short)).toBeNull();
  });

  test("ANY non-finite close/high/low → null (garbage in, nothing out)", () => {
    const tape = tapeTarget();
    tape[30] = { ...tape[30]!, close: NaN };
    expect(backtestSwingSetups("NAN1", tape)).toBeNull();
    const tape2 = tapeTarget();
    tape2[30] = { ...tape2[30]!, high: Infinity };
    expect(backtestSwingSetups("NAN2", tape2)).toBeNull();
    const tape3 = tapeTarget();
    tape3[30] = { ...tape3[30]!, low: NaN };
    expect(backtestSwingSetups("NAN3", tape3)).toBeNull();
    expect(backtestSwingSetups("NAN4", tape)).toBeNull();
  });

  test("absent input → null (the never-throw guard)", () => {
    expect(backtestSwingSetups("X", [] as SwingBar[])).toBeNull();
    expect(backtestSwingSetups("", tapeTarget())).toBeNull();
  });

  test("a tape where the rules never fire → the honest zero (no rates, the zero note)", () => {
    const bt = backtestSwingSetups("ZERO", tapeNeverFires())!;
    expect(bt.trades).toHaveLength(0);
    expect(bt.stats).toHaveLength(1);
    const all = bt.stats[0]!;
    expect(all.n).toBe(0);
    expect(all.closedCount).toBe(0);
    expect(all.targetRatePct).toBeNull();
    expect(all.stopRatePct).toBeNull();
    expect(all.expectancyR).toBeNull();
    expect(bt.notes.some((n) => n.includes("no setup fired on this tape"))).toBe(true);
  });

  test("every output carries the cost line and the Rule 9 reading (never advice)", () => {
    const bt = backtestSwingSetups("RULE9", tapeTarget())!;
    expect(bt.roundTripCostPct).toBeCloseTo(RT, 6);
    expect(bt.notes.some((n) => n.includes("never a signal, never advice (Rule 9)"))).toBe(true);
    expect(bt.notes.some((n) => n.includes("net figures are primary"))).toBe(true);
  });
});

describe("backtestSwingSetups — Sankalp Wave 2.1 realistic fills", () => {

  function openBar(i: number, open: number, close: number): SwingBar {
    return {
      dateKey: `2025-${String(Math.floor(i / 28) + 1).padStart(2, "0")}-${String((i % 28) + 1).padStart(2, "0")}`,
      open,
      high: Math.max(open, close) * 1.004,
      low: Math.min(open, close) * 0.996,
      close,
    };
  }

  test("a GAP OPEN below the stop fills at the OPEN — worse than the level, counted as gapStopFills", () => {

    const bars = firingPrefix();
    const entry = bars[bars.length - 1]!.close;
    const gapped = openBar(68, entry * 0.88, entry * 0.86);
    bars.push(gapped);

    let c = entry * 0.86;
    for (let i = 69; i < 78; i++) {
      c *= 0.97;
      bars.push(bar(i, c));
    }
    const res = backtestSwingSetups("GAPTEST", bars);
    expect(res).not.toBeNull();
    const t = res!.trades.find((x) => x.exitKind === "stop");
    expect(t).toBeDefined();
    expect(t!.gapFill).toBe("stop-open");
    expect(t!.exitPrice).toBeCloseTo(entry * 0.88, 10);
    expect(res!.gapStopFills).toBeGreaterThanOrEqual(1);

    expect(t!.rMultiple!).toBeLessThan(-1);
    expect(res!.notes.some((n) => n.includes("stop fill(s) at the OPEN"))).toBe(true);
  });

  test("a GAP OPEN above the target fills at the OPEN — better than the level, counted as gapTargetFills", () => {
    const bars = firingPrefix();
    const entry = bars[bars.length - 1]!.close;

    const gapped = openBar(68, entry * 1.15, entry * 1.14);
    bars.push(gapped);
    let c = entry * 1.14;
    for (let i = 69; i < 78; i++) {
      c *= 1.005;
      bars.push(bar(i, c));
    }
    const res = backtestSwingSetups("GAPTEST2", bars);
    const t = res!.trades.find((x) => x.exitKind === "target");
    expect(t).toBeDefined();
    expect(t!.gapFill).toBe("target-open");
    expect(t!.exitPrice).toBeCloseTo(entry * 1.15, 10);
    expect(res!.gapTargetFills).toBeGreaterThanOrEqual(1);
    expect(t!.rMultiple!).toBeGreaterThan(2);
  });

  test("blind bars (no stored open) keep the LEVEL fill and are counted in blindGapBars — never a synthesized open", () => {

    const res = backtestSwingSetups("BLIND", tapeStop());
    const stops = res!.trades.filter((t) => t.exitKind === "stop");
    expect(stops.length).toBeGreaterThan(0);
    for (const t of stops) {
      expect(t.gapFill).toBeNull();
      expect(t.exitPrice).toBe(t.stopPrice);
    }
    expect(res!.blindGapBars).toBe(stops.length);
    expect(res!.notes.some((n) => n.includes("NO stored open"))).toBe(true);
  });

  test("the impact lane REPLACES the flat slippage — never double-counted", () => {
    const bars = tapeTarget();
    const plain = backtestSwingSetups("IMPT", bars)!;
    const withImpact = backtestSwingSetups("IMPT", bars, { impactPctPerSide: 0.35 })!;
    expect(withImpact.impactPctPerSide).toBe(0.35);

    const t0 = withImpact.trades.find((t) => t.exitKind === "target" && t.retPct != null)!;
    const plain0 = plain.trades.find((t) => t.exitKind === "target" && t.retPct != null && t.entryIdx === t0.entryIdx)!;
    expect(t0.retNetPct!).toBeCloseTo(plain0.retNetPct! - 0.5, 6);

    expect(t0.retPct).toBe(plain0.retPct);

    const junk = backtestSwingSetups("IMPT", bars, { impactPctPerSide: Number.NaN })!;
    expect(junk.impactPctPerSide).toBeNull();
    expect(junk.trades.find((t) => t.exitKind === "target" && t.retPct != null)!.retNetPct!).toBeCloseTo(
      plain.trades.find((t) => t.exitKind === "target" && t.retPct != null)!.retNetPct!,
      10,
    );
  });
});
