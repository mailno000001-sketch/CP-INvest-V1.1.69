import { describe, expect, test } from "bun:test";
import {
  assessMarketRegime,
  FLOW_STRONG_CR,
  FLOW_MID_CR,
  GSEC_MOVE_PP,
  TILT_CLAMP,
  BRENT_MOVE_PCT,
  USDINR_MOVE_PCT,
  REPO_MOVE_PP,

  TILT_VIX_ELEVATED,
  TILT_VIX_PANIC,
  TILT_BREADTH_FROZEN,
  TILT_BREADTH_WEAK,
  TILT_BREADTH_BROAD,
  TILT_DELIVERY,
  PCR_PUT_HEAVY,
  PCR_CALL_HEAVY,
  TILT_PCR_PUT_HEAVY,
  TILT_PCR_CALL_HEAVY,

  TILT_PARTICIPANT_OI,
  TILT_FUTURES_BASIS,
  FUTURES_BASIS_PREMIUM_PCT,
  FUTURES_BASIS_DISCOUNT_PCT,
  CPI_TOLERANCE_PCT,
  TILT_CRUDE,
  TILT_USDINR,
  TILT_REPO,
  SPX_MOVE_PCT,
  TILT_SPX_RISKOFF,
  TILT_SPX_RISKON,
  CURVE_STEEP_PP,
  CURVE_FLAT_PP,
  TILT_CURVE_STEEP,
  TILT_CURVE_FLAT,
  type MarketFlowRow,
  type IndicatorRow,
} from "@/lib/engine/market-regime";

const d = (n: number): string => new Date(Date.parse("2026-09-19T00:00:00Z") - n * 86_400_000).toISOString().slice(0, 10);

const flatDays = (n: number, fii: number, dii: number): MarketFlowRow[] =>
  Array.from({ length: n }, (_, i) => ({ dateKey: d(n - 1 - i), fiiNetCr: fii, diiNetCr: dii }));

const yieldDays = (n: number, first: number, last: number): IndicatorRow[] =>
  Array.from({ length: n }, (_, i) => ({ dateKey: d(n - 1 - i), value: i === n - 1 ? last : first }));

