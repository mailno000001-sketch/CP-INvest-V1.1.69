export interface GoalProfileView {
  id: string;
  label: string;
  startCapital: number;
  startYearKey: string | null;
  monthlySip: number;
  stepUpPct: number;
  horizonYears: number;
  targetCorpus: number;
  assumedCagrPct: number;
  volPct: number;
  sleeveCorePct: number;
  sleeveSatellitePct: number;
  constitutionJson: string;
  note: string | null;

  cashNow: number;
  taxSlabPct: number;
}

export interface RungView {
  index: number;
  amount: number;
  amountCr: number;
  medianYearsToRung: number | null;
  probByHorizonPct: number | null;
}

export interface GlidePoint {
  year: number;
  p50: number;
  p10: number;
  p90: number;
  invested: number;
}

export interface GoalStateView {
  asOfKey: string;
  profile: GoalProfileView;
  yearsElapsed: number;
  yearsRemaining: number;
  sipNow: number;
  investedPlanned: number;
  valuation: {
    corpus: number | null;
    invested: number | null;
    dividends: number | null;
    valuedHoldings: number;
    unvaluedHoldings: number;
    holdingsTotal: number;
    portfoliosCount: number;

    cashNow: number;
    corpusWithCash: number | null;
  };
  xirrOverallPct: number | null;
  xirr1yPct: number | null;
  xirr3yPct: number | null;
  xirrMethod: string;

  triCagrOverallPct: number | null;
  triCagr3yPct: number | null;
  xirrExcessOverallPct: number | null;
  xirrExcess3yPct: number | null;
  benchmarkMethod: string;
  requiredCagrNowPct: number | null;
  requiredLumpsumPacePct: number | null;
  pathPercentile: number | null;
  glidePath: GlidePoint[];
  rungs: RungView[];
  pGoalPct: number | null;

  pGoalPrimaryPct: number | null;
  pGoalPrimaryBasis: "REGIME_WALK" | "STATIC_LOGNORMAL";
  pGoalPrimaryNote: string;

  truthPack: TruthPackView;
  yearsToRung1AtXirr: number | null;
  phase: string;
  phaseLabel: string;
  sleeve: { phase: string; phaseLabel: string; satellitePct: number; corePct: number };
  contributionSharePct: number | null;
  growthSharePct: number | null;
  levers: {
    requiredCagrNowPct: number | null;
    sipNowForAssumed: number | null;
    sipPerCagrPoint: number | null;
    cagrPointsPer5Years: number | null;
    corpusAtHorizon: number | null;
    corpusIfMinus2: number | null;
    corpusIfPlus2: number | null;
  };
  alertFlags: string[];
  snapshotPersisted: boolean;
}

export interface TruthPackView {
  errorBars: {
    pBasePct: number | null;
    pOptimisticPct: number | null;
    pMedianPct: number | null;
    pPessimisticPct: number | null;
    q10Pp: number | null;
    q50Pp: number | null;
    q90Pp: number | null;
    n: number;
    usable: boolean;
    note: string;
  };
  simulation: {
    horizonYears: number;
    asOfKey: string | null;
    rows: Array<{ portfolioName: string; goalProbPct: number | null; goalProbWithSipPct: number | null; p50CagrPct: number | null }>;
    method: string;
    note: string;
  } | null;
  inflation: { cpiLatestPct: number | null; cpiAsOfKey: string | null; realTargetCorpusTodayRs: number | null; realAssumedCagrPct: number | null; note: string };
  tax: { ltcgPct: number; regimeLabel: string; corpusGrossRs: number | null; corpusNetRs: number | null; taxPaidRs: number | null; pacePct: number | null; pGoalAfterTaxPct: number | null; note: string };
  baseRates: {
    requiredPacePct: number | null;
    triMeasuredCagrPct: number | null;
    triWindowYears: number | null;
    literature: Array<{ label: string; cagrPct: number; note: string }>;

    achievableIr: { ir: number | null; shrunkIc: number | null; breadthPerYear: number | null; edgePct: number | null; note: string };
    note: string;
  };
  measuredInputs: { assumedCagrPct: number | null; volPct: number | null; method: string };

