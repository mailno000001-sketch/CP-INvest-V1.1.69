import { mean, median, stdev, zscore } from "./math";

export const FACTOR_EXPOSURE_MIN_N = 10;

export const FACTOR_TILT_MIN_COVERAGE = 0.6;

const FACTOR_TILT_LEAN_BAND_PCT = 10;

export const NEUTRALIZE_MIN_SECTOR_N = 3;

export const MOVER_MIN_PLACES = 10;

export interface FactorExposureRow {
  ticker: string;
  sector: string | null;
  marketCapCr: number | null;
  momentumScore: number | null;
  score: number;
}

export interface FactorExposureInput {
  rows: ReadonlyArray<FactorExposureRow>;
}

export interface SectorTiltRow {
  sector: string;

  listShare: number;

  universeShare: number;

  delta: number;

  listCount: number;

  universeCount: number;
}

export interface FactorTilt {

  coverage: number;

  topHalfMedian: number | null;

  crossSectionMedian: number | null;

  leanPct: number | null;
  direction: "LARGE" | "MID" | "SMALL" | "HIGH" | "FLAT" | "LOW" | null;

  reading: string | null;
}

export interface NeutralizedRow {
  ticker: string;
  sector: string | null;

  rawRank: number;

  neutralRank: number;
  rawScore: number;

  neutralScore: number;
}

export interface RankChangeRow {
  ticker: string;

  sector: string | null;
  fromRank: number;
  toRank: number;

  change: number;

  sectorDeltaPp: number | null;

  reason: string;
}

export interface FactorExposureResult {

  n: number;
  usable: boolean;

  reason: string | null;
  note: string;

  droppedRows: number;

  sectorTilt: {

    coverage: number;

    rows: SectorTiltRow[];

    hhi: number | null;

    topOverweights: SectorTiltRow[];
  };

  sizeTilt: FactorTilt;
  momentumTilt: FactorTilt;

  neutralized: {

    top10: NeutralizedRow[];

    movers: RankChangeRow[];

    sectorsStandardized: number;

    sectorsPassthrough: number;
  };
}