describe("market-regime — FII/DII flows + 10Y G-sec yield", () => {
  test("30-day window with known sums: exact ₹ totals, verdicts and tilt (hand-computed)", () => {

    const flows = flatDays(30, -600, 700);
    flows[29] = { dateKey: d(0), fiiNetCr: -840, diiNetCr: 750 };
    const gsec = yieldDays(30, 6.52, 6.84);
    const r = assessMarketRegime(flows, gsec);
    expect(r.windowDays).toBe(30);
    expect(r.flowDays).toBe(30);
    expect(r.fiiNetWindowCr).toBe(-18240);
    expect(r.diiNetWindowCr).toBe(21050);
    expect(r.combinedNetWindowCr).toBe(2810);
    expect(r.fiiVerdict).toBe("STRONG SELLING");
    expect(r.diiVerdict).toBe("STRONG BUYING");
    expect(r.fiiStreakDays).toBe(-30);
    expect(r.diiStreakDays).toBe(30);
    expect(r.gsecYieldPct).toBe(6.84);
    expect(r.gsecYieldChangePct).toBeCloseTo(0.32, 10);
    expect(r.gsecVerdict).toBe("RISING (rate headwind)");
    expect(r.regimeTiltPct).toBe(-1.5);
    expect(r.verdict).toBe(
      "FIIs sold ₹18,240 cr over 30 days; DIIs absorbed ₹21,050 cr over 30 days; 10Y G-sec yield 6.84% rising +0.32pp over the window — cautious regime (tilt −1.5%)."
    );
    expect(r.notes).toEqual([]);
    expect(r.why).toContain("15,000");
    expect(r.why).toContain("±1.5");
  });

  test("streak computation: last 4 same-sign days ⇒ ±4 (sign break before that)", () => {
    const flows: MarketFlowRow[] = [
      { dateKey: d(4), fiiNetCr: -500, diiNetCr: 100 },
      { dateKey: d(3), fiiNetCr: 200, diiNetCr: -100 },
      { dateKey: d(2), fiiNetCr: 300, diiNetCr: -200 },
      { dateKey: d(1), fiiNetCr: 400, diiNetCr: -300 },
      { dateKey: d(0), fiiNetCr: 500, diiNetCr: -400 },
    ];
    const r = assessMarketRegime(flows, []);
    expect(r.fiiStreakDays).toBe(4);
    expect(r.diiStreakDays).toBe(-4);

    expect(r.fiiVerdict).toBe("NEUTRAL");
    expect(r.diiVerdict).toBe("NEUTRAL");
    expect(r.regimeTiltPct).toBe(0);

    const one = assessMarketRegime([{ dateKey: d(0), fiiNetCr: 500, diiNetCr: null }], []);
    expect(one.fiiStreakDays).toBeNull();
    expect(one.diiStreakDays).toBeNull();
    expect(one.diiVerdict).toBe("NO DATA");
  });

  test("rising yield ⇒ RISING (rate headwind) with −0.75 tilt; boundaries at ±0.25pp", () => {
    const r = assessMarketRegime([], yieldDays(30, 6.5, 6.9));
    expect(r.gsecVerdict).toBe("RISING (rate headwind)");
    expect(r.regimeTiltPct).toBe(-0.75);
    expect(r.gsecYieldChangePct).toBeCloseTo(0.4, 10);
    const fall = assessMarketRegime([], yieldDays(30, 6.5, 6.25));
    expect(fall.gsecVerdict).toBe("FALLING (rate tailwind)");
    expect(fall.regimeTiltPct).toBe(0.75);
    const flat = assessMarketRegime([], yieldDays(30, 6.5, 6.6));
    expect(flat.gsecVerdict).toBe("FLAT");
    expect(flat.regimeTiltPct).toBe(0);
    const edge = assessMarketRegime([], yieldDays(30, 6.5, 6.75));
    expect(edge.gsecVerdict).toBe("RISING (rate headwind)");
  });

  test("empty inputs ⇒ NO DATA everywhere, tilt 0, honest notes (never a guessed neutral)", () => {
    const r = assessMarketRegime([], []);
    expect(r.fiiVerdict).toBe("NO DATA");
    expect(r.diiVerdict).toBe("NO DATA");
    expect(r.gsecVerdict).toBe("NO DATA");
    expect(r.regimeTiltPct).toBe(0);
    expect(r.flowDays).toBeNull();
    expect(r.fiiNetWindowCr).toBeNull();
    expect(r.diiNetWindowCr).toBeNull();
    expect(r.combinedNetWindowCr).toBeNull();
    expect(r.fiiStreakDays).toBeNull();
    expect(r.diiStreakDays).toBeNull();
    expect(r.gsecYieldPct).toBeNull();
    expect(r.gsecYieldChangePct).toBeNull();
    expect(r.notes).toEqual([
      "FII/DII flow history is empty — flow legs absent.",
      "G-sec yield not tracked yet — rate leg absent.",
    ]);
    expect(r.verdict).toContain("not available");
    expect(r.verdict).toContain("not tracked");
  });

  test("null-row handling: a null FII day counts as a day but joins no sum and no streak", () => {
    const flows: MarketFlowRow[] = [
      { dateKey: d(4), fiiNetCr: 1000, diiNetCr: null },
      { dateKey: d(3), fiiNetCr: null, diiNetCr: null },
      { dateKey: d(2), fiiNetCr: 2000, diiNetCr: null },
      { dateKey: d(1), fiiNetCr: 3000, diiNetCr: null },
      { dateKey: d(0), fiiNetCr: 4000, diiNetCr: null },
    ];
    const r = assessMarketRegime(flows, []);
    expect(r.flowDays).toBe(5);
    expect(r.fiiNetWindowCr).toBe(10000);
    expect(r.fiiStreakDays).toBe(4);
    expect(r.fiiVerdict).toBe("BUYING");
    expect(r.diiVerdict).toBe("NO DATA");
    expect(r.diiNetWindowCr).toBeNull();
    expect(r.combinedNetWindowCr).toBeNull();
    expect(r.notes.some((n) => n.includes("carry no FII figure"))).toBe(true);
    expect(r.notes.some((n) => n.includes("carry no DII figure"))).toBe(true);
  });

  test("window shorter than 30 days ⇒ the honesty note fires with the first history date", () => {
    const r = assessMarketRegime(flatDays(10, -100, 100), []);
    expect(r.flowDays).toBe(10);
    expect(r.windowDays).toBe(30);
    expect(r.notes[0]).toBe("FII/DII history starts 2026-09-10 — window shorter than 30 days.");
    expect(r.fiiNetWindowCr).toBe(-1000);
  });

  test("tilt clamping: extreme inputs land exactly at ±3 (FII + DII strong + rate tailwind/headwind)", () => {
    const up = assessMarketRegime(flatDays(30, 600, 600), yieldDays(30, 7.0, 6.5));

    expect(up.regimeTiltPct).toBe(3);
    const down = assessMarketRegime(flatDays(30, -600, -600), yieldDays(30, 6.5, 7.5));
    expect(down.regimeTiltPct).toBe(-3);
    expect(down.fiiVerdict).toBe("STRONG SELLING");
    expect(down.diiVerdict).toBe("STRONG SELLING");
    expect(down.gsecVerdict).toBe("RISING (rate headwind)");
  });

  test("flow verdict thresholds: 15,000 / 5,000 ₹ cr boundaries are inclusive", () => {

    expect(assessMarketRegime(flatDays(30, 500, 0), []).fiiVerdict).toBe("STRONG BUYING");

    expect(assessMarketRegime(flatDays(30, 500 / 3, 0), []).fiiVerdict).toBe("BUYING");

    expect(assessMarketRegime(flatDays(30, 4999 / 30, 0), []).fiiVerdict).toBe("NEUTRAL");

    expect(assessMarketRegime(flatDays(30, -500, 0), []).fiiVerdict).toBe("STRONG SELLING");

    expect(assessMarketRegime(flatDays(30, -200, 0), []).fiiVerdict).toBe("SELLING");
  });

  test("sanitise: unsorted rows accepted, same-day duplicate LAST-WINS, invalid dateKeys dropped", () => {
    const r = assessMarketRegime(
      [
        { dateKey: d(0), fiiNetCr: -999, diiNetCr: 0 },
        { dateKey: d(2), fiiNetCr: 100, diiNetCr: 0 },
        { dateKey: d(1), fiiNetCr: 100, diiNetCr: 0 },
        { dateKey: d(2), fiiNetCr: 200, diiNetCr: 0 },
        { dateKey: "garbage", fiiNetCr: 5000, diiNetCr: 0 },
      ],
      []
    );
    expect(r.flowDays).toBe(3);
    expect(r.fiiNetWindowCr).toBe(-699);
  });

  test("windowDays option respected (custom 5-day window excludes older rows)", () => {

    const r = assessMarketRegime(flatDays(10, 100, 0), [], { windowDays: 5 });
    expect(r.windowDays).toBe(5);
    expect(r.flowDays).toBe(5);
    expect(r.fiiNetWindowCr).toBe(500);
    expect(r.notes.some((n) => n.includes("window shorter"))).toBe(false);

    const short = assessMarketRegime(flatDays(3, 100, 0), [], { windowDays: 5 });
    expect(short.flowDays).toBe(3);
    expect(short.fiiNetWindowCr).toBe(300);
    expect(short.notes.some((n) => n === "FII/DII history starts 2026-09-17 — window shorter than 5 days.")).toBe(true);
  });

  test("G-sec with < 2 in-window observations: latest known, change null, NO DATA direction + note", () => {
    const r = assessMarketRegime([], [{ dateKey: d(0), value: 6.8 }]);
    expect(r.gsecYieldPct).toBe(6.8);
    expect(r.gsecYieldChangePct).toBeNull();
    expect(r.gsecVerdict).toBe("NO DATA");
    expect(r.regimeTiltPct).toBe(0);
    expect(r.notes.some((n) => n.startsWith("G-sec yield has only 1 observation"))).toBe(true);
  });

  test("G-sec window is anchored at the yield series' own latest date (per-series honesty)", () => {

    const gsec = yieldDays(60, 6.5, 7.0);
    const r = assessMarketRegime([], gsec);
    expect(r.gsecYieldChangePct).toBeCloseTo(0.5, 10);
    expect(r.gsecVerdict).toBe("RISING (rate headwind)");
  });

  test("constants stay pinned (a change is a decision, never an accident)", () => {
    expect(FLOW_STRONG_CR).toBe(15000);
    expect(FLOW_MID_CR).toBe(5000);
    expect(GSEC_MOVE_PP).toBe(0.25);
    expect(TILT_CLAMP).toBe(3);
  });
});

