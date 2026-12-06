import { median, percentile, roundTo } from "./math";

export interface AnalogueCandidate {
  ticker: string;
  sector: string;

  entryYear: number;

  rocePct: number;

  revenueCagrPct: number;

  marketCapCr: number | null;

  forwardRevenueCagrPct: number;

  forwardEpsCagrPct: number;

  forwardEpsCagr10yPct: number | null;
}

export interface AnalogueTarget {
  sector: string;
  rocePct: number | null;
  revenueCagrPct: number | null;
  marketCapCr: number | null;
}

interface ResolvedTarget {
  sector: string;
  rocePct: number;
  revenueCagrPct: number;
  marketCapCr: number;
}

export interface AnalogueMatch extends AnalogueCandidate {

  distanceNote: string;
}

export interface AnalogueResult {

  n: number;

  matches: AnalogueMatch[];
  medianForwardRevenueCagrPct: number | null;
  medianForwardEpsCagrPct: number | null;
  q1ForwardEpsCagrPct: number | null;
  q3ForwardEpsCagrPct: number | null;

  sectorOnly: boolean;

  relaxations: string[];

  summary: string;

  why: string[];

  coverageNote: string;
}

export const ANALOGUE_EMPTY_SUMMARY =
  "not enough historical profiles match yet — the analogue engine needs more swept companies with 10+ years of fundamentals";

const MIN_MATCHES_BEFORE_RELAX = 5;
const MIN_HONEST_MATCHES = 3;
const MAX_SHOWN = 12;

export const SHORT_HORIZON_MIN_MEMBERS = 5;

export interface ShortHorizonMember {
  ticker: string;

  forward12mPct: number | null;

  nifty12mPct: number | null;
}

export interface ShortHorizonBaseRates {

  n: number;

  pctBeatingMarket: number;

  medianExcessPct: number;

  note: string;
}

export function shortHorizonBaseRates(members: ShortHorizonMember[]): ShortHorizonBaseRates | null {
  const usable = (Array.isArray(members) ? members : []).filter(
    (m) => m != null && Number.isFinite(m.forward12mPct as number) && Number.isFinite(m.nifty12mPct as number),
  );
  if (usable.length < SHORT_HORIZON_MIN_MEMBERS) return null;
  const beating = usable.filter((m) => (m.forward12mPct as number) > (m.nifty12mPct as number)).length;
  const excesses = usable.map((m) => (m.forward12mPct as number) - (m.nifty12mPct as number));
  const medianExcess = median(excesses);
  if (medianExcess === null) return null;
  const pctBeating = roundTo((beating / usable.length) * 100, 1) as number;
  const medExcess = roundTo(medianExcess, 1) as number;
  return {
    n: usable.length,
    pctBeatingMarket: pctBeating,
    medianExcessPct: medExcess,
    note: `${beating} of ${usable.length} matched companies beat NIFTYBEES over their own next 12 months (${pctBeating}%), median excess ${medExcess >= 0 ? "+" : "−"}${Math.abs(medExcess)}%/yr — the honest 12-month base rate behind "this time is different"`,
  };
}

function num(x: number | null | undefined): string {
  const r = roundTo(x, 1);
  return r === null ? "—" : `${r}`;
}

interface ActiveBands {
  sector: boolean;
  growth: boolean;
  size: boolean;
}

