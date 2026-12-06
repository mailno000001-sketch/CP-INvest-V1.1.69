import { ENGINES, type EngineSpec } from "./registry";

export const APP_IMPROVEMENT_DESCRIPTION =
  "Self App Improvement Engine — while the app runs, probes every layer (API health, fetch reliability, website integration, engine automation, test coverage, feature gaps) and logs prioritized improvement suggestions with evidence — what to improve in the app and which functions are missing. Data completeness is SHOWN as honest status, never suggested (v4.12 owner rule: importing data is your decision, not an app improvement); safe data repairs are auto-applied, code-level ideas are left for the owner to decide. Full-app coverage: every detector area maps to a real subsystem.";

export type ImprovementArea =
  | "api-health"
  | "data-completeness"
  | "fetch-reliability"
  | "website-integration"
  | "engine-automation"
  | "test-sync"
  | "feature-gap";

const IMPROVEMENT_AREAS: ImprovementArea[] = [
  "api-health",
  "data-completeness",
  "fetch-reliability",
  "website-integration",
  "engine-automation",
  "test-sync",
  "feature-gap",
];

export type Impact = "high" | "medium" | "low";
export type Effort = "small" | "medium" | "large";

export interface SuggestionInput {
  area: ImprovementArea;

  key: string;
  title: string;
  detail: string;
  impact: Impact;
  effort: Effort;

  evidence?: Record<string, unknown> | null;
}

export interface ImprovementPassResult {
  ranAt: string;
  reason: "manual" | "scheduled" | "boot";
  suggestionsOpen: number;
  suggestionsNew: number;
  autoApplied: number;

  areaSummaries: Array<{ area: ImprovementArea; note: string }>;
}

export interface ImprovementStatus {
  score: number;
  verdict: "IMPROVABLE" | "GOOD" | "EXCELLENT";
  open: number;
  autoApplied: number;
  dismissed: number;
  lastPass: ImprovementPassResult | null;
}

const IMPACT_RANK: Record<Impact, number> = { high: 3, medium: 2, low: 1 };
const EFFORT_RANK: Record<Effort, number> = { small: 1, medium: 2, large: 3 };

export function improvementScore(open: Array<{ area: string; impact: string }>): number {
  const perArea = new Map<string, number>();
  for (const a of IMPROVEMENT_AREAS) perArea.set(a, 100);
  for (const s of open) {
    if (!perArea.has(s.area)) continue;
    const cur = perArea.get(s.area) ?? 100;
    const penalty = s.impact === "high" ? 40 : s.impact === "medium" ? 20 : 5;
    perArea.set(s.area, Math.max(0, cur - penalty));
  }
  const total = [...perArea.values()].reduce((n, x) => n + x, 0);
  return Math.round(total / IMPROVEMENT_AREAS.length);
}

export function improvementVerdict(score: number): ImprovementStatus["verdict"] {
  return score >= 95 ? "EXCELLENT" : score >= 80 ? "GOOD" : "IMPROVABLE";
}

export function prioritizeSuggestions<T extends SuggestionInput>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    const d = IMPACT_RANK[b.impact] - IMPACT_RANK[a.impact];
    if (d !== 0) return d;
    const e = EFFORT_RANK[a.effort] - EFFORT_RANK[b.effort];
    if (e !== 0) return e;
    const ka = `${a.area}/${a.key}`;
    const kb = `${b.area}/${b.key}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

export function suggestionIdentity(s: SuggestionInput): string {
  return `${s.area}:${s.key}`;
}

export function onDemandFetchEngines(engines: EngineSpec[] = ENGINES): EngineSpec[] {
  const FETCH_WORDS = /fetch|sweep|track|import|backfill|search|scrape|collector|pipeline/i;
  const NEVER_AUTO =
    /never automatically|owner's explicit confirm|double-confirm|nothing to run or schedule|runs on user input/i;
  const ZERO_NETWORK = /zero network|zero tokens|pure local read|pure math|no network/i;
  return engines.filter(
    (e) =>
      !e.auto &&
      FETCH_WORDS.test(e.purpose) &&
      !NEVER_AUTO.test(e.autoNote ?? "") &&
      !ZERO_NETWORK.test(e.purpose) &&
      !ZERO_NETWORK.test(e.autoNote ?? "") &&
      !/wipe/i.test(e.purpose),
  );
}

export function enginesWithoutTests(engines: EngineSpec[] = ENGINES): EngineSpec[] {
  return engines.filter(
    (e) => e.testFile === null && !/pure type|type contract|shared type|manifest/i.test(e.purpose),
  );
}

export interface EngineCensus {

  auto: number;

  userInput: number;

  manual: number;

  typeContract: number;

  onDemand: number;
  total: number;

  note: string;
}

export function autoEngineCensus(engines: EngineSpec[] = ENGINES): EngineCensus {
  const auto = engines.filter((e) => e.auto).length;
  const rest = engines.filter((e) => !e.auto);
  const userInput = rest.filter((e) => /runs on user input/i.test(e.autoNote ?? "")).length;
  const typeContract = rest.filter((e) => /nothing to run or schedule/i.test(e.autoNote ?? "")).length;
  const manual = rest.length - userInput;
  const total = engines.length;
  const note =
    `${auto}/${total} registry engines run automatically · ${userInput} run on user input (by design) · ` +
    `${manual} destructive/manual` +
    (typeContract > 0 ? ` · ${typeContract} type-contract (nothing to run)` : "");
  return { auto, userInput, manual, typeContract, onDemand: total - auto, total, note };
}