  engineExpected: {
    stocksPct: number | null;
    stocksCoveredPct: number | null;
    fundsPct: number | null;
    fundsCount: number;
    blendedPct: number | null;
    divergencePp: number | null;
    note: string;
  } | null;

  regimeWalk: {
    pGoalPct: number;
    p10Corpus: number;
    p50Corpus: number;
    p90Corpus: number;
    occupancyPct: { BULL: number; SIDEWAYS: number; BEAR: number };
    paths: number;
    note: string;
  } | null;
  phaseBlended: { satellitePacePct: number; corePacePct: number; corePaceSource: string; corpusAtHorizonRs: number | null; equivalentPacePct: number | null; realizedAveragePacePct: number | null; pGoalBlendedPct: number | null; note: string } | null;
}

export interface RegimeSnapshotView {
  asOfKey: string;
  vix: { latestPct: number | null; latestDateKey: string | null; observations: number; percentilePct: number | null; zone: string | null; note: string };
  breadth: {
    asOfKey: string;
    universeCount: number;
    advancing: number;
    declining: number;
    pctAbove50Dma: number | null;
    pctAbove200Dma: number | null;
    newHighs52w: number;
    newLows52w: number;
    compositePct: number | null;
    zone: string;
    source: string;
  } | null;
  delivery: {
    asOfKey: string | null;
    universeCount: number;
    universeMedianPercentilePct: number | null;
    medianDeliveryPct: number | null;
    notable: Array<{ ticker: string; deliveryPct: number | null; percentilePct: number | null; verdict: string | null; note: string }>;
    note: string;
  };
  regime: {
    regimeTiltPct: number;
    verdict: string;
    why: string;
    notes: string[];
    fiiVerdict: string;
    diiVerdict: string;
    gsecVerdict: string;
    gsecYieldPct: number | null;
    macroSummary: Array<{ series: string; verdict: string }> | null;
  } | null;
  deploy: {
    usable: boolean;
    reason: string | null;
    bias: string;
    trancheCount: number;
    tranches: Array<{ n: number; weekOffset: number; pctOfAmount: number; rationale: string }>;
    policyNote: string;
  };
  seasonality: {
    months: Array<{ month: number; observations: number; meanPct: number | null; significant: boolean; label: string }>;
    significantCount: number;
    note: string;
    monthlyObservations: number;
  } | null;

  indexEarnings: {
    eps: number | null;
    epsYoYPct: number | null;
    earningsYieldPct: number | null;
    gsec10yPct: number | null;
    excessYieldPct: number | null;
    verdict: string | null;
    epsTrend: string | null;
    alignedBars: number;
    droppedPairs: number;
    note: string;
  } | null;

  macroEvent: {
    next: { kind: string; dateKey: string; daysAway: number; label: string } | null;
    upcoming: Array<{ kind: string; dateKey: string; daysAway: number; label: string }>;
    note: string;
  };
  note: string;
}

export interface SurvivalView {
  asOfKey: string;
  governor: {
    market: { peak: number; current: number; currentDdPct: number; maxDdPct: number } | null;
    seriesPoints: number;
    ladder: Array<{ drawdownPct: number; recoveryPct: number; yearsAt12: number; yearsAt18: number; yearsAt24: number }>;
    constitutionTrim: { atPct: number; trimToExposurePct: number } | null;
    note: string;
  };
  allocation: {
    usable: boolean;
    reason: string | null;
    corpusValue: number | null;
    rows: Array<{
      ticker: string;
      sleeve: string;
      currentPct: number | null;
      inverseVolPct: number | null;
      correlationHaircutPct: number;
      advCapPct: number | null;
      unifiedBandPct: number | null;
      rebalanceDeltaRupees: number | null;
      flags: string[];
    }>;
    notes: string[];
    sleeveProxyNote?: string;
  };
  guardrails: {
    warnings: Array<{ kind: string; severity: string; message: string }>;
    evaluatedRules: string[];
    note: string;
    cashNote: string;
  };
  tax: {
    fyLabel: string;
    lotsCount: number;
    longTermLots: number;
    unvaluedLots: number;
    unrealizedLongTermGainRupees: number;
    harvest: {
      usable: boolean;
      reason: string | null;
      exemptionRupees: number;
      steps: Array<{ ticker: string; realizedGainRupees: number }>;
      realizedGainRupees: number;
      taxSavedRupees: number;
      roundTripCostRupees: number;
      netSavingRupees: number;
      notes: string[];
    };
  };
  tradeCost: {
    sipMonthly: number | null;
    breakdown: { buyCostRupees: number; buyRatePct: number; roundTripRatePct: number; roundTripCostRupees: number } | null;
    roundTripRatePct: number;
    note: string;
  };
  note: string;
}