function sameSector(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

function qualifies(
  c: AnalogueCandidate,
  target: ResolvedTarget,
  active: ActiveBands
): boolean {
  if (active.sector && !sameSector(c.sector, target.sector)) return false;
  if (Math.abs(c.rocePct - target.rocePct) > 5) return false;
  if (active.growth && Math.abs(c.revenueCagrPct - target.revenueCagrPct) > 5) return false;
  if (active.size) {
    if (target.marketCapCr <= 0) return false;
    if (c.marketCapCr === null || c.marketCapCr <= 0) return false;
    if (c.marketCapCr < 0.33 * target.marketCapCr || c.marketCapCr > 3 * target.marketCapCr) return false;
  }
  return true;
}

function closeness(c: AnalogueCandidate, target: ResolvedTarget, active: ActiveBands): number {
  const roce = Math.abs(c.rocePct - target.rocePct) / 5;
  const growth = active.growth ? Math.abs(c.revenueCagrPct - target.revenueCagrPct) / 5 : 0;
  const size =
    active.size && c.marketCapCr != null && c.marketCapCr > 0
      ? Math.abs(Math.log(c.marketCapCr / target.marketCapCr)) / Math.log(3)
      : 0;
  const sector = active.sector ? 0 : 0.5;
  return roce + growth + size + sector;
}

function distanceNote(c: AnalogueCandidate, target: ResolvedTarget, active: ActiveBands): string {
  const parts: string[] = [
    `ROCE ${num(c.rocePct)}% vs ${num(target.rocePct)}% (${c.rocePct >= target.rocePct ? "+" : ""}${num(c.rocePct - target.rocePct)}pp)`,
  ];
  parts.push(
    active.growth
      ? `entry growth ${num(c.revenueCagrPct)}% vs ${num(target.revenueCagrPct)}% (${c.revenueCagrPct >= target.revenueCagrPct ? "+" : ""}${num(c.revenueCagrPct - target.revenueCagrPct)}pp)`
      : `entry growth ${num(c.revenueCagrPct)}% (growth band relaxed)`,
  );
  parts.push(
    active.size
      ? c.marketCapCr != null
        ? `size ${num(c.marketCapCr / target.marketCapCr)}× the target`
        : "size not comparable (missing market cap)"
      : "size band relaxed (any size)",
  );
  if (!active.sector) parts.push(`sector ${c.sector} (matched across the whole market)`);
  return parts.join(" · ");
}

export function buildAnalogues(
  target: AnalogueTarget,
  candidates: AnalogueCandidate[]
): AnalogueResult {

  if (target.rocePct === null || target.revenueCagrPct === null || target.marketCapCr === null) {
    return {
      n: 0,
      matches: [],
      medianForwardRevenueCagrPct: null,
      medianForwardEpsCagrPct: null,
      q1ForwardEpsCagrPct: null,
      q3ForwardEpsCagrPct: null,
      sectorOnly: true,
      relaxations: [],
      summary:
        "target profile incomplete (latest ROCE, 5-year revenue CAGR or market cap missing) — fetch this company's fundamentals first, then retry the analogue study",
      why: ["the matching rules need the target's own ROCE, revenue growth and market cap before any comparison can run"],
      coverageNote: "no comparison run — the target's own profile is incomplete",
    };
  }

  const t: ResolvedTarget = {
    sector: target.sector,
    rocePct: target.rocePct,
    revenueCagrPct: target.revenueCagrPct,
    marketCapCr: target.marketCapCr,
  };

  const active: ActiveBands = { sector: true, growth: true, size: true };
  const relaxations: string[] = [];
  let qualifying = candidates.filter((c) => qualifies(c, t, active));
  if (qualifying.length < MIN_MATCHES_BEFORE_RELAX) {
    relaxations.push("market-cap band dropped — matching companies of ANY size (too few profiles in the target's size neighbourhood)");
    active.size = false;
    qualifying = candidates.filter((c) => qualifies(c, t, active));
  }
  if (qualifying.length < MIN_MATCHES_BEFORE_RELAX) {
    relaxations.push("growth band dropped — matching any revenue-growth rate (sector + ROCE + size alone identified too few profiles)");
    active.growth = false;
    qualifying = candidates.filter((c) => qualifies(c, t, active));
  }
  if (qualifying.length < MIN_MATCHES_BEFORE_RELAX) {
    relaxations.push("sector had too few profiles — widened to the whole market");
    active.sector = false;
    qualifying = candidates.filter((c) => qualifies(c, t, active));
  }

  const why: string[] = [
    active.sector
      ? `same sector (${t.sector})`
      : `any sector — ${t.sector} had too few profiles, so the study widened to the whole market`,
    `ROCE within ±5pp of ${num(t.rocePct)}% (entry-window average)`,
    active.growth
      ? `revenue CAGR within ±5pp of ${num(t.revenueCagrPct)}% (entry window)`
      : "revenue-growth band relaxed — any growth rate (too few matches otherwise)",
    active.size
      ? `market cap between 0.33× and 3× of ₹${num(t.marketCapCr)} cr (approximate — the stored market cap is the CURRENT value, applied to a historical window)`
      : "market-cap band relaxed — companies of any size",
  ];

  if (qualifying.length < MIN_HONEST_MATCHES) {
    return {
      n: 0,
      matches: [],
      medianForwardRevenueCagrPct: null,
      medianForwardEpsCagrPct: null,
      q1ForwardEpsCagrPct: null,
      q3ForwardEpsCagrPct: null,
      sectorOnly: active.sector,
      relaxations,
      summary: ANALOGUE_EMPTY_SUMMARY,
      why,
      coverageNote: `${qualifying.length} of ${candidates.length} stored historical profiles matched after every relaxation — under the ${MIN_HONEST_MATCHES}-profile honesty floor, so no median is shown (never fabricated)`,
    };
  }

  const ranked = [...qualifying]
    .map((c) => ({ c, score: closeness(c, t, active) }))
    .sort((a, b) => a.score - b.score)
    .slice(0, MAX_SHOWN)
    .map(({ c }) => ({ ...c, distanceNote: distanceNote(c, t, active) }));

  const medianRev = median(ranked.map((m) => m.forwardRevenueCagrPct));
  const medianEps = median(ranked.map((m) => m.forwardEpsCagrPct));
  const q1Eps = percentile(ranked.map((m) => m.forwardEpsCagrPct), 25);
  const q3Eps = percentile(ranked.map((m) => m.forwardEpsCagrPct), 75);

  const basis = [
    active.sector ? "same sector" : "any sector",
    `ROCE ${num(t.rocePct - 5)}–${num(t.rocePct + 5)}%`,
    active.growth ? `, growth ${num(t.revenueCagrPct - 5)}–${num(t.revenueCagrPct + 5)}%` : "",
  ].join("");

  return {
    n: ranked.length,
    matches: ranked,
    medianForwardRevenueCagrPct: medianRev,
    medianForwardEpsCagrPct: medianEps,
    q1ForwardEpsCagrPct: q1Eps,
    q3ForwardEpsCagrPct: q3Eps,
    sectorOnly: active.sector,
    relaxations,
    summary: `${ranked.length} companies like this one (${basis}) compounded earnings at a median ${num(medianEps)}%/yr over the following five years`,
    why,
    coverageNote: `${qualifying.length} of ${candidates.length} stored historical profiles matched the final bands — the ${ranked.length} closest shown (size bands are approximate: the stored market cap is the current value)`,
  };
}
