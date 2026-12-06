export const DECOMPOSITION_DEFAULT_HORIZON_MONTHS = 12;

export interface DecomposeExpectedReturnInput {

  growthBasePct: number | null;

  currentPe?: number | null;

  exitPeAssumption?: number | null;

  dividendYieldPct?: number | null;

  totalExpectedPct?: number | null;

  horizonMonths?: number | null;
}

export interface ReturnDecomposition {

  horizonMonths: number;

  earningsPct: number;

  multiplePct: number;

  dividendPct: number;

  interactionPct: number;

  note: string;
}

function numOrNull(x: number | null | undefined): number | null {
  return x === null || x === undefined || !Number.isFinite(x) ? null : x;
}

function fmt1(x: number): string {
  const r = Math.round(x * 10) / 10;
  return `${r}`;
}

function signed1(x: number): string {
  const r = Math.round(x * 10) / 10;
  return `${r > 0 ? "+" : ""}${r}`;
}

export function decomposeExpectedReturn(input: DecomposeExpectedReturnInput): ReturnDecomposition | null {
  const growthBase = numOrNull(input.growthBasePct);
  if (growthBase === null) return null;

  const currentPe = numOrNull(input.currentPe);
  const exitPe = numOrNull(input.exitPeAssumption);
  const dividendYield = numOrNull(input.dividendYieldPct);
  const total = numOrNull(input.totalExpectedPct);
  const horizonMonths =
    numOrNull(input.horizonMonths) !== null && (input.horizonMonths as number) > 0
      ? Math.round(input.horizonMonths as number)
      : DECOMPOSITION_DEFAULT_HORIZON_MONTHS;

  const earningsPct = growthBase;

  const multiplePct =
    exitPe !== null && exitPe > 0 && currentPe !== null && currentPe > 0
      ? (exitPe / currentPe - 1) * 100
      : 0;

  const dividendPct = dividendYield === null ? 0 : dividendYield;

  const interactionPct =
    total === null ? 0 : total - (earningsPct + multiplePct + dividendPct);

  const absent: string[] = [];
  if (multiplePct === 0 && (exitPe === null || exitPe <= 0 || currentPe === null || currentPe <= 0)) {
    absent.push(
      exitPe === null || exitPe <= 0
        ? "no exit-multiple assumption → multiple leg 0"
        : "no current P/E → multiple leg 0",
    );
  }
  if (dividendYield === null) absent.push("no dividend yield stored → dividend leg 0");
  if (total === null) absent.push("no total expected return provided → interaction/remainder leg 0");

  const legs: Array<[string, number]> = [
    ["earnings", earningsPct],
    ["multiple", multiplePct],
    ["dividend", dividendPct],
  ];
  legs.sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]));
  const [dominant, dominantVal] = legs[0];
  const carriedBy =
    Math.abs(dominantVal) < 1e-9
      ? "no single leg dominates — the call rests on the other drift terms (see the factor table)"
      : `this call is carried by ${dominant} (${signed1(dominantVal)}%), not ${dominant === "earnings" ? "re-rating" : "the business's own compounding"}`;
  const note =
    `Over the ${horizonMonths}-month horizon: earnings ${signed1(earningsPct)}% · multiple ${signed1(multiplePct)}% · dividend ${signed1(dividendPct)}% · other terms ${signed1(interactionPct)}%` +
    (absent.length > 0 ? ` — honest gaps: ${absent.join("; ")}` : "") +
    ` — ${carriedBy}.`;

  return {
    horizonMonths,
    earningsPct,
    multiplePct,
    dividendPct,
    interactionPct,
    note,
  };
}

export interface DecomposeBandEdgeInput {

  edge: "bear" | "bull";

  edgeTotalPct: number;

  growthBasePct: number | null;

  currentPe?: number | null;

  exitPeAssumption?: number | null;

  dividendYieldPct?: number | null;

  horizonMonths?: number | null;
}

