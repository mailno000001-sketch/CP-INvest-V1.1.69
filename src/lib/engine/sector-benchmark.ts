export const SECTOR_BENCHMARK_MIN_PEERS_PER_METRIC = 3;

export interface SectorPeerMetrics {

  ticker?: string;

  name?: string;

  rocePct: number | null;

  roePct: number | null;

  ebitMarginPct: number | null;

  netMarginPct: number | null;

  revenueCagrPct: number | null;

  debtToEquity: number | null;

  pe: number | null;
}

export type BenchmarkVerdict = "ABOVE" | "BELOW" | "AT MEDIAN" | "DATA UNAVAILABLE";
export type ReturnLens = "ROCE" | "ROE";

export interface SectorMetricBenchmark {

  key: string;

  label: string;

  unit: "pct" | "x";
  companyValue: number | null;
  sectorMedian: number | null;

  percentile: number | null;
  verdict: BenchmarkVerdict;
  peersWithData: number;
  peerMin: number | null;
  peerMax: number | null;

  lowerIsBetter: boolean;

  note: string;
}

export interface SectorBenchmarkResult {
  id: "sector-benchmark";
  status: "OK" | "NO_DATA" | "NO_PEERS";
  peerCount: number;

  metricsAvailable: number;
  returnLens: ReturnLens;
  metrics: SectorMetricBenchmark[];

  overallPercentile: number | null;
  beats: { above: number; below: number; atMedian: number; unavailable: number };

  summary: string;

  why: string;
}

export interface SectorBenchmarkOptions {

  returnLens?: ReturnLens;

  minPeersPerMetric?: number;
}

const AT_MEDIAN_TOLERANCE_PCT = 2;

function usable(v: number | null | undefined): v is number {
  return v != null && Number.isFinite(v);
}

