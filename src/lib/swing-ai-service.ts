import { db } from "@/lib/db";
import { istDateKey } from "@/lib/engine/order-tracking";
import {
  minerviniTrendTemplate,
  vcpDetect,
  minerviniPostBreakoutMonitor,
  minerviniFundamentalLegs,
  type MinerviniFundamentals,
  type PatternBar,
} from "@/lib/engine/swing-patterns";
import {
  minerviniStageAnalysis,
  minerviniFiftyTwoWeekProximity,
  minerviniSellRuleChecklist,
} from "@/lib/engine/swing-minervini-rules";
import type { SwingAiInput } from "@/lib/engine/swing-ai-engine";
import { automatedSwingSignalForTicker } from "@/lib/swing-automated-signal";

export interface SwingAiInputBundle {
  input: SwingAiInput;
  deterministic: {
    trendTemplate: { score: number; maxScore: number; passed: boolean | null };
    stage: { stage: number | null; label: string; buyable: boolean | null; transitionPassed: boolean | null; note: string | null };
    proximity: { tier: string; pctBelow52wHigh: number | null; note: string | null };
    vcp: { detected: boolean; pivot: number | null };
    postBreakout: { verdict: string | null; barsSinceBreakout: number | null; note: string | null };
    sellRules: { verdict: string; warnings: string[]; note: string | null };
    fundamentalLegs: ReturnType<typeof minerviniFundamentalLegs>;
  };
  patternBars: PatternBar[];
}