export interface BandEdgeDecomposition {
  edge: "bear" | "bull";

  edgeTotalPct: number;

  earningsDrivenGrowthPct: number | null;

  multipleDrivenExitPe: number | null;

  note: string;
}

export function decomposeBandEdge(input: DecomposeBandEdgeInput): BandEdgeDecomposition | null {
  const edgeTotal = numOrNull(input.edgeTotalPct);
  if (edgeTotal === null) return null;
  const edge: "bear" | "bull" = input.edge === "bull" ? "bull" : "bear";

  const growthBase = numOrNull(input.growthBasePct);
  const currentPe = numOrNull(input.currentPe);
  const exitPe = numOrNull(input.exitPeAssumption);
  const dividendYield = numOrNull(input.dividendYieldPct);
  const d = dividendYield === null ? 0 : dividendYield;
  const horizonMonths =
    numOrNull(input.horizonMonths) !== null && (input.horizonMonths as number) > 0
      ? Math.round(input.horizonMonths as number)
      : DECOMPOSITION_DEFAULT_HORIZON_MONTHS;

  const multipleHeldFlat = exitPe === null || exitPe <= 0 || currentPe === null || currentPe <= 0;
  const m = multipleHeldFlat ? 0 : (exitPe! / currentPe! - 1) * 100;

  let earningsDrivenGrowthPct: number | null = null;
  if (growthBase !== null && 100 + m > 0) {
    earningsDrivenGrowthPct = (100 * (edgeTotal - d - m)) / (100 + m);
    if (!Number.isFinite(earningsDrivenGrowthPct)) earningsDrivenGrowthPct = null;
  }

  let multipleDrivenExitPe: number | null = null;
  if (currentPe !== null && currentPe > 0 && growthBase !== null && 100 + growthBase > 0) {
    const solved = (currentPe * (100 + edgeTotal - d)) / (100 + growthBase);
    multipleDrivenExitPe = Number.isFinite(solved) && solved > 0 ? solved : null;
  }

  const gaps: string[] = [];
  if (earningsDrivenGrowthPct === null) {
    gaps.push(
      growthBase === null
        ? "no growth base stored → the earnings story is absent (never guessed)"
        : "the earnings story is not solvable at this edge (never guessed)",
    );
  }
  if (multipleDrivenExitPe === null) {
    gaps.push(
      currentPe === null || currentPe <= 0
        ? "no current P/E stored → the multiple story is absent (never guessed)"
        : "no positive exit multiple reaches this edge — the fall is deeper than any multiple can price",
    );
  }
  const note =
    `${edge === "bear" ? "BEAR" : "BULL"} edge ${signed1(edgeTotal)}% over the ${horizonMonths}-month horizon, stated two ways: ` +
    `(a) EARNINGS alone — the growth base would have to run at ${
      earningsDrivenGrowthPct === null ? "—" : `${signed1(earningsDrivenGrowthPct)}%/yr`
    }${growthBase !== null ? ` (the call's base: ${signed1(growthBase)}%/yr)` : ""} with the SAME ${
      multipleHeldFlat ? "multiple held flat" : `${signed1(m)}% multiple change`
    } and the ${fmt1(d)}% dividend; ` +
    `(b) MULTIPLE alone — the exit P/E would have to ${
      edge === "bear" ? "compress to" : "re-rate to"
    } ${multipleDrivenExitPe === null ? "—" : `${fmt1(multipleDrivenExitPe)}×`} from the current ${currentPe === null ? "—" : `${fmt1(currentPe)}×`} with the SAME ${
      growthBase === null ? "—" : `${signed1(growthBase)}%/yr`
    } earnings` +
    (gaps.length > 0 ? ` — honest gaps: ${gaps.join("; ")}` : "") +
    ` — two conditional stories, not a forecast of either.`;

  return {
    edge,
    edgeTotalPct: edgeTotal,
    earningsDrivenGrowthPct,
    multipleDrivenExitPe,
    note,
  };
}