describe("market-regime — macro legs (Task 25-d / P7)", () => {

  const series = (n: number, first: number, last: number): IndicatorRow[] =>
    Array.from({ length: n }, (_, i) => ({ dateKey: d(n - 1 - i), value: i === n - 1 ? last : first }));

  test("legacy calls stay byte-identical: no macro param ⇒ no macroSummary key, unchanged verdict", () => {
    const flows = flatDays(30, -600, 700);
    const gsec = yieldDays(30, 6.52, 6.84);
    const legacy = assessMarketRegime(flows, gsec);
    expect("macroSummary" in legacy).toBe(false);
    expect(legacy.regimeTiltPct).toBe(-1.5);
    expect(legacy.verdict).toBe(
      "FIIs sold ₹18,000 cr over 30 days; DIIs absorbed ₹21,000 cr over 30 days; 10Y G-sec yield 6.84% rising +0.32pp over the window — cautious regime (tilt −1.5%)."
    );

    const empty = assessMarketRegime(flows, gsec, undefined, {});
    expect(empty.regimeTiltPct).toBe(-1.5);
    expect(empty.macroSummary!.map((m) => m.verdict)).toEqual(["NO DATA", "NO DATA", "NO DATA", "NO DATA"]);
    expect(empty.macroSummary!.map((m) => m.tiltPct)).toEqual([0, 0, 0, 0]);
    expect(empty.verdict.endsWith("Macro legs not tracked yet.")).toBe(true);
  });

  test("Brent 30d Δ%: ≥ +10% RISING HEADWIND −0.5 · ≤ −10% FALLING TAILWIND +0.5 · between FLAT", () => {
    const up = assessMarketRegime([], [], undefined, { brentCrude: series(30, 100, 110.5) });
    const upLeg = up.macroSummary!.find((m) => m.series === "BRENT_CRUDE")!;
    expect(upLeg.verdict).toBe("RISING HEADWIND");
    expect(upLeg.tiltPct).toBe(-0.5);
    expect(upLeg.changeOverWindow).toBeCloseTo(10.5, 10);
    expect(up.regimeTiltPct).toBe(-0.5);
    const down = assessMarketRegime([], [], undefined, { brentCrude: series(30, 100, 89.5) });
    expect(down.macroSummary!.find((m) => m.series === "BRENT_CRUDE")!.verdict).toBe("FALLING TAILWIND");
    expect(down.regimeTiltPct).toBe(0.5);
    const flat = assessMarketRegime([], [], undefined, { brentCrude: series(30, 100, 108) });
    const flatLeg = flat.macroSummary!.find((m) => m.series === "BRENT_CRUDE")!;
    expect(flatLeg.verdict).toBe("FLAT");
    expect(flatLeg.tiltPct).toBe(0);

    const edge = assessMarketRegime([], [], undefined, { brentCrude: series(30, 100, 110) });
    expect(edge.macroSummary!.find((m) => m.series === "BRENT_CRUDE")!.verdict).toBe("RISING HEADWIND");
  });

  test("USD/INR 30d Δ%: ≥ +2% (rupee weakness) −0.5 · ≤ −2% (strength) +0.5 · between FLAT", () => {
    const weak = assessMarketRegime([], [], undefined, { usdInr: series(30, 95, 97.5) });
    const weakLeg = weak.macroSummary!.find((m) => m.series === "USDINR")!;
    expect(weakLeg.verdict).toBe("RISING (rupee weakness — headwind)");
    expect(weakLeg.tiltPct).toBe(-0.5);
    expect(weak.regimeTiltPct).toBe(-0.5);
    const strong = assessMarketRegime([], [], undefined, { usdInr: series(30, 95, 92.7) });
    expect(strong.macroSummary!.find((m) => m.series === "USDINR")!.verdict).toBe("FALLING (rupee strength — tailwind)");
    expect(strong.regimeTiltPct).toBe(0.5);
    const flat = assessMarketRegime([], [], undefined, { usdInr: series(30, 95, 96.5) });
    expect(flat.macroSummary!.find((m) => m.series === "USDINR")!.verdict).toBe("FLAT");

    const edge = assessMarketRegime([], [], undefined, { usdInr: series(30, 95, 93.1) });
    expect(edge.macroSummary!.find((m) => m.series === "USDINR")!.verdict).toBe("FALLING (rupee strength — tailwind)");
  });

  test("repo 30d Δ: hike ⇒ CYCLE TIGHTENING −0.25 · cut ⇒ EASING +0.25 · < 0.05pp on hold", () => {
    const hike = assessMarketRegime([], [], undefined, { repoRate: series(30, 5.25, 5.5) });
    const hikeLeg = hike.macroSummary!.find((m) => m.series === "REPO_RATE")!;
    expect(hikeLeg.verdict).toBe("CYCLE TIGHTENING (hike)");
    expect(hikeLeg.tiltPct).toBe(-0.25);
    expect(hikeLeg.changeOverWindow).toBeCloseTo(0.25, 10);
    expect(hike.regimeTiltPct).toBe(-0.25);
    const cut = assessMarketRegime([], [], undefined, { repoRate: series(30, 5.5, 5.25) });
    expect(cut.macroSummary!.find((m) => m.series === "REPO_RATE")!.verdict).toBe("EASING (cut)");
    expect(cut.regimeTiltPct).toBe(0.25);
    const hold = assessMarketRegime([], [], undefined, { repoRate: series(30, 5.5, 5.51) });
    const holdLeg = hold.macroSummary!.find((m) => m.series === "REPO_RATE")!;
    expect(holdLeg.verdict).toBe("FLAT (on hold)");
    expect(holdLeg.tiltPct).toBe(0);
  });

  test("CPI level ≥ 6% ⇒ ABOVE RBI TOLERANCE BAND, informational note, NO tilt", () => {
    const hot = assessMarketRegime([], [], undefined, { cpiYoy: series(30, 6.3, 6.4) });
    const hotLeg = hot.macroSummary!.find((m) => m.series === "CPI_YOY")!;
    expect(hotLeg.verdict).toBe("ABOVE RBI TOLERANCE BAND");
    expect(hotLeg.tiltPct).toBe(0);
    expect(hotLeg.note).toContain("above the RBI 2–6% tolerance band");
    expect(hotLeg.note).toContain("no tilt");
    expect(hot.regimeTiltPct).toBe(0);
    const cool = assessMarketRegime([], [], undefined, { cpiYoy: series(30, 5.8, 5.9) });
    const coolLeg = cool.macroSummary!.find((m) => m.series === "CPI_YOY")!;
    expect(coolLeg.verdict).toBe("WITHIN BAND");
    expect(coolLeg.tiltPct).toBe(0);
    expect(coolLeg.note).toBeNull();
    expect(cool.regimeTiltPct).toBe(0);
  });

  test("macro legs join the bounded tilt: extreme inputs still clamp at ±3", () => {

    const up = assessMarketRegime(flatDays(30, 600, 600), yieldDays(30, 6.5, 6.55), undefined, {
      brentCrude: series(30, 100, 85),
      usdInr: series(30, 95, 92),
      repoRate: series(30, 5.5, 5.25),
    });
    expect(up.regimeTiltPct).toBe(3);

    const down = assessMarketRegime(flatDays(30, -600, -600), yieldDays(30, 6.5, 7.5), undefined, {
      brentCrude: series(30, 100, 115),
      usdInr: series(30, 95, 98),
      repoRate: series(30, 5.25, 5.5),
    });
    expect(down.regimeTiltPct).toBe(-3);
  });

  test("partial macro: supplied legs compute, absent legs read NO DATA (never a guessed value)", () => {
    const r = assessMarketRegime([], [], undefined, { brentCrude: series(30, 100, 110) });
    const bySeries = new Map(r.macroSummary!.map((m) => [m.series, m]));
    expect(bySeries.get("BRENT_CRUDE")!.verdict).toBe("RISING HEADWIND");
    expect(bySeries.get("REPO_RATE")!.latest).toBeNull();
    expect(bySeries.get("REPO_RATE")!.verdict).toBe("NO DATA");
    expect(bySeries.get("CPI_YOY")!.latest).toBeNull();
    expect(bySeries.get("USDINR")!.latest).toBeNull();
    expect(r.regimeTiltPct).toBe(-0.5);

    expect(r.macroSummary!.map((m) => m.series)).toEqual(["REPO_RATE", "CPI_YOY", "BRENT_CRUDE", "USDINR"]);
  });

  test("a macro series with < 2 in-window observations ⇒ change null, NO DATA (never extrapolated)", () => {
    const one = assessMarketRegime([], [], undefined, { repoRate: [{ dateKey: d(0), value: 5.5 }] });
    const leg = one.macroSummary!.find((m) => m.series === "REPO_RATE")!;
    expect(leg.latest).toBe(5.5);
    expect(leg.changeOverWindow).toBeNull();
    expect(leg.verdict).toBe("NO DATA");
    expect(leg.tiltPct).toBe(0);

    const two = assessMarketRegime([], [], undefined, {
      repoRate: [
        { dateKey: d(29), value: 5.25 },
        { dateKey: d(0), value: 5.5 },
      ],
    });
    expect(two.macroSummary!.find((m) => m.series === "REPO_RATE")!.verdict).toBe("CYCLE TIGHTENING (hike)");
  });

  test("the one-line verdict gains the macro clause only when macro data exists", () => {
    const r = assessMarketRegime([], [], undefined, {
      brentCrude: series(30, 100, 110),
      cpiYoy: series(30, 6.2, 6.4),
    });
    expect(r.verdict).toContain("Macro:");
    expect(r.verdict).toContain("Brent +10% → rising headwind");
    expect(r.verdict).toContain("CPI +0.2pp → above rbi tolerance band");
    expect(r.verdict).not.toContain("repo");

    expect(r.why).toContain("Brent 30d Δ% ≥ +10% −0.5");
    expect(r.why).toContain("CPI level ≥ 6%");
  });

  test("macro constants stay pinned", () => {
    expect(BRENT_MOVE_PCT).toBe(10);
    expect(USDINR_MOVE_PCT).toBe(2);
    expect(REPO_MOVE_PP).toBe(0.05);
    expect(CPI_TOLERANCE_PCT).toBe(6);
    expect(TILT_CRUDE).toBe(0.5);
    expect(TILT_USDINR).toBe(0.5);
    expect(TILT_REPO).toBe(0.25);
  });
});

