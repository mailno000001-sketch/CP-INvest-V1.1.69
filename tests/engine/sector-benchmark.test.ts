import { describe, expect, test } from "bun:test";
import {
  sectorBenchmark,
  SECTOR_BENCHMARK_MIN_PEERS_PER_METRIC,
  type SectorPeerMetrics,
} from "../../src/lib/engine/sector-benchmark";

const peer = (p: Partial<SectorPeerMetrics>): SectorPeerMetrics => ({
  rocePct: null,
  roePct: null,
  ebitMarginPct: null,
  netMarginPct: null,
  revenueCagrPct: null,
  debtToEquity: null,
  pe: null,
  ...p,
});

const BASE_PEERS: SectorPeerMetrics[] = [
  { ticker: "P1", rocePct: 10, roePct: 11, ebitMarginPct: 8, netMarginPct: 5, revenueCagrPct: 5, debtToEquity: 0.5, pe: 30 },
  { ticker: "P2", rocePct: 12, roePct: 13, ebitMarginPct: 10, netMarginPct: 6, revenueCagrPct: 8, debtToEquity: 0.8, pe: 25 },
  { ticker: "P3", rocePct: 14, roePct: 15, ebitMarginPct: 12, netMarginPct: 7, revenueCagrPct: 10, debtToEquity: 1.0, pe: 20 },
  { ticker: "P4", rocePct: 16, roePct: 17, ebitMarginPct: 14, netMarginPct: 8, revenueCagrPct: 12, debtToEquity: 1.2, pe: 18 },
  { ticker: "P5", rocePct: 18, roePct: 19, ebitMarginPct: 16, netMarginPct: 9, revenueCagrPct: 15, debtToEquity: 1.5, pe: 15 },
];

describe("SECTOR BENCHMARK — known-answer contract (5 peers, all metrics reported)", () => {
  const company: SectorPeerMetrics = {
    ticker: "SELF",
    rocePct: 20,
    roePct: 21,
    ebitMarginPct: 13,
    netMarginPct: 7,
    revenueCagrPct: 10,
    debtToEquity: 0.9,
    pe: 22,
  };
  const r = sectorBenchmark(company, BASE_PEERS);

  test("shape: id, status, peerCount, 6 metrics in fixed order", () => {
    expect(r.id).toBe("sector-benchmark");
    expect(r.status).toBe("OK");
    expect(r.peerCount).toBe(5);
    expect(r.metricsAvailable).toBe(6);
    expect(r.metrics.map((m) => m.key)).toEqual([
      "returnOnCapital",
      "operatingMargin",
      "netMargin",
      "revenueGrowth",
      "leverage",
      "valuation",
    ]);
    expect(r.returnLens).toBe("ROCE");
  });

  test("ROCE: company 20 vs peers [10..18] → median 14, ABOVE, percentile 100", () => {
    const m = r.metrics[0];
    expect(m.label).toBe("ROCE");
    expect(m.unit).toBe("pct");
    expect(m.companyValue).toBe(20);
    expect(m.sectorMedian).toBe(14);
    expect(m.verdict).toBe("ABOVE");
    expect(m.percentile).toBe(100);
    expect(m.peersWithData).toBe(5);
    expect(m.peerMin).toBe(10);
    expect(m.peerMax).toBe(18);
    expect(m.lowerIsBetter).toBe(false);
  });

  test("Operating margin: company 13 vs median 12 → ABOVE, percentile 60 (3 of 5 beaten)", () => {
    const m = r.metrics[1];
    expect(m.sectorMedian).toBe(12);
    expect(m.verdict).toBe("ABOVE");
    expect(m.percentile).toBe(60);
  });

  test("Net margin: company 7 = peer 7 = median 7 → AT MEDIAN, tie counts half → percentile 50", () => {
    const m = r.metrics[2];
    expect(m.sectorMedian).toBe(7);
    expect(m.verdict).toBe("AT MEDIAN");
    expect(m.percentile).toBe(50);
  });

  test("Revenue growth CAGR: company 10 = median 10 → AT MEDIAN, percentile 50", () => {
    const m = r.metrics[3];
    expect(m.sectorMedian).toBe(10);
    expect(m.verdict).toBe("AT MEDIAN");
    expect(m.percentile).toBe(50);
  });

  test("Debt/equity: company 0.9 vs median 1.0 → BELOW (the STRONG side), percentile 60", () => {
    const m = r.metrics[4];
    expect(m.unit).toBe("x");
    expect(m.lowerIsBetter).toBe(true);
    expect(m.sectorMedian).toBe(1);
    expect(m.companyValue).toBe(0.9);
    expect(m.verdict).toBe("BELOW");
    expect(m.percentile).toBe(60);
    expect(m.note).toContain("Lower than the sector median");
  });

  test("P/E: company 22 vs median 20 → ABOVE (the WEAK side), percentile 40", () => {
    const m = r.metrics[5];
    expect(m.lowerIsBetter).toBe(true);
    expect(m.sectorMedian).toBe(20);
    expect(m.companyValue).toBe(22);
    expect(m.verdict).toBe("ABOVE");
    expect(m.percentile).toBe(40);
    expect(m.note).toContain("higher side is the weaker side");
  });

  test("overall percentile = mean(100,60,50,50,60,40) = 60; beats 3/1/2/0", () => {
    expect(r.overallPercentile).toBe(60);
    expect(r.beats).toEqual({ above: 3, below: 1, atMedian: 2, unavailable: 0 });
    expect(r.summary).toContain("60/100");
    expect(r.summary).toContain("above the sector median on 3");
  });

  test("methodology is documented verbatim in why", () => {
    expect(r.why).toContain("Percentile rank");
    expect(r.why).toContain("never a fabricated median");
    expect(r.why).toContain(String(SECTOR_BENCHMARK_MIN_PEERS_PER_METRIC));
  });
});