export interface DiaryView {
  monthKey: string;
  persisted: boolean;
  generatedAtKey: string;
  review: { lines: string[]; note: string } | null;
  goal: {
    corpus: number | null;
    invested: number | null;
    requiredCagrNowPct: number | null;
    pathPercentile: number | null;
    pGoalPct: number | null;

    pGoalPrimaryPct?: number | null;
    pGoalPrimaryBasis?: "REGIME_WALK" | "STATIC_LOGNORMAL";
    xirrOverallPct: number | null;
    xirrExcess3yPct: number | null;
    phaseLabel: string | null;
    alertFlags: string[];
  } | null;
  evidence: {
    rows: Array<{ category: string; pillar: string | null; n: number; ic: number | null; qValue: number | null; significant: boolean }>;
    testedCount: number;
    significantCount: number;
    autopsy: { note: string } | null;
    note: string;
  } | null;
  challenge: { attempts: number; lastLogLine: string | null; note: string } | null;
  note: string;
}

export interface TruthArchiveView {
  generatedAtKey: string;
  archive: {
    status: { rows: number; dayCount: number; symbolCount: number; firstDay: string | null; lastDay: string | null; note: string };
    era: { era: string; label: string; preArchiveNote: string };
  };
  delisted: {
    ledger: { counts: { STILL_TRACKED: number; NOT_TRACKED_BY_TERMINAL: number; VANISHED_FROM_EXCHANGE: number }; note: string };
    vanished: Array<{ symbol: string; lastSeenKey: string; firstSeenKey: string; why: string }>;
    note: string;
  };
  pit: {
    freezeCount: number;
    firstFreezeKey: string | null;
    latestFreezeKey: string | null;
    attrition: { firstCount: number; latestCount: number; disappearedCount: number; disappearedSharePct: number | null; note: string } | null;
    note: string;
  };
  portfolio: {
    months: number;
    returnsLinked: number;
    returnsSkipped: number;
    metrics: {
      n: number;
      totalReturnPct: number | null;
      cagrPct: number | null;
      volPct: number | null;
      sharpe: number | null;
      sortino: number | null;
      maxDrawdownPct: number | null;
      calmar: number | null;
      note: string;
    } | null;
    triMetrics: {
      n: number;
      cagrPct: number | null;
      volPct: number | null;
      sharpe: number | null;
      sortino: number | null;
      maxDrawdownPct: number | null;
      calmar: number | null;
    } | null;
    sharedMonths: number;
    note: string;
  };
  gapStrip: Array<{ label: string; years: number; priceCagrPct: number | null; triCagrPct: number | null; gapPp: number | null; note: string }>;
  note: string;
}

export interface HistoryRow {
  asOfKey: string;
  corpus: number | null;
  requiredPacePct: number;
  pathPercentile: number | null;
  xirrOverallPct: number | null;
  xirr1yPct: number | null;
  xirr3yPct: number | null;
  triCagr3yPct: number | null;
  xirrExcess3yPct: number | null;
  xirrExcessOverallPct: number | null;
  phase: string;
}

export interface ChangeLogRow {
  id: string;
  field: string;
  oldValue: string | null;
  newValue: string;
  reason: string | null;
  createdAt: string;
}