describe("assessMarketRegime — the froth leg (v4.26.0 10-f, C3)", () => {
  const flows = flatDays(30, -600, 700);
  const gsec = yieldDays(30, 6.52, 6.84);

  test("a FROTHY gauge (tilt −3) cools the regime by 3, clamped at −3, with the note", () => {
    const base = assessMarketRegime(flows, gsec);
    const froth = assessMarketRegime(flows, gsec, undefined, undefined, {
      score: 87, label: "FROTHY", drivers: ["Breadth: …"], regimeTiltPct: -3,
    });
    expect(froth.regimeTiltPct).toBe(Math.max(-3, base.regimeTiltPct - 3));

    expect(froth.notes.join(" ")).toContain("cools the regime tilt by up to 3%/yr");
    expect(froth.notes.join(" ")).not.toContain("by −3%/yr");
    expect(froth.notes.join(" ")).toContain("froth");
  });

  test("a QUIET gauge (tilt 0) changes nothing — a quiet market is not a headwind", () => {
    const base = assessMarketRegime(flows, gsec);
    const quiet = assessMarketRegime(flows, gsec, undefined, undefined, {
      score: 24, label: "QUIET", drivers: [], regimeTiltPct: 0,
    });
    expect(quiet.regimeTiltPct).toBe(base.regimeTiltPct);
  });

  test("absent froth → the legacy result, byte-identical", () => {
    expect(assessMarketRegime(flows, gsec, undefined, undefined, null)).toEqual(assessMarketRegime(flows, gsec));
  });

  test("the froth leg can only COOL — a bull regime with froth never gets hotter", () => {
    const base = assessMarketRegime(flows, gsec);
    const cooled = assessMarketRegime(flows, gsec, undefined, undefined, {
      score: 63, label: "WARM", drivers: [], regimeTiltPct: -1,
    });
    expect(cooled.regimeTiltPct).toBeLessThanOrEqual(base.regimeTiltPct);
  });
});

