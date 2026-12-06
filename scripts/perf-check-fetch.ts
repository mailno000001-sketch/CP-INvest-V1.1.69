import { db } from "../src/lib/db";

const t0 = () => Date.now();
const ms = (n: number) => `${(n / 1000).toFixed(1)}s`;

interface LegResult {
  lane: string;
  leg: string;
  ms: number;
  ok: string;
}

const results: LegResult[] = [];

async function leg<T>(lane: string, name: string, fn: () => Promise<T>): Promise<T> {
  const s = t0();
  try {
    const r = await fn();
    const ok = (r as { ok?: boolean; note?: string }) ?? {};
    const verdict =
      typeof ok.ok === "boolean"
        ? ok.ok
          ? "ok"
          : `degraded: ${String(ok.note ?? "").slice(0, 70)}`
        : "done";
    results.push({ lane, leg: name, ms: t0() - s, ok: verdict });
    return r;
  } catch (e) {
    results.push({ lane, leg: name, ms: t0() - s, ok: `THREW: ${(e as Error).message.slice(0, 70)}` });
    throw e;
  }
}

async function main() {
  console.log("PERF CHECK — the market stage's network legs, lane-parallel (one real pass)\n");

  const nseLane = async () => {
    const surv = await leg("NSE", "surveillance (ASM/GSM)", () => import("../src/lib/market-data/surveillance").then((m) => m.sweepSurveillance()));
    const valuation = await leg("NSE", "NIFTY 50 valuation", () => import("../src/lib/market-data/index-valuation").then((m) => m.sweepIndexValuation()));
    const options = await leg("NSE", "options OI (PCR)", () => import("../src/lib/market-data/options-oi").then((m) => m.sweepOptionsOi("NIFTY")));
    const bhav = await leg("NSE", "bhavcopy delivery", () => import("../src/lib/market-data/bhavcopy-delivery").then((m) => m.backfillBhavcopyDelivery(3)));
    const archive = await leg("NSE", "bhavcopy archive", () => import("../src/lib/market-data/bhavcopy-archive").then((m) => m.backfillBhavcopyArchive(3)));
    const archiveCoverage = await leg("NSE", "bhavcopy H/L coverage", () => import("../src/lib/market-data/bhavcopy-archive").then((m) => m.backfillBhavcopyCoverage()));
    const foBhav = await leg("NSE", "bhavcopy F&O", () => import("../src/lib/market-data/bhavcopy-fo").then((m) => m.backfillBhavcopyFo(3)));
    const slbBhav = await leg("NSE", "bhavcopy SLB", () => import("../src/lib/market-data/bhavcopy-slb").then((m) => m.backfillBhavcopySlb(3)));
    const fnoBanList = await leg("NSE", "F&O ban list", () => import("../src/lib/market-data/fno-ban-list").then((m) => m.syncFnoBanList()));
    const nseShort = await leg("NSE", "short-selling disclosure", () => import("../src/lib/market-data/nse-short-selling").then((m) => m.syncNseShortSelling(3)));
    const sectorIdx = await leg("NSE", "sector-index levels", () => import("../src/lib/market-data/sector-index-levels").then((m) => m.backfillSectorIndexLevels(3)));
    const participantOi = await leg("NSE", "participant-wise OI", () => import("../src/lib/market-data/participant-oi").then((m) => m.backfillParticipantOi(3)));
    const allIndicesValuation = await leg("NSE", "all-indices valuation history", () => import("../src/lib/market-data/index-valuation-history").then((m) => m.sweepAllIndicesValuationHistory()));
    return { surv, valuation, options, bhav, archive, archiveCoverage, foBhav, slbBhav, fnoBanList, nseShort, sectorIdx, participantOi, allIndicesValuation };
  };

  const bseLane = async () => {
    const bseCorpCalendar = await leg("BSE", "corp-action calendar", () => import("../src/lib/market-data/bse-corp-calendar").then((m) => m.syncBseCorpCalendar()));
    const bseBhavcopy = await leg("BSE", "BSE bhavcopy (UDiFF)", () => import("../src/lib/market-data/bse-bhavcopy").then((m) => m.backfillBseBhavcopy(3)));
    const bseDelivery = await leg("BSE", "BSE gross deliverables", () => import("../src/lib/market-data/bse-delivery").then((m) => m.fetchBseGrossDelivery()));
    const bseResults = await leg("BSE", "BSE results filings", () => import("../src/lib/market-data/bse-xbrl-results").then((m) => m.sweepBseResultsFilings()));
    return { bseCorpCalendar, bseBhavcopy, bseDelivery, bseResults };
  };

  const yahooLane = async () => {
    const bench = await leg("Yahoo", "NIFTY 50 benchmark index", () => import("../src/lib/market-data/benchmark-index").then((m) => m.fetchBenchmarkIndex()));
    const goldLeg = await leg("Yahoo", "gold 10y history", () => import("../src/lib/market-data/market-indicators").then((m) => m.backfillGoldHistoryFromYahoo()));
    const broader = await leg("Yahoo", "broader benchmarks (Next50/Mid150/Small250)", () => import("../src/lib/market-data/benchmark-broader").then((m) => m.fetchBroaderBenchmarks()));
    const vix = await leg("Yahoo", "India VIX series", () => import("../src/lib/market-data/market-indicators").then((m) => m.sweepIndiaVix()));
    return { bench, goldLeg, broader, vix };
  };

  const aggregatorLane = async () => {
    const flows = await leg("MC", "FII/DII flows", () => import("../src/lib/market-data/market-flow").then((m) => m.sweepMarketFlows()));
    const gsec = await leg("TE", "10Y G-sec yield", () => import("../src/lib/market-data/market-indicators").then((m) => m.sweepGsecYield()));
    const macro = await leg("TE", "macro series (repo/CPI/Brent/USDINR)", () => import("../src/lib/market-data/market-indicators").then((m) => m.sweepMacroSeries()));
    return { flows, gsec, macro };
  };

  const fredLane = async () => {
    const fredLegs = await leg("FRED", "macro history (Brent/WTI/US10Y/DXY/SPX)", () => import("../src/lib/market-data/market-indicators").then((m) => m.backfillMacroHistoryFromFred()));
    return { fredLegs };
  };

  const fdaLane = async () => {
    const fdaRecalls = await leg("openFDA", "US FDA recalls", () => import("../src/lib/market-data/fda-recalls").then((m) => m.fetchFdaRecalls()));
    const fdaApprovals = await leg("openFDA", "US FDA approvals", () => import("../src/lib/market-data/usfda-approvals").then((m) => m.syncFdaApprovals()));
    return { fdaRecalls, fdaApprovals };
  };

  const ccilLane = async () => {
    const gsecCurve = await leg("CCIL", "G-sec curve (tenor-wise)", () => import("../src/lib/market-data/gsec-curve").then((m) => m.sweepGsecCurve()));
    return { gsecCurve };
  };

  const depositoryLane = async () => {
    const depositoryStats = await leg("CDSL/NSDL", "demat-account statistics", () => import("../src/lib/market-data/depository-stats").then((m) => m.syncDepositoryStats()));
    return { depositoryStats };
  };

  const gstLane = async () => {
    const gstEway = await leg("GST", "e-way-bill statistics", () => import("../src/lib/market-data/gst-eway-stats").then((m) => m.syncGstEwayStats()));
    return { gstEway };
  };

  const officialSeriesLane = async () => {
    const r = await Promise.all([
      leg("Google", "India trending searches", () => import("../src/lib/market-data/google-trends").then((m) => m.syncGoogleTrends())),
      leg("PPAC", "four-metro fuel prices", () => import("../src/lib/market-data/ppac-fuel").then((m) => m.syncPpacFuelPrices())),
      leg("NPCI", "UPI monthly volumes", () => import("../src/lib/market-data/npci-upi").then((m) => m.syncNpciUpi())),
      leg("AMFI", "monthly SIP/net flows", () => import("../src/lib/market-data/amfi-flows").then((m) => m.syncAmfiFlows())),
      leg("IMD", "monsoon rainfall", () => import("../src/lib/market-data/imd-monsoon").then((m) => m.syncImdMonsoon())),
      leg("CEA", "power demand", () => import("../src/lib/market-data/cea-power").then((m) => m.syncCeaPower())),
      leg("TRAI", "telecom subscribers", () => import("../src/lib/market-data/trai-subs").then((m) => m.syncTraiSubs())),
      leg("SIAM", "auto dispatches", () => import("../src/lib/market-data/siam-sales").then((m) => m.syncSiamSales())),
    ]);
    return r;
  };

  const start = t0();
  const laneStarts = new Map<string, number>();
  const wrap = async (name: string, fn: () => Promise<unknown>) => {
    laneStarts.set(name, t0());
    try {
      return await fn();
    } finally {
      console.log(`lane ${name.padEnd(16)} finished in ${ms(t0() - (laneStarts.get(name) ?? t0()))}`);
    }
  };
  await Promise.all([
    wrap("NSE", nseLane),
    wrap("BSE", bseLane),
    wrap("Yahoo", yahooLane),
    wrap("MC/TE", aggregatorLane),
    wrap("FRED", fredLane),
    wrap("openFDA", fdaLane),
    wrap("CCIL", ccilLane),
    wrap("CDSL/NSDL", depositoryLane),
    wrap("GST", gstLane),
    wrap("official-series", officialSeriesLane),
  ]);
  const wall = t0() - start;

  const seqEquivalent = results.reduce((s, r) => s + r.ms, 0);
  console.log("\n---- per-leg results ----");
  for (const r of results.sort((a, b) => b.ms - a.ms)) {
    console.log(`${ms(r.ms).padStart(7)}  [${r.lane.padEnd(9)}] ${r.leg.padEnd(38)} ${r.ok}`);
  }
  console.log("\n---- verdict ----");
  console.log(`legs run:                 ${results.length}`);
  console.log(`sequential-equivalent:    ${ms(seqEquivalent)}  (Σ leg times — the OLD stage's cost shape)`);
  console.log(`actual wall time (lanes): ${ms(wall)}  (the NEW stage's cost shape)`);
  console.log(`speedup:                  ${(seqEquivalent / wall).toFixed(1)}× (per-source politeness unchanged — each lane is sequential inside)`);
}

main()
  .catch((e) => {
    console.error("perf check failed:", e);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