function fin(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function sectorOf(s: string | null | undefined): string | null {
  if (typeof s !== "string") return null;
  const t = s.trim();
  return t.length > 0 ? t : null;
}

function factorTilt(
  rows: ReadonlyArray<{ score: number; value: number | null }>,
  valueLabel: string,
  unitLabel: string,
  upWord: "LARGE" | "HIGH",
  flatWord: "MID" | "FLAT",
  downWord: "SMALL" | "LOW",
): FactorTilt {
  const n = rows.length;
  const finiteCount = rows.filter((r) => fin(r.value) !== null).length;
  const coverage = n > 0 ? finiteCount / n : 0;
  if (n === 0 || coverage < FACTOR_TILT_MIN_COVERAGE) {
    return {
      coverage,
      topHalfMedian: null,
      crossSectionMedian: null,
      leanPct: null,
      direction: null,
      reading: null,
    };
  }

  const half = Math.ceil(n / 2);
  const topHalfVals = rows
    .slice(0, half)
    .map((r) => fin(r.value))
    .filter((v): v is number => v !== null);
  const allVals = rows
    .map((r) => fin(r.value))
    .filter((v): v is number => v !== null);
  const topMed = topHalfVals.length > 0 ? median(topHalfVals) : null;
  const crossMed = allVals.length > 0 ? median(allVals) : null;
  let leanPct: number | null = null;
  if (topMed !== null && crossMed !== null && crossMed > 0) {
    leanPct = (topMed / crossMed - 1) * 100;
  }
  let direction: FactorTilt["direction"] = null;
  let reading: string | null = null;
  if (leanPct !== null && topMed !== null && crossMed !== null) {
    if (leanPct >= FACTOR_TILT_LEAN_BAND_PCT) direction = upWord;
    else if (leanPct <= -FACTOR_TILT_LEAN_BAND_PCT) direction = downWord;
    else direction = flatWord;
    reading =
      direction === flatWord
        ? `the list's top half shows no material ${valueLabel} lean vs its own cross-section (top-half median ${topMed.toFixed(0)} vs cross-section median ${crossMed.toFixed(0)}${unitLabel}, inside the ±${FACTOR_TILT_LEAN_BAND_PCT}% band) — coverage ${(coverage * 100).toFixed(0)}% of the list`
        : `the list's top half leans ${direction} vs its own cross-section by ${Math.abs(leanPct).toFixed(1)}% (${valueLabel}: top-half median ${topMed.toFixed(0)} vs cross-section median ${crossMed.toFixed(0)}${unitLabel}) — coverage ${(coverage * 100).toFixed(0)}% of the list`;
  }
  return { coverage, topHalfMedian: topMed, crossSectionMedian: crossMed, leanPct, direction, reading };
}

export function factorExposure(input: FactorExposureInput): FactorExposureResult {

  const usable = input.rows.filter(
    (r) =>
      typeof r.ticker === "string" &&
      r.ticker.trim().length > 0 &&
      typeof r.score === "number" &&
      Number.isFinite(r.score),
  );
  const droppedRows = input.rows.length - usable.length;
  const n = usable.length;

  const emptyTilt: FactorTilt = {
    coverage: 0,
    topHalfMedian: null,
    crossSectionMedian: null,
    leanPct: null,
    direction: null,
    reading: null,
  };

  if (n < FACTOR_EXPOSURE_MIN_N) {
    return {
      n,
      usable: false,
      reason:
        n === 0
          ? "the list is empty — there is no bet to X-ray"
          : `only ${n} rankable row(s) — a sector/size reading needs ${FACTOR_EXPOSURE_MIN_N}+ (a thinner list would decorate, not measure)`,
      note:
        "rankings can be silent sector/size bets — this panel makes the bet visible and shows the sector-neutral re-rank; the list itself never changes silently",
      droppedRows,
      sectorTilt: { coverage: 0, rows: [], hhi: null, topOverweights: [] },
      sizeTilt: emptyTilt,
      momentumTilt: emptyTilt,
      neutralized: { top10: [], movers: [], sectorsStandardized: 0, sectorsPassthrough: 0 },
    };
  }

  const ranked = [...usable].sort((a, b) => b.score - a.score || a.ticker.localeCompare(b.ticker, "en"));
  const rawRankByTicker = new Map<string, number>();
  ranked.forEach((r, i) => rawRankByTicker.set(r.ticker, i + 1));

  const half = Math.ceil(n / 2);
  const topHalf = ranked.slice(0, half);

  const withSector = ranked.map((r) => ({ row: r, sector: sectorOf(r.sector) })).filter((x) => x.sector !== null);
  const sectorCoverage = withSector.length / n;
  const topHalfWithSector = topHalf
    .map((r) => sectorOf(r.sector))
    .filter((s): s is string => s !== null);

  const universeCounts = new Map<string, number>();
  for (const s of withSector) universeCounts.set(s.sector!, (universeCounts.get(s.sector!) ?? 0) + 1);
  const listCounts = new Map<string, number>();
  for (const s of topHalfWithSector) listCounts.set(s, (listCounts.get(s) ?? 0) + 1);

  const sectorDenom = withSector.length;
  const listDenom = topHalfWithSector.length;
  const sectorRows: SectorTiltRow[] = [];
  if (sectorDenom > 0 && listDenom > 0) {
    for (const sector of universeCounts.keys()) {
      const listCount = listCounts.get(sector) ?? 0;
      const universeCount = universeCounts.get(sector) ?? 0;
      sectorRows.push({
        sector,
        listShare: listCount / listDenom,
        universeShare: universeCount / sectorDenom,
        delta: listCount / listDenom - universeCount / sectorDenom,
        listCount,
        universeCount,
      });
    }
    sectorRows.sort((a, b) => b.delta - a.delta || a.sector.localeCompare(b.sector, "en"));
  }

  const hhi =
    sectorDenom > 0
      ? [...universeCounts.values()].reduce((s, c) => s + (c / sectorDenom) ** 2, 0)
      : null;

  const topOverweights = sectorRows.filter((r) => r.delta > 0).slice(0, 3);

  const sizeTilt = factorTilt(
    ranked.map((r) => ({ score: r.score, value: r.marketCapCr })),
    "market cap",
    " ₹cr",
    "LARGE",
    "MID",
    "SMALL",
  );
  const momentumTilt = factorTilt(
    ranked.map((r) => ({ score: r.score, value: r.momentumScore })),
    "momentum score",
    "",
    "HIGH",
    "FLAT",
    "LOW",
  );

  const groups = new Map<string, Array<{ ticker: string; score: number; row: FactorExposureRow }>>();
  for (const r of ranked) {
    const sector = sectorOf(r.sector);
    const key = sector ?? "(no sector)";
    let g = groups.get(key);
    if (!g) {
      g = [];
      groups.set(key, g);
    }
    g.push({ ticker: r.ticker, score: r.score, row: r });
  }

  let sectorsStandardized = 0;
  let sectorsPassthrough = 0;
  const neutralByTicker = new Map<string, number>();
  const passthroughByTicker = new Map<string, boolean>();
  for (const [, g] of groups) {
    const scores = g.map((x) => x.score);
    const m = mean(scores);
    const sd = stdev(scores);
    const canStandardize =
      g.length >= NEUTRALIZE_MIN_SECTOR_N && m !== null && sd !== null && sd > 1e-9;
    if (canStandardize) {
      sectorsStandardized++;
      for (const x of g) {
        const z = zscore(x.score, m, sd);
        neutralByTicker.set(x.ticker, z ?? x.score);
        passthroughByTicker.set(x.ticker, false);
      }
    } else {
      sectorsPassthrough++;
      for (const x of g) {
        neutralByTicker.set(x.ticker, x.score);
        passthroughByTicker.set(x.ticker, true);
      }
    }
  }

  const neutralRanked = [...ranked].sort(
    (a, b) =>
      (neutralByTicker.get(b.ticker) ?? 0) - (neutralByTicker.get(a.ticker) ?? 0) ||
      a.ticker.localeCompare(b.ticker, "en"),
  );
  const neutralRankByTicker = new Map<string, number>();
  neutralRanked.forEach((r, i) => neutralRankByTicker.set(r.ticker, i + 1));

  const top10: NeutralizedRow[] = neutralRanked.slice(0, 10).map((r) => ({
    ticker: r.ticker,
    sector: sectorOf(r.sector),
    rawRank: rawRankByTicker.get(r.ticker) ?? 0,
    neutralRank: neutralRankByTicker.get(r.ticker) ?? 0,
    rawScore: r.score,
    neutralScore: neutralByTicker.get(r.ticker) ?? r.score,
  }));

  const deltaBySector = new Map<string, number>();
  for (const sr of sectorRows) deltaBySector.set(sr.sector, sr.delta * 100);

  const movers: RankChangeRow[] = [];
  for (const r of ranked) {
    const from = rawRankByTicker.get(r.ticker) ?? 0;
    const to = neutralRankByTicker.get(r.ticker) ?? 0;
    const change = to - from;
    if (Math.abs(change) < MOVER_MIN_PLACES) continue;
    const sector = sectorOf(r.sector);
    const passthrough = passthroughByTicker.get(r.ticker) === true;
    const groupSize = sector ? (groups.get(sector)?.length ?? 0) : (groups.get("(no sector)")?.length ?? 0);
    const sectorDeltaPp = sector !== null ? (deltaBySector.get(sector) ?? null) : null;
    const reason = passthrough
      ? sector !== null
        ? `sector "${sector}" has only ${groupSize} name(s) in this list — no within-sector standardization was possible, so the raw score carried unchanged (a scale artifact, named — not a sector bet)`
        : "no sector on this row — the raw score carried unchanged (there is no sector to neutralize within)"
      : sector !== null
        ? `the neutralization within "${sector}"${sectorDeltaPp !== null ? ` (the list ${sectorDeltaPp >= 0 ? "over" : "under"}-weights it by ${Math.abs(sectorDeltaPp).toFixed(1)}pp vs its own mix)` : ""} ${change < 0 ? "promoted" : "demoted"} this name ${Math.abs(change)} places — its raw score was partly the sector's, not the company's`
        : `the re-rank ${change < 0 ? "promoted" : "demoted"} this name ${Math.abs(change)} places`;
    movers.push({ ticker: r.ticker, sector, fromRank: from, toRank: to, change, sectorDeltaPp, reason });
  }
  movers.sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.ticker.localeCompare(b.ticker, "en"));

  const noteParts: string[] = [
    "rankings can be silent sector/size bets — this panel makes the bet visible and shows the sector-neutral re-rank; the list itself never changes silently",
    `the universe baseline is the list's own cross-section (${n} rows, in-sample — honestly named, never an external universe); the "list" share reads the top ${half} by score vs the whole list`,
  ];
  if (droppedRows > 0) noteParts.push(`${droppedRows} row(s) dropped for a missing score or ticker (never zeroed)`);
  if (sectorCoverage < 1) noteParts.push(`sector coverage ${(sectorCoverage * 100).toFixed(0)}% — rows without a sector abstain from the tilt table and pass through the neutralization unchanged`);
  if (sizeTilt.reading === null) noteParts.push(sizeTilt.coverage < FACTOR_TILT_MIN_COVERAGE
    ? `size tilt abstained (market-cap coverage ${(sizeTilt.coverage * 100).toFixed(0)}% < ${FACTOR_TILT_MIN_COVERAGE * 100}%)`
    : "size tilt abstained (no readable top-half vs cross-section median)");
  if (momentumTilt.reading === null) noteParts.push(momentumTilt.coverage < FACTOR_TILT_MIN_COVERAGE
    ? `momentum tilt abstained (momentum-score coverage ${(momentumTilt.coverage * 100).toFixed(0)}% < ${FACTOR_TILT_MIN_COVERAGE * 100}%)`
    : "momentum tilt abstained (no readable top-half vs cross-section median)");
  if (sectorsPassthrough > 0) noteParts.push(`${sectorsPassthrough} sector group(s) below ${NEUTRALIZE_MIN_SECTOR_N} names (or zero dispersion) kept their raw scores in the re-rank — named per mover`);

  return {
    n,
    usable: true,
    reason: null,
    note: noteParts.join(" · "),
    droppedRows,
    sectorTilt: { coverage: sectorCoverage, rows: sectorRows, hhi, topOverweights },
    sizeTilt,
    momentumTilt,
    neutralized: { top10, movers, sectorsStandardized, sectorsPassthrough },
  };
}