describe("assessMarketRegime — the SPX + 2s10s curve legs (W1 plan 4.6)", () => {

  const series = (n: number, first: number, last: number): IndicatorRow[] =>
    Array.from({ length: n }, (_, i) => ({ dateKey: d(n - 1 - i), value: i === n - 1 ? last : first }));

  test("byte-compat: absent spx/gsec2y ⇒ no SPX/curve rows, the 4-leg summary unchanged", () => {
    const fourLeg = assessMarketRegime([], [], undefined, { brentCrude: series(30, 100, 110) });
    expect(fourLeg.macroSummary!.map((m) => m.series)).toEqual(["REPO_RATE", "CPI_YOY", "BRENT_CRUDE", "USDINR"]);
    expect(fourLeg.macroSummary!.some((m) => m.series === "SPX" || m.series === "GSEC_2S10S")).toBe(false);
    expect(fourLeg.regimeTiltPct).toBe(-0.5);
  });

  test("SPX RISK-OFF (30d ≤ −5%) ⇒ −0.5; RISK-ON (≥ +5%) ⇒ +0.25 (half the weight — the EM asymmetry)", () => {
    const off = assessMarketRegime([], [], undefined, { spx: series(30, 6000, 5500) });
    const offLeg = off.macroSummary!.find((m) => m.series === "SPX")!;
    expect(offLeg.verdict).toBe("GLOBAL RISK-OFF (selling)");
    expect(offLeg.tiltPct).toBe(-TILT_SPX_RISKOFF);
    expect(off.regimeTiltPct).toBe(-TILT_SPX_RISKOFF);
    const on = assessMarketRegime([], [], undefined, { spx: series(30, 5500, 6000) });
    const onLeg = on.macroSummary!.find((m) => m.series === "SPX")!;
    expect(onLeg.verdict).toBe("GLOBAL RISK-ON (buying)");
    expect(onLeg.tiltPct).toBe(TILT_SPX_RISKON);
    expect(on.regimeTiltPct).toBe(TILT_SPX_RISKON);
    expect(TILT_SPX_RISKOFF).toBe(2 * TILT_SPX_RISKON);

    const flat = assessMarketRegime([], [], undefined, { spx: series(30, 5800, 5900) });
    expect(flat.macroSummary!.find((m) => m.series === "SPX")!.verdict).toBe("FLAT");
    expect(flat.regimeTiltPct).toBe(0);

    const edge = assessMarketRegime([], [], undefined, { spx: series(30, 6000, 5700) });
    expect(edge.macroSummary!.find((m) => m.series === "SPX")!.verdict).toBe("GLOBAL RISK-OFF (selling)");
  });

  test("the 2s10s curve: STEEP (≥ +1.0pp) +0.25 / FLAT-INVERTED (≤ +0.25pp) −0.5 / mid-zone NORMAL 0", () => {

    const steep = assessMarketRegime([], yieldDays(30, 7.0, 7.0), undefined, { gsec2y: series(30, 5.8, 5.8) });
    const steepLeg = steep.macroSummary!.find((m) => m.series === "GSEC_2S10S")!;
    expect(steepLeg.verdict).toBe("STEEP (bank-NIM tailwind)");
    expect(steepLeg.tiltPct).toBe(TILT_CURVE_STEEP);
    expect(steepLeg.latest).toBeCloseTo(1.2, 9);

    const flatCurve = assessMarketRegime([], yieldDays(30, 6.6, 6.6), undefined, { gsec2y: series(30, 6.5, 6.5) });
    const flatLeg = flatCurve.macroSummary!.find((m) => m.series === "GSEC_2S10S")!;
    expect(flatLeg.verdict).toBe("FLAT/INVERTED (bank-NIM stress)");
    expect(flatLeg.tiltPct).toBe(-TILT_CURVE_FLAT);

    const normal = assessMarketRegime([], yieldDays(30, 7.0, 7.0), undefined, { gsec2y: series(30, 6.3, 6.3) });
    const normalLeg = normal.macroSummary!.find((m) => m.series === "GSEC_2S10S")!;
    expect(normalLeg.verdict).toBe("NORMAL");
    expect(normalLeg.tiltPct).toBe(0);

    expect(TILT_CURVE_FLAT).toBe(2 * TILT_CURVE_STEEP);

    const inverted = assessMarketRegime([], yieldDays(30, 6.4, 6.4), undefined, { gsec2y: series(30, 6.5, 6.5) });
    expect(inverted.macroSummary!.find((m) => m.series === "GSEC_2S10S")!.verdict).toBe("FLAT/INVERTED (bank-NIM stress)");
  });

  test("the curve leg is honest-absent: either yield missing ⇒ NO DATA with the named note, never a guessed spread", () => {

    const no10 = assessMarketRegime([], [], undefined, { gsec2y: series(30, 6.5, 6.5) });
    const no10Leg = no10.macroSummary!.find((m) => m.series === "GSEC_2S10S")!;
    expect(no10Leg.verdict).toBe("NO DATA");
    expect(no10Leg.latest).toBeNull();
    expect(no10Leg.tiltPct).toBe(0);
    expect(no10Leg.note).toContain("no stored 10Y leg yet");

    const no2 = assessMarketRegime([], yieldDays(30, 7.0, 7.0), undefined, {});
    expect(no2.macroSummary!.some((m) => m.series === "GSEC_2S10S")).toBe(false);

    const empty2 = assessMarketRegime([], yieldDays(30, 7.0, 7.0), undefined, { gsec2y: [] });
    const empty2Leg = empty2.macroSummary!.find((m) => m.series === "GSEC_2S10S")!;
    expect(empty2Leg.verdict).toBe("NO DATA");
    expect(empty2Leg.note).toContain("no stored 2Y leg yet");
  });

  test("the new legs join the bounded sum: SPX risk-off + flat curve + Brent headwind clamp at −3", () => {
    const r = assessMarketRegime(flatDays(30, -600, -600), yieldDays(30, 6.5, 7.5), undefined, {
      brentCrude: series(30, 100, 115),
      spx: series(30, 6000, 5400),
      gsec2y: series(30, 6.55, 6.55),
    });

    expect(r.regimeTiltPct).toBe(-3);
    const flat = assessMarketRegime(flatDays(30, -600, -600), yieldDays(30, 6.5, 7.5), undefined, {
      spx: series(30, 6000, 5400),
      gsec2y: series(30, 7.35, 7.35),
    });

    expect(flat.regimeTiltPct).toBe(-3);
  });

  test("the one-liner gains the SPX/curve clauses only when the legs exist", () => {
    const r = assessMarketRegime([], yieldDays(30, 7.0, 7.0), undefined, {
      spx: series(30, 6000, 5500),
      gsec2y: series(30, 5.8, 5.8),
    });
    expect(r.verdict).toContain("S&P 500");
    expect(r.verdict).toContain("global risk-off (selling)");
    expect(r.verdict).toContain("2s10s curve → steep (bank-nim tailwind)");
  });

  test("the W1 macro constants stay pinned", () => {
    expect(SPX_MOVE_PCT).toBe(5);
    expect(TILT_SPX_RISKOFF).toBe(0.5);
    expect(TILT_SPX_RISKON).toBe(0.25);
    expect(CURVE_STEEP_PP).toBe(1.0);
    expect(CURVE_FLAT_PP).toBe(0.25);
    expect(TILT_CURVE_STEEP).toBe(0.25);
    expect(TILT_CURVE_FLAT).toBe(0.5);
  });
});