describe("SECTOR BENCHMARK — monotonic percentile ordering", () => {
  test("rising company ROCE over peers [10,12,14,16,18] → 10,30,50,70,90,100", () => {
    const percentiles = [10, 12, 14, 16, 18, 20].map((roce) =>
      sectorBenchmark(peer({ ticker: "SELF", rocePct: roce }), BASE_PEERS).metrics[0].percentile
    );
    expect(percentiles).toEqual([10, 30, 50, 70, 90, 100]);
    for (let i = 1; i < percentiles.length; i++) {
      expect(percentiles[i]!).toBeGreaterThan(percentiles[i - 1]!);
    }
  });

  test("falling company debt/equity over peers [0.5..1.5] → percentile RISES (direction-aware)", () => {
    const percentiles = [1.5, 1.2, 1.0, 0.8, 0.5, 0.3].map((d2e) =>
      sectorBenchmark(peer({ ticker: "SELF", debtToEquity: d2e }), BASE_PEERS).metrics[4].percentile
    );
    expect(percentiles).toEqual([10, 30, 50, 70, 90, 100]);
    for (let i = 1; i < percentiles.length; i++) {
      expect(percentiles[i]!).toBeGreaterThan(percentiles[i - 1]!);
    }
  });
});

describe("SECTOR BENCHMARK — ties at the median", () => {
  const peers: SectorPeerMetrics[] = [10, 12, 14, 16, 18].map((roce, i) => peer({ ticker: `T${i}`, rocePct: roce }));

  test("odd peer count, company exactly at median → AT MEDIAN, percentile 50", () => {
    const m = sectorBenchmark(peer({ ticker: "SELF", rocePct: 14 }), peers).metrics[0];
    expect(m.verdict).toBe("AT MEDIAN");
    expect(m.percentile).toBe(50);
  });

  test("even peer count, company exactly at the true median → AT MEDIAN, percentile 50", () => {
    const m = sectorBenchmark(peer({ ticker: "SELF", rocePct: 13 }), peers.slice(0, 4)).metrics[0];
    expect(m.sectorMedian).toBe(13);
    expect(m.verdict).toBe("AT MEDIAN");
    expect(m.percentile).toBe(50);
  });

  test("company tied with TWO peers at the median → AT MEDIAN, tie group lands mid-tie (40)", () => {
    const tiedPeers: SectorPeerMetrics[] = [10, 12, 12, 14, 16].map((roce, i) => peer({ ticker: `T${i}`, rocePct: roce }));
    const m = sectorBenchmark(peer({ ticker: "SELF", rocePct: 12 }), tiedPeers).metrics[0];
    expect(m.sectorMedian).toBe(12);
    expect(m.verdict).toBe("AT MEDIAN");
    expect(m.percentile).toBe(40);
  });

  test("near-median within ±2% tolerance → AT MEDIAN, not ABOVE", () => {
    const m = sectorBenchmark(peer({ ticker: "SELF", rocePct: 14.2 }), peers).metrics[0];
    expect(m.verdict).toBe("AT MEDIAN");
    const m2 = sectorBenchmark(peer({ ticker: "SELF", rocePct: 14.5 }), peers).metrics[0];
    expect(m2.verdict).toBe("ABOVE");
  });
});