function median(sorted: number[]): number | null {
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

interface MetricSpec {
  key: string;
  label: string;
  unit: "pct" | "x";
  lowerIsBetter: boolean;

  value: (m: SectorPeerMetrics) => number | null;
}

function metricSpecs(lens: ReturnLens): MetricSpec[] {
  return [
    {
      key: "returnOnCapital",
      label: lens === "ROE" ? "ROE" : "ROCE",
      unit: "pct",
      lowerIsBetter: false,
      value: (m) => (lens === "ROE" ? m.roePct : m.rocePct),
    },
    { key: "operatingMargin", label: "Operating Margin", unit: "pct", lowerIsBetter: false, value: (m) => m.ebitMarginPct },
    { key: "netMargin", label: "Net Margin", unit: "pct", lowerIsBetter: false, value: (m) => m.netMarginPct },
    { key: "revenueGrowth", label: "Revenue Growth (CAGR)", unit: "pct", lowerIsBetter: false, value: (m) => m.revenueCagrPct },
    { key: "leverage", label: "Debt / Equity", unit: "x", lowerIsBetter: true, value: (m) => m.debtToEquity },
    { key: "valuation", label: "P/E", unit: "x", lowerIsBetter: true, value: (m) => m.pe },
  ];
}

export function sectorBenchmark(
  company: SectorPeerMetrics,
  peers: SectorPeerMetrics[],
  options: SectorBenchmarkOptions = {},
): SectorBenchmarkResult {
  const lens: ReturnLens = options.returnLens === "ROE" ? "ROE" : "ROCE";
  const minPeers = options.minPeersPerMetric ?? SECTOR_BENCHMARK_MIN_PEERS_PER_METRIC;
  const specs = metricSpecs(lens);

  const metrics: SectorMetricBenchmark[] = [];
  const percentiles: number[] = [];
  const beats = { above: 0, below: 0, atMedian: 0, unavailable: 0 };

  if (peers.length === 0) {
    return {
      id: "sector-benchmark",
      status: "NO_PEERS",
      peerCount: 0,
      metricsAvailable: 0,
      returnLens: lens,
      metrics: specs.map((s) => ({
        key: s.key,
        label: s.label,
        unit: s.unit,
        companyValue: usable(s.value(company)) ? s.value(company) : null,
        sectorMedian: null,
        percentile: null,
        verdict: "DATA UNAVAILABLE",
        peersWithData: 0,
        peerMin: null,
        peerMax: null,
        lowerIsBetter: s.lowerIsBetter,
        note: "No same-sector peers to benchmark against.",
      })),
      overallPercentile: null,
      beats: { above: 0, below: 0, atMedian: 0, unavailable: specs.length },
      summary: `No same-sector peers found for this company's sector — the benchmark is withheld rather than guessed.`,
      why: SECTOR_BENCHMARK_WHY(minPeers),
    };
  }

  for (const spec of specs) {
    const companyValue = usable(spec.value(company)) ? (spec.value(company) as number) : null;
    const peerValues = peers
      .map((p) => spec.value(p))
      .filter(usable)
      .sort((a, b) => (a as number) - (b as number)) as number[];
    const peersWithData = peerValues.length;
    const sectorMedian = median(peerValues);

    if (companyValue == null || peersWithData < minPeers || sectorMedian == null) {
      beats.unavailable++;
      const note =
        companyValue == null && peersWithData < minPeers
          ? `Data unavailable (${peersWithData} peers with data) · the company's own value is also missing`
          : companyValue == null
            ? `Data unavailable — the company's own value is missing, though the sector median is measured from ${peersWithData} peers`
            : `Data unavailable (${peersWithData} peers with data) — at least ${minPeers} needed for an honest verdict`;
      metrics.push({
        key: spec.key,
        label: spec.label,
        unit: spec.unit,
        companyValue,
        sectorMedian: peersWithData >= minPeers ? sectorMedian : null,
        percentile: null,
        verdict: "DATA UNAVAILABLE",
        peersWithData,
        peerMin: peersWithData ? peerValues[0] : null,
        peerMax: peersWithData ? peerValues[peerValues.length - 1] : null,
        lowerIsBetter: spec.lowerIsBetter,
        note,
      });
      continue;
    }

    let beaten = 0;
    let ties = 0;
    for (const pv of peerValues) {
      if (spec.lowerIsBetter ? companyValue < pv : companyValue > pv) beaten++;
      else if (companyValue === pv) ties++;
    }
    const percentile = Math.round(((beaten + 0.5 * ties) / peersWithData) * 100);

    const relDiffPct = (Math.abs(companyValue - sectorMedian) / Math.max(Math.abs(sectorMedian), 1e-9)) * 100;
    let verdict: BenchmarkVerdict;
    let note: string;
    if (relDiffPct <= AT_MEDIAN_TOLERANCE_PCT || companyValue === sectorMedian) {
      verdict = "AT MEDIAN";
      beats.atMedian++;
      note = `At the sector median — right in the middle of its listed industry crowd.`;
    } else if (companyValue > sectorMedian) {
      verdict = "ABOVE";
      beats.above++;
      note = spec.lowerIsBetter
        ? `Above the sector median on a metric where the higher side is the weaker side.`
        : `Above the sector median — the strong side for this metric.`;
    } else {
      verdict = "BELOW";
      beats.below++;
      note = spec.lowerIsBetter
        ? `Lower than the sector median — the strong side (lower is better here).`
        : `Below the sector median — the weaker side for this metric.`;
    }

    metrics.push({
      key: spec.key,
      label: spec.label,
      unit: spec.unit,
      companyValue,
      sectorMedian,
      percentile,
      verdict,
      peersWithData,
      peerMin: peerValues[0],
      peerMax: peerValues[peerValues.length - 1],
      lowerIsBetter: spec.lowerIsBetter,
      note,
    });
    percentiles.push(percentile);
  }

  const metricsAvailable = metrics.filter((m) => m.verdict !== "DATA UNAVAILABLE").length;
  const overallPercentile = percentiles.length
    ? Math.round(percentiles.reduce((n, x) => n + x, 0) / percentiles.length)
    : null;

  let summary: string;
  if (metricsAvailable === 0) {
    summary = `Benchmark withheld: ${peers.length} peer(s) listed but not enough measurable data on any metric — honest unavailability, never a guessed median.`;
  } else if (overallPercentile != null && overallPercentile >= 60) {
    summary = `Sector percentile ${overallPercentile}/100 — above the sector median on ${beats.above} of ${metricsAvailable} benchmarked metrics (strong for its own industry).`;
  } else if (overallPercentile != null && overallPercentile <= 40) {
    summary = `Sector percentile ${overallPercentile}/100 — below the sector median on ${beats.below} of ${metricsAvailable} benchmarked metrics (weaker than its listed industry peers).`;
  } else {
    summary = `Sector percentile ${overallPercentile ?? "—"}/100 — mixed vs its sector: ${beats.above} above · ${beats.below} below · ${beats.atMedian} at the median.`;
  }

  return {
    id: "sector-benchmark",
    status: metricsAvailable === 0 ? "NO_DATA" : "OK",
    peerCount: peers.length,
    metricsAvailable,
    returnLens: lens,
    metrics,
    overallPercentile,
    beats,
    summary,
    why: SECTOR_BENCHMARK_WHY(minPeers),
  };
}

function SECTOR_BENCHMARK_WHY(minPeers: number): string {
  return (
    `Percentile rank = (peers strictly beaten + ½ × ties) ÷ peers-with-data × 100, direction-aware ` +
    `(debt/equity and P/E: the lower side is the strong side). Medians are honest peer medians — ` +
    `fewer than ${minPeers} peers with data on a metric yields DATA UNAVAILABLE: never a fabricated median, never an invented number. ` +
    `AT MEDIAN tolerance is ±2% relative; the return lens (ROCE for industrials, ROE for lenders) is applied to the company AND its peers alike, never mixed.`
  );
}