describe("assessMarketRegime — the v2 extra legs (W3.4, pinned with Wave L1)", () => {
  const empty = assessMarketRegime([], [], undefined, undefined, null, null);
  const vix = (zone: string) => ({ latestPct: 14.2, percentilePct: 88, zone });
  const breadth = (zone: string) => ({ compositePct: zone === "FROZEN" ? 8 : 72, zone, universeCount: 1800, asOfKey: d(0) });
  const delivery = (p: number) => ({ universeMedianPercentilePct: p, asOfKey: d(0) });

  test("the VIX leg: ELEVATED cools −0.5, PANIC cools −1.0, and the provenance note names the variance-drag channel", () => {
    const elev = assessMarketRegime([], [], undefined, undefined, null, { vix: vix("ELEVATED") });
    expect(elev.regimeTiltPct).toBe(-TILT_VIX_ELEVATED);
    const panic = assessMarketRegime([], [], undefined, undefined, null, { vix: vix("PANIC") });
    expect(panic.regimeTiltPct).toBe(-TILT_VIX_PANIC);
    expect(TILT_VIX_PANIC).toBe(2 * TILT_VIX_ELEVATED);
    expect(panic.notes.join(" ")).toContain("variance-drag channel");

    const thin = assessMarketRegime([], [], undefined, undefined, null, { vix: { latestPct: 14.2, percentilePct: null, zone: null } });
    expect(thin.regimeTiltPct).toBe(0);
    expect(thin.notes.join(" ")).toContain("stays unsaid");
  });

  test("the breadth leg: FROZEN −1.0 · WEAK −0.5 · BROAD +0.5 · EUPHORIC 0 (euphoria's cooling is the froth gauge's job)", () => {
    expect(assessMarketRegime([], [], undefined, undefined, null, { breadth: breadth("FROZEN") }).regimeTiltPct).toBe(-TILT_BREADTH_FROZEN);
    expect(assessMarketRegime([], [], undefined, undefined, null, { breadth: breadth("WEAK") }).regimeTiltPct).toBe(-TILT_BREADTH_WEAK);
    expect(assessMarketRegime([], [], undefined, undefined, null, { breadth: breadth("BROAD") }).regimeTiltPct).toBe(TILT_BREADTH_BROAD);
    expect(assessMarketRegime([], [], undefined, undefined, null, { breadth: breadth("EUPHORIC") }).regimeTiltPct).toBe(0);
  });

  test("the delivery leg: percentile ≥ 75 +0.25 · ≤ 25 −0.25 · mid 0 · null percentile unsaid", () => {
    expect(assessMarketRegime([], [], undefined, undefined, null, { delivery: delivery(80) }).regimeTiltPct).toBe(TILT_DELIVERY);
    expect(assessMarketRegime([], [], undefined, undefined, null, { delivery: delivery(20) }).regimeTiltPct).toBe(-TILT_DELIVERY);
    expect(assessMarketRegime([], [], undefined, undefined, null, { delivery: delivery(50) }).regimeTiltPct).toBe(0);
    const nullP = assessMarketRegime([], [], undefined, undefined, null, { delivery: { universeMedianPercentilePct: null, asOfKey: d(0) } });
    expect(nullP.regimeTiltPct).toBe(0);
    expect(nullP.notes.join(" ")).toContain("stays unsaid");
  });

  test("the three legs fold into the SAME bounded sum (hand: ELEVATED −0.5 + BROAD +0.5 + delivery 80 +0.25 = +0.25)", () => {
    const r = assessMarketRegime([], [], undefined, undefined, null, {
      vix: vix("ELEVATED"),
      breadth: breadth("BROAD"),
      delivery: delivery(80),
    });
    expect(r.regimeTiltPct).toBeCloseTo(-TILT_VIX_ELEVATED + TILT_BREADTH_BROAD + TILT_DELIVERY, 9);
  });

  test("absent extra (undefined vs null) ⇒ the legacy result, byte-identical", () => {
    expect(assessMarketRegime([], [], undefined, undefined, null, null)).toEqual(empty);
  });
});

