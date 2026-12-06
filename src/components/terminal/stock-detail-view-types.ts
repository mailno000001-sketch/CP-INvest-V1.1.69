export interface EstimateHistoryPoint {
  dateKey: string;
  targetMeanPrice: number | null;
  targetHighPrice: number | null;
  targetLowPrice: number | null;
  numAnalysts: number | null;
  recommendationKey: string | null;
  recommendationMean: number | null;
  epsCurrentYear: number | null;
  epsNextYear: number | null;
  growthNextYearPct: number | null;
  revenueCurrentYearCr: number | null;
  revenueNextYearCr: number | null;
  epsYear2: number | null;
  epsYear3: number | null;
  growthYear2Pct: number | null;
  epsUp7d: number | null;
  epsDown7d: number | null;
  epsUp30d: number | null;
  epsDown30d: number | null;
}

export interface EstimateHistoryPayload {
  ticker: string;
  history: EstimateHistoryPoint[];
  latest: EstimateHistoryPoint | null;
  revisionTrend: "UP" | "DOWN" | "FLAT" | null;
  revisionTrendWhy: string;
  nextEps: {
    first: { dateKey: string; value: number } | null;
    last: { dateKey: string; value: number } | null;
    driftPct: number | null;
    points: number;
  };
  sparkline: { dateKey: string; value: number }[];
  note: string;
  error?: string;
}