export interface BrainCardLineDto {
  kind: "STOCK" | "FUND";
  symbol: string;
  name: string;
  sleeve: "CORE" | "SATELLITE" | "SWING";
  weightPct: number;
  amountRs: number | null;
  expectedCagrPct: number | null;
  intervalLowPct: number | null;
  intervalHighPct: number | null;
  surfaceNote: string;
  optimizerNotes: string[];
}

export interface BrainCardDto {
  asOfKey: string;
  trancheRs: number | null;
  trancheMultiplier: number;
  trancheBand: string;
  trancheNote: string;
  lines: BrainCardLineDto[];
  blendedCagrPct: number | null;
  cashPct: number;
  refused: Array<{ symbol: string; why: string }>;
  swingBoard: Array<{
    symbol: string;
    trend: string;
    rsi14: number | null;
    setup: string;
    quality: string;
    entryLow: number | null;
    entryHigh: number | null;
    stop: number | null;
    target: number | null;
    notes: string[];

    weeklyConfluence?: { label: string; note: string } | null;
  }>;

  marketGate?: {
    niftyClose: number | null;
    dma200: number | null;
    distTo200DmaPct: number | null;
    below200Dma: boolean | null;
    hmmState: string | null;
    breadthZone: string | null;
    breadthCompositePct: number | null;
    breadthAsOfKey: string | null;
    note: string;
  } | null;

  marketContext?: string[];

  swingHeat?: {
    candidatesCount: number;
    publishedCount: number;
    naiveHeatPct: number | null;
    avgPairwiseRho: number | null;
    effectiveHeatPct: number | null;
    capPct: number;
    trimmed: boolean;
    note: string;
  } | null;

  sectorRotation?: {
    asOfKey: string | null;
    reads: Array<{ indexKey: string; label: string; rs1m: number | null; rs3m: number | null }>;
    top3: Array<{ indexKey: string; label: string; rs1m: number | null; rs3m: number | null }>;
    bottom3: Array<{ indexKey: string; label: string; rs1m: number | null; rs3m: number | null }>;
    abstained: Array<{ indexKey: string; label: string; why: string }>;
    niftyReturn1mPct: number | null;
    niftyReturn3mPct: number | null;
    note: string;
  } | null;
  trailOpen: number;
  trailGraded: number;
  gaps: string[];
  note: string;
  trail: { open: number; graded: number; avgExcess12mPp: number | null; n12m: number };
  error?: string;
}

export interface ExitSignalItemDto {
  kind: "HOLDING" | "WATCHLIST";
  ticker: string;
  name: string;
  signal: string;
  conviction: string;
  holdHorizonMonths: number | null;
  reasons: string[];
  plainEnglish: string;
}

export interface ExitSignalsDto {
  items: ExitSignalItemDto[];
  counts: { holdings: number; watchlist: number; bySignal: Record<string, number> };
  disclaimer: string;
  error?: string;
}

export interface Regime3StateDto {
  label: "bull" | "sideways" | "bear";
  meanAnnualizedPct: number | null;
  volAnnualizedPct: number | null;
  sharePct: number | null;
}

export interface Regime3Dto {
  ok: boolean;
  note?: string;
  states?: Regime3StateDto[];
  currentStateProbs?: [number, number, number] | null;
  currentState?: "bull" | "sideways" | "bear" | null;
  n?: number;
  converged?: boolean;
  iterations?: number;
  meta?: { firstDateKey: string | null; lastDateKey: string | null; nCloses: number };
  routeNote?: string;
  error?: string;
}

export interface MetaEdgeDto {
  ok: boolean;
  note?: string;
  edge?: {
    n: number;
    meanRealizedPct: number;
    meanBenchmarkPct: number;
    edgePct: number;
    window: string;
  } | null;
  pwin?: {
    hitRatePct: number;
    wilsonLowPct: number;
    wilsonHighPct: number;
    n: number;
  } | null;
  goal?: {
    assumedCagrPct: number;
    measuredInformedPct: number;
    corpusAtAssumedCr: number;
    corpusAtMeasuredCr: number;
    deltaCr: number;
    note: string;
  } | null;
}