describe("assessMarketRegime — the options PCR leg (Wave L1, owner's 2026-10-28 order)", () => {
  const asOfKey = "2026-10-27";
  const leg = (latest: number | null) => ({ latest, asOfKey });

  test("byte-identity: an absent or null optionsPcr leg changes NOTHING (the W3.4 contract); a supplied-but-null reading adds only the unsaid note", () => {
    const withVix = { vix: { latestPct: 14.2, percentilePct: 88, zone: "ELEVATED" as const } };
    const pre = assessMarketRegime([], [], undefined, undefined, null, withVix);

    expect(assessMarketRegime([], [], undefined, undefined, null, { ...withVix, optionsPcr: null })).toEqual(pre);

    for (const r of [
      pre,
      assessMarketRegime([], [], undefined, undefined, null, { ...withVix, optionsPcr: null }),
    ]) {
      expect(r.why).not.toContain("options PCR leg");
      expect(r.notes.join(" ")).not.toContain("NIFTY options PCR");
    }

    const unsaid = assessMarketRegime([], [], undefined, undefined, null, { ...withVix, optionsPcr: leg(null) });
    expect(unsaid.regimeTiltPct).toBe(pre.regimeTiltPct);
    expect(unsaid.notes.join(" ")).toContain("NIFTY options PCR tracked but with no stored reading yet");
    expect(unsaid.why).toContain("options PCR leg (Wave L1");
  });

  test("the tilt vectors, hand-derived from the constants: 1.63 ⇒ +0.25 · 0.58 ⇒ −0.25 · 1.02 ⇒ 0 · boundaries 1.5 and 0.7 fire", () => {

    const zero = assessMarketRegime([], [], undefined, undefined, null, { optionsPcr: leg(1.02) });
    expect(zero.regimeTiltPct).toBe(0);
    expect(zero.notes.join(" ")).toContain("balanced positioning");
    expect(zero.notes.join(" ")).toContain("no tilt change");
    expect(assessMarketRegime([], [], undefined, undefined, null, { optionsPcr: leg(1.63) }).regimeTiltPct).toBe(TILT_PCR_PUT_HEAVY);
    expect(assessMarketRegime([], [], undefined, undefined, null, { optionsPcr: leg(0.58) }).regimeTiltPct).toBe(-TILT_PCR_CALL_HEAVY);

    expect(assessMarketRegime([], [], undefined, undefined, null, { optionsPcr: leg(1.5) }).regimeTiltPct).toBe(TILT_PCR_PUT_HEAVY);
    expect(assessMarketRegime([], [], undefined, undefined, null, { optionsPcr: leg(0.7) }).regimeTiltPct).toBe(-TILT_PCR_CALL_HEAVY);

    expect(TILT_PCR_PUT_HEAVY).toBe(TILT_VIX_ELEVATED / 2);
    expect(TILT_PCR_CALL_HEAVY).toBe(TILT_PCR_PUT_HEAVY);
  });

  test("the provenance note labels the read + the asOf date (index-level, never per-instrument F&O)", () => {
    const hot = assessMarketRegime([], [], undefined, undefined, null, { optionsPcr: leg(1.63) });
    expect(hot.notes.join(" ")).toContain("NIFTY options PCR 1.63");
    expect(hot.notes.join(" ")).toContain(asOfKey);
    expect(hot.notes.join(" ")).toContain("put-heavy extreme");
    expect(hot.notes.join(" ")).toContain("never per-instrument F&O");
    const cold = assessMarketRegime([], [], undefined, undefined, null, { optionsPcr: leg(0.58) });
    expect(cold.notes.join(" ")).toContain("call-heavy froth");
  });

  test("the leg folds into the bounded sum: a floor-clamped bearish window (−3) lifts to −2.75 under the put-heavy read", () => {

    const flows = flatDays(30, -4000, -4000);
    const gsec = yieldDays(30, 6.5, 7.0);
    const base = assessMarketRegime(flows, gsec, undefined, undefined, null, null);
    expect(base.regimeTiltPct).toBe(-3);
    const lifted = assessMarketRegime(flows, gsec, undefined, undefined, null, { optionsPcr: leg(1.63) });

    expect(lifted.regimeTiltPct).toBe(-2.75);

    const cooled = assessMarketRegime(flows, gsec, undefined, undefined, null, { optionsPcr: leg(0.58) });
    expect(cooled.regimeTiltPct).toBe(-3);
  });

  test("the why gains the PCR methodology clause ONLY when the leg is supplied", () => {
    const withLeg = assessMarketRegime([], [], undefined, undefined, null, { optionsPcr: leg(1.63) });
    expect(withLeg.why).toContain("options PCR leg (Wave L1");
    expect(withLeg.why).toContain(`PCR ≥ ${PCR_PUT_HEAVY} put-heavy extreme +${TILT_PCR_PUT_HEAVY}`);
    expect(withLeg.why).toContain(`≤ ${PCR_CALL_HEAVY} call-heavy froth −${TILT_PCR_CALL_HEAVY}`);

    const without = assessMarketRegime([], [], undefined, undefined, null, { vix: { latestPct: 14.2, percentilePct: 88, zone: "ELEVATED" } });
    expect(without.why).not.toContain("options PCR leg");
  });
});

