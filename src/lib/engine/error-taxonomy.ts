export type ErrorTaxonomyTag =
  | "ON_TARGET"
  | "WRONG_DIRECTION"
  | "EARNINGS_MISS"
  | "MULTIPLE_DERATE"
  | "BAND_BREACH_UP"
  | "BAND_BREACH_DOWN"
  | "NO_BASIS";

export interface ErrorTaxonomyResult {
  tag: ErrorTaxonomyTag;

  reason: string;
}

export interface DecompositionEcho {
  earningsPct?: number | null;
  multiplePct?: number | null;
}

export interface ClassifyMaturedPredictionArgs {
  basePct: number | null;
  realizedPct: number | null;
  bearPct: number | null;
  bullPct: number | null;

  driversJsonEcho?: DecompositionEcho | null;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

const fmt1 = (x: number): string => `${Math.round(x * 10) / 10}`;

export function classifyMaturedPrediction(args: ClassifyMaturedPredictionArgs): ErrorTaxonomyResult {
  const realized = isNum(args.realizedPct) ? (args.realizedPct as number) : null;
  const base = isNum(args.basePct) ? (args.basePct as number) : null;
  const bear = isNum(args.bearPct) ? (args.bearPct as number) : null;
  const bull = isNum(args.bullPct) ? (args.bullPct as number) : null;

  if (realized === null || bear === null || bull === null) {
    return {
      tag: "NO_BASIS",
      reason: "no bear–bull band stored for this call — it cannot be graded, only counted",
    };
  }

  if (realized >= bear && realized <= bull) {
    return {
      tag: "ON_TARGET",
      reason: `realized ${fmt1(realized)}% landed inside the bear–bull band [${fmt1(bear)}%, ${fmt1(bull)}%]`,
    };
  }

  if (base !== null && Math.sign(realized) !== Math.sign(base) && Math.abs(realized) >= 2) {
    return {
      tag: "WRONG_DIRECTION",
      reason: `called ${base >= 0 ? "up" : "down"} (${fmt1(base)}% base) but reality went the other way (realized ${fmt1(realized)}%)`,
    };
  }

  const echo = args.driversJsonEcho ?? null;
  const earningsLeg = echo !== null ? (isNum(echo.earningsPct) ? (echo.earningsPct as number) : null) : null;
  const multipleLeg = echo !== null ? (isNum(echo.multiplePct) ? (echo.multiplePct as number) : null) : null;
  const echoPresent = earningsLeg !== null && multipleLeg !== null;
  if (echoPresent && realized < 0) {
    if (Math.abs(earningsLeg as number) >= Math.abs(multipleLeg as number)) {
      return {
        tag: "EARNINGS_MISS",
        reason: `realized ${fmt1(realized)}% — the business leg carried the call (earnings ${fmt1(earningsLeg as number)}% vs multiple ${fmt1(multipleLeg as number)}%) and the earnings did not show up`,
      };
    }
    return {
      tag: "MULTIPLE_DERATE",
      reason: `realized ${fmt1(realized)}% — the multiple leg carried the call (multiple ${fmt1(multipleLeg as number)}% vs earnings ${fmt1(earningsLeg as number)}%) and the re-rating was the story, not the business`,
    };
  }

  if (realized > bull) {
    return {
      tag: "BAND_BREACH_UP",
      reason: `realized ${fmt1(realized)}% blew past the bull band (${fmt1(bull)}%) — the upside was under-imagined`,
    };
  }
  return {
    tag: "BAND_BREACH_DOWN",
    reason: `realized ${fmt1(realized)}% fell below the bear band (${fmt1(bear)}%) — the downside was under-imagined`,
  };
}

export const TAXONOMY_TAG_MEANINGS: Record<ErrorTaxonomyTag, string> = {
  ON_TARGET: "the realized move landed inside the predicted bear–bull band",
  WRONG_DIRECTION: "the call pointed up and reality went down (or the reverse), materially (≥2% the other way)",
  EARNINGS_MISS: "the miss traces to the business leg — the call leaned on earnings compounding and the earnings did not show",
  MULTIPLE_DERATE: "the miss traces to the multiple leg — the business was fine, the re-rating was the story",
  BAND_BREACH_UP: "the realized move blew past the bull band — the upside was under-imagined",
  BAND_BREACH_DOWN: "the realized move fell below the bear band — the downside was under-imagined",
  NO_BASIS: "no band was stored, so the call cannot be graded — only counted",
};