export async function buildSwingAiInputForTicker(tickerRaw: string): Promise<SwingAiInputBundle | { error: string; status: number }> {
  const ticker = tickerRaw.trim().toUpperCase();
  if (ticker.length === 0) {
    return { error: "ticker query param required (letters/digits, max 20 chars)", status: 400 };
  }
  if (!/^[A-Z0-9&.-]{1,20}$/.test(ticker)) {
    return { error: "ticker query param invalid (letters/digits, max 20 chars)", status: 400 };
  }
  const company = await db.company.findFirst({
    where: { ticker },
    select: { ticker: true, name: true },
  });
  if (company == null) {
    return { error: `no stored company row for ticker ${ticker}`, status: 404 };
  }

  const barRows = await db.stockPricePoint.findMany({
    where: { ticker },
    orderBy: { dateKey: "asc" },
    select: { dateKey: true, open: true, high: true, low: true, close: true, volume: true },
    take: 2000,
  });
  if (barRows.length < 60) {
    return {
      error: `only ${barRows.length} stored price rows for ${ticker} — the deterministic Minervini reads need ≥ 60 bars; nothing is guessed`,
      status: 422,
    };
  }

  const patternBars: PatternBar[] = barRows
    .filter((b) => b.close != null && b.close > 0)
    .map((b) => ({
      dateKey: b.dateKey,
      o: (b.open ?? b.close) as number,
      h: (b.high ?? b.close) as number,
      l: (b.low ?? b.close) as number,
      c: b.close as number,
      v: b.volume == null ? 0 : Number(b.volume),
    }));

  const niftyRows = await db.sectorIndexPoint.findMany({
    where: { indexKey: "nifty-50" },
    orderBy: { dateKey: "asc" },
    select: { dateKey: true, close: true },
    take: 500,
  });
  const benchByDate = new Map(niftyRows.map((r) => [r.dateKey, r.close]));
  const rsLine: number[] | null = (() => {
    const out: number[] = [];
    for (const b of patternBars.slice(-45)) {
      const bench = benchByDate.get(b.dateKey);
      if (bench != null && bench > 0 && b.c > 0) out.push(b.c / bench);
    }
    return out.length >= 20 ? out : null;
  })();

  const tt = minerviniTrendTemplate(patternBars, rsLine ?? undefined, null);
  const vcp = vcpDetect(patternBars);
  const mpm = minerviniPostBreakoutMonitor(patternBars, vcp.pivot, null);
  const stage = minerviniStageAnalysis(patternBars);
  const proximity = minerviniFiftyTwoWeekProximity(patternBars);
  const sellRules = minerviniSellRuleChecklist(patternBars);

  const cutoffYear = new Date().getUTCFullYear() - 5;
  const fyRows = await db.financialYear.findMany({
    where: { company: { ticker }, year: { gte: cutoffYear } },
    select: { year: true, eps: true, revenue: true, grossProfit: true },
    orderBy: { year: "asc" },
  });
  let fundamentals: MinerviniFundamentals | null = null;
  if (fyRows.length >= 2) {
    const cagr = (now: number | null, prev: number | null): number | null =>
      now != null && prev != null && prev > 0 && now > 0 ? (Math.pow(now / prev, 1 / 3) - 1) * 100 : null;
    const latest = fyRows[fyRows.length - 1] ?? null;
    if (latest != null) {
      const prev3 = fyRows.find((r) => r.year === latest.year - 3) ?? null;
      const gm = (r: (typeof fyRows)[number]): number | null =>
        r.grossProfit != null && r.revenue != null && r.revenue > 0 ? (r.grossProfit / r.revenue) * 100 : null;
      const gmNow = gm(latest);
      const gmPrev = prev3 != null ? gm(prev3) : null;
      fundamentals = {
        epsCagr3y: cagr(latest.eps ?? null, prev3?.eps ?? null),
        revenueCagr3y: cagr(latest.revenue ?? null, prev3?.revenue ?? null),
        grossMarginTrendPp: gmNow != null && gmPrev != null ? gmNow - gmPrev : null,
      };
    }
  }
  const fundLegs = minerviniFundamentalLegs(fundamentals);

  let pctAbove52wLow: number | null = null;
  {
    const win = patternBars.slice(-250);
    if (win.length >= 100) {
      let low52 = Infinity;
      for (const b of win) if (b.l < low52) low52 = b.l;
      const price = patternBars[patternBars.length - 1] ?? null;
      if (price != null && low52 > 0 && low52 !== Infinity) pctAbove52wLow = Number((((price.c - low52) / low52) * 100).toFixed(1));
    }
  }

  const deterministicNotes = [
    `Trend Template: ${tt.score}/${tt.maxScore} criteria pass — ${tt.passed === true ? "PASSED" : tt.passed === false ? "FAILED" : "WITHHELD (abstentions)"}`,
    `Stage analysis: ${stage.label}`,
    `52-week proximity: ${proximity.tier}${proximity.pctBelow52wHigh != null ? ` (${proximity.pctBelow52wHigh}% below the high)` : ""}`,
    `VCP: ${vcp.detected ? "detected" : "not detected"}`,
    `Post-breakout monitor: ${mpm.verdict ?? "NO BREAKOUT"}`,
    `Sell-rule checklist: ${sellRules.verdict}`,
    `Fundamental legs: ${fundLegs.measurable} measurable, ${fundLegs.passed} passed`,
  ];

  const automatedSignal = await automatedSwingSignalForTicker(
    ticker,
    patternBars.map((b) => ({ dateKey: b.dateKey, high: b.h, low: b.l, close: b.c, open: b.o, volume: b.v })),
    db,
  );

  const input: SwingAiInput = {
    ticker,
    companyName: company.name,
    asOfKey: patternBars[patternBars.length - 1]?.dateKey ?? istDateKey(Date.now()),
    lastClose: patternBars[patternBars.length - 1]?.c ?? null,
    pctFrom52wHigh: proximity.pctBelow52wHigh,
    pctAbove52wLow,
    deterministicNotes,
    fundamentalsNote:
      fundamentals != null
        ? `EPS 3-yr CAGR ${fundamentals.epsCagr3y != null ? fundamentals.epsCagr3y.toFixed(1) + "%" : "n/a"} · revenue 3-yr CAGR ${fundamentals.revenueCagr3y != null ? fundamentals.revenueCagr3y.toFixed(1) + "%" : "n/a"} · gross-margin trend ${fundamentals.grossMarginTrendPp != null ? fundamentals.grossMarginTrendPp.toFixed(1) + "pp" : "n/a"}`
        : null,
    automatedSignal,
  };

  return {
    input,
    deterministic: {
      trendTemplate: { score: tt.score, maxScore: tt.maxScore, passed: tt.passed },
      stage: { stage: stage.stage, label: stage.label, buyable: stage.buyable, transitionPassed: stage.transitionPassed, note: stage.note },
      proximity: { tier: proximity.tier, pctBelow52wHigh: proximity.pctBelow52wHigh, note: proximity.note },
      vcp: { detected: vcp.detected, pivot: vcp.pivot },
      postBreakout: { verdict: mpm.verdict, barsSinceBreakout: mpm.barsSinceBreakout, note: mpm.note },
      sellRules: { verdict: sellRules.verdict, warnings: sellRules.warnings, note: sellRules.note },
      fundamentalLegs: fundLegs,
    },
    patternBars,
  };
}