describe("assessMarketRegime — the FII futures positioning leg (participant-OI wiring fix)", () => {
  const asOfKey = "2026-11-12";
  const leg = (fiiFuturesNetChange5dContracts: number | null) => ({ fiiFuturesNetChange5dContracts, asOfKey });

  test("byte-identity: an absent or null participantOi leg changes NOTHING; a supplied-but-null change adds only the unsaid note", () => {
    const withVix = { vix: { latestPct: 14.2, percentilePct: 88, zone: "ELEVATED" as const } };
    const pre = assessMarketRegime([], [], undefined, undefined, null, withVix);
    expect(assessMarketRegime([], [], undefined, undefined, null, { ...withVix, participantOi: null })).toEqual(pre);
    for (const r of [pre, assessMarketRegime([], [], undefined, undefined, null, { ...withVix, participantOi: null })]) {
      expect(r.why).not.toContain("FII futures positioning leg");
      expect(r.notes.join(" ")).not.toContain("FII index-futures positioning");
    }
    const unsaid = assessMarketRegime([], [], undefined, undefined, null, { ...withVix, participantOi: leg(null) });
    expect(unsaid.regimeTiltPct).toBe(pre.regimeTiltPct);
    expect(unsaid.notes.join(" ")).toContain("FII futures positioning tracked but without a measurable 5-session change");
    expect(unsaid.why).toContain("FII futures positioning leg (2026-11-13 wiring fix");
  });

  test("the tilt vectors, hand-derived: +22,000 ⇒ +0.25 · −18,500 ⇒ −0.25 · +9,000 ⇒ 0 · the ±15,000 boundaries fire inclusively", () => {
    const zero = assessMarketRegime([], [], undefined, undefined, null, { participantOi: leg(9000) });
    expect(zero.regimeTiltPct).toBe(0);
    expect(zero.notes.join(" ")).toContain("inside the ±15,000 contract band");
    expect(assessMarketRegime([], [], undefined, undefined, null, { participantOi: leg(22000) }).regimeTiltPct).toBe(TILT_PARTICIPANT_OI);
    expect(assessMarketRegime([], [], undefined, undefined, null, { participantOi: leg(-18500) }).regimeTiltPct).toBe(-TILT_PARTICIPANT_OI);

    expect(assessMarketRegime([], [], undefined, undefined, null, { participantOi: leg(15000) }).regimeTiltPct).toBe(TILT_PARTICIPANT_OI);
    expect(assessMarketRegime([], [], undefined, undefined, null, { participantOi: leg(-15000) }).regimeTiltPct).toBe(-TILT_PARTICIPANT_OI);

    expect(TILT_PARTICIPANT_OI).toBe(TILT_DELIVERY);
  });

  test("the provenance note labels the contract change + the asOf date (market-wide, ₹ columns unstored)", () => {
    const hot = assessMarketRegime([], [], undefined, undefined, null, { participantOi: leg(22000) });
    expect(hot.notes.join(" ")).toContain("+22,000 net contracts");
    expect(hot.notes.join(" ")).toContain(asOfKey);
    expect(hot.notes.join(" ")).toContain("supportive leverage");
    expect(hot.notes.join(" ")).toContain("₹ columns stay unstored");
    const cold = assessMarketRegime([], [], undefined, undefined, null, { participantOi: leg(-18500) });
    expect(cold.notes.join(" ")).toContain("distribution pressure");
  });

  test("the leg folds into the bounded sum: a floor-clamped bearish window (−3) lifts to −2.75 under a net-long buildup", () => {
    const flows = flatDays(30, -4000, -4000);
    const gsec = yieldDays(30, 6.5, 7.0);
    expect(assessMarketRegime(flows, gsec, undefined, undefined, null, null).regimeTiltPct).toBe(-3);
    const lifted = assessMarketRegime(flows, gsec, undefined, undefined, null, { participantOi: leg(22000) });
    expect(lifted.regimeTiltPct).toBe(-2.75);
    const cooled = assessMarketRegime(flows, gsec, undefined, undefined, null, { participantOi: leg(-18500) });
    expect(cooled.regimeTiltPct).toBe(-3);
  });
});

describe("assessMarketRegime — the near-month futures basis leg (wiring fix, owner exception (a))", () => {
  const asOfKey = "2026-11-12";
  const leg = (nearMonthBasisPct: number | null) => ({ nearMonthBasisPct, asOfKey });

  test("byte-identity: an absent or null futuresBasis leg changes NOTHING; a supplied-but-null basis adds only the unsaid note", () => {
    const withVix = { vix: { latestPct: 14.2, percentilePct: 88, zone: "ELEVATED" as const } };
    const pre = assessMarketRegime([], [], undefined, undefined, null, withVix);
    expect(assessMarketRegime([], [], undefined, undefined, null, { ...withVix, futuresBasis: null })).toEqual(pre);
    const unsaid = assessMarketRegime([], [], undefined, undefined, null, { ...withVix, futuresBasis: leg(null) });
    expect(unsaid.regimeTiltPct).toBe(pre.regimeTiltPct);
    expect(unsaid.notes.join(" ")).toContain("Near-month futures basis tracked but without a stored reading");
    expect(unsaid.why).toContain("Near-month futures basis leg (2026-11-13 wiring fix");
  });

  test("BOTH extremes cool (a basis extreme is stress in either direction): +0.42% ⇒ −0.25 · −0.19% ⇒ −0.25 · +0.12% ⇒ 0 · boundaries fire inclusively", () => {
    expect(assessMarketRegime([], [], undefined, undefined, null, { futuresBasis: leg(0.42) }).regimeTiltPct).toBe(-TILT_FUTURES_BASIS);
    expect(assessMarketRegime([], [], undefined, undefined, null, { futuresBasis: leg(-0.19) }).regimeTiltPct).toBe(-TILT_FUTURES_BASIS);
    const normal = assessMarketRegime([], [], undefined, undefined, null, { futuresBasis: leg(0.12) });
    expect(normal.regimeTiltPct).toBe(0);
    expect(normal.notes.join(" ")).toContain("inside the normal carry band");

    expect(assessMarketRegime([], [], undefined, undefined, null, { futuresBasis: leg(FUTURES_BASIS_PREMIUM_PCT) }).regimeTiltPct).toBe(-TILT_FUTURES_BASIS);
    expect(assessMarketRegime([], [], undefined, undefined, null, { futuresBasis: leg(FUTURES_BASIS_DISCOUNT_PCT) }).regimeTiltPct).toBe(-TILT_FUTURES_BASIS);
    expect(TILT_FUTURES_BASIS).toBe(TILT_DELIVERY);
  });

  test("the provenance note labels the basis + asOf date + the cooling read's direction", () => {
    const hot = assessMarketRegime([], [], undefined, undefined, null, { futuresBasis: leg(0.42) });
    expect(hot.notes.join(" ")).toContain("+0.42%");
    expect(hot.notes.join(" ")).toContain(asOfKey);
    expect(hot.notes.join(" ")).toContain("overheated premium");
    const hedged = assessMarketRegime([], [], undefined, undefined, null, { futuresBasis: leg(-0.19) });
    expect(hedged.notes.join(" ")).toContain("hedging pressure");
    expect(hedged.notes.join(" ")).toContain("owner's exception (a)");
  });

  test("stacking: the F&O research legs sum — a distribution read (−0.25) plus an overheated basis (−0.25) cools a neutral tape to −0.5", () => {
    const both = assessMarketRegime([], [], undefined, undefined, null, {
      participantOi: { fiiFuturesNetChange5dContracts: -18500, asOfKey },
      futuresBasis: { nearMonthBasisPct: 0.42, asOfKey },
    });
    expect(both.regimeTiltPct).toBe(-0.5);
    expect(both.notes.join(" ")).toContain("FII index-futures positioning");
    expect(both.notes.join(" ")).toContain("Near-month NIFTY futures basis");
  });
});