describe("SECTOR BENCHMARK — honest missing-data handling", () => {
  test("fewer than 3 peers with data on a metric → DATA UNAVAILABLE, median null, count stated", () => {
    const peers: SectorPeerMetrics[] = BASE_PEERS.map((p, i) =>
      i < 2 ? p : { ...p, pe: null }
    );
    const r = sectorBenchmark(
      peer({ ticker: "SELF", rocePct: 20, ebitMarginPct: 13, netMarginPct: 7, revenueCagrPct: 10, debtToEquity: 0.9, pe: 22 }),
      peers
    );
    const m = r.metrics[5];
    expect(m.verdict).toBe("DATA UNAVAILABLE");
    expect(m.sectorMedian).toBeNull();
    expect(m.percentile).toBeNull();
    expect(m.peersWithData).toBe(2);
    expect(m.note).toContain("Data unavailable (2 peers with data)");

    expect(r.metrics[0].peersWithData).toBe(5);
    expect(r.metrics[0].verdict).not.toBe("DATA UNAVAILABLE");
    expect(r.beats.unavailable).toBe(1);
  });

  test("company's own value missing → DATA UNAVAILABLE, sector median still reported, percentile null", () => {
    const r = sectorBenchmark(
      peer({ ticker: "SELF", netMarginPct: null, rocePct: 20, ebitMarginPct: 13, revenueCagrPct: 10, debtToEquity: 0.9, pe: 22 }),
      BASE_PEERS
    );
    const m = r.metrics[2];
    expect(m.companyValue).toBeNull();
    expect(m.verdict).toBe("DATA UNAVAILABLE");
    expect(m.percentile).toBeNull();
    expect(m.sectorMedian).toBe(7);
    expect(m.note).toContain("company's own value");

    expect(r.overallPercentile).toBe(62);
    expect(r.metricsAvailable).toBe(5);
  });

  test("NaN inputs count as missing (never poisoned statistics)", () => {
    const peers: SectorPeerMetrics[] = BASE_PEERS.map((p, i) =>
      i === 2 ? { ...p, pe: Number.NaN } : p
    );
    const r = sectorBenchmark(peer({ ticker: "SELF", pe: 22 }), peers);
    const m = r.metrics[5];
    expect(m.peersWithData).toBe(4);
    expect(m.sectorMedian).toBe(21.5);
    expect(m.percentile).toBe(50);
  });

  test("2 peers total → every metric DATA UNAVAILABLE, status NO_DATA, overall null", () => {
    const r = sectorBenchmark(peer({ ticker: "SELF", rocePct: 20 }), BASE_PEERS.slice(0, 2));
    expect(r.status).toBe("NO_DATA");
    expect(r.peerCount).toBe(2);
    expect(r.metricsAvailable).toBe(0);
    expect(r.overallPercentile).toBeNull();
    expect(r.metrics.every((m) => m.verdict === "DATA UNAVAILABLE")).toBe(true);
    expect(r.summary).toContain("withheld");
  });

  test("0 peers → status NO_PEERS, honest summary", () => {
    const r = sectorBenchmark(peer({ ticker: "SELF", rocePct: 20 }), []);
    expect(r.status).toBe("NO_PEERS");
    expect(r.peerCount).toBe(0);
    expect(r.overallPercentile).toBeNull();
    expect(r.summary).toContain("No same-sector peers");
  });

  test("nothing measurable → overall percentile null, never a fake 0", () => {
    const r = sectorBenchmark(
      peer({}),
      BASE_PEERS.map(() => peer({ rocePct: null }))
    );
    expect(r.overallPercentile).toBeNull();
    expect(r.status).toBe("NO_DATA");
  });
});

describe("SECTOR BENCHMARK — return lens (ROCE vs ROE, never mixed)", () => {
  test("lens ROE: company AND peers read roePct; label reflects the lens", () => {
    const r = sectorBenchmark(
      peer({ ticker: "SELF", rocePct: 99, roePct: 15 }),
      BASE_PEERS,
      { returnLens: "ROE" }
    );
    const m = r.metrics[0];
    expect(r.returnLens).toBe("ROE");
    expect(m.label).toBe("ROE");
    expect(m.companyValue).toBe(15);
    expect(m.sectorMedian).toBe(15);
    expect(m.verdict).toBe("AT MEDIAN");
    expect(m.percentile).toBe(50);
  });

  test("default lens ROCE: reads rocePct, ignores roePct", () => {
    const r = sectorBenchmark(peer({ ticker: "SELF", rocePct: 20, roePct: 1 }), BASE_PEERS);
    const m = r.metrics[0];
    expect(m.label).toBe("ROCE");
    expect(m.companyValue).toBe(20);
    expect(m.sectorMedian).toBe(14);
  });

  test("peers missing the lens field do not contribute (a peer without ROE ≠ 0)", () => {
    const peers: SectorPeerMetrics[] = BASE_PEERS.map((p, i) =>
      i < 3 ? { ...p, rocePct: null } : p
    );
    const r = sectorBenchmark(peer({ ticker: "SELF", rocePct: 20 }), peers);
    const m = r.metrics[0];
    expect(m.peersWithData).toBe(2);
    expect(m.verdict).toBe("DATA UNAVAILABLE");
    expect(m.note).toContain("2 peers with data");
  });
});

describe("SECTOR BENCHMARK — minPeersPerMetric override", () => {
  test("custom minPeers 5: a 4-peer field flips to DATA UNAVAILABLE", () => {
    const peers: SectorPeerMetrics[] = BASE_PEERS.map((p, i) =>
      i === 0 ? { ...p, pe: null } : p
    );
    const r = sectorBenchmark(peer({ ticker: "SELF", pe: 22 }), peers, { minPeersPerMetric: 5 });
    expect(r.metrics[5].peersWithData).toBe(4);
    expect(r.metrics[5].verdict).toBe("DATA UNAVAILABLE");
    const rDefault = sectorBenchmark(peer({ ticker: "SELF", pe: 22 }), peers);
    expect(rDefault.metrics[5].verdict).not.toBe("DATA UNAVAILABLE");
  });
});
