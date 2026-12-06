import { fmtPct } from "@/lib/format";
import type { FundSweepResultLite } from "./mutual-fund-view-types";

export const PAGE_SIZE = 50;

export const RISK_LEVELS = ["Low", "Low to Moderate", "Moderate", "Moderately High", "High", "Very High"];

export const MIN_SCORE_COVERAGE = 50;

export const SORT_KEYS: Array<{ v: string; l: string }> = [
  { v: "score", l: "Engine score" },
  { v: "return3y", l: "3Y CAGR" },
  { v: "return5y", l: "5Y CAGR" },
  { v: "return1y", l: "1Y return" },
  { v: "aum", l: "Size (AUM)" },
  { v: "expense", l: "Expense ratio" },
  { v: "nav", l: "NAV (unit price)" },
  { v: "risk", l: "Risk grade" },
  { v: "house", l: "Fund house" },
  { v: "inception", l: "Inception year" },
  { v: "name", l: "Scheme name" },
];

export function fmtAgo(iso: string | null | undefined): string {
  if (!iso) return "never";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "never";
  const ms = Date.now() - t;
  if (ms < 60_000) return "just now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 60) return `${days}d ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

export function hostnameOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

export function msSweepNote(f: FundSweepResultLite | undefined): string {
  const parts: string[] = [];
  const ai = f?.aiSearches ?? 0;
  parts.push(ai === 0 ? "no AI searches needed" : `${ai} AI search${ai === 1 ? "" : "es"}`);
  if ((f?.searchesSaved ?? 0) > 0) parts.push(`${f?.searchesSaved} saved by the website registry`);
  if ((f?.fetchesSkipped ?? 0) > 0) parts.push(`${f?.fetchesSkipped} repeat fetch${f?.fetchesSkipped === 1 ? "" : "es"} skipped`);
  const cf = f?.completeFlags ?? 0;
  if (cf > 0) parts.push(`${cf} fund${cf === 1 ? "" : "s"} fully served by one website`);
  const gaps = f?.fundsWithGaps ?? 0;
  if (gaps > 0) parts.push(`${gaps} still missing some field${gaps === 1 ? "" : "s"}`);
  if (f?.stillMissing && f.stillMissing.length > 0) parts.push(`still missing: ${f.stillMissing.join(", ")}`);
  if (f?.sourcesServed && f.sourcesServed.length > 0) {
    parts.push(`websites used: ${f.sourcesServed.map((s) => `${s.sourceId} ${s.funds}`).join(", ")}`);
  }
  return parts.join(" · ");
}

export const scoreBarTone = (score: number | null): string =>
  score == null
    ? "bg-term-inset"
    : score >= 70
      ? "bg-emerald-500"
      : score >= 50
        ? "bg-teal-500"
        : score >= 35
          ? "bg-amber-500"
          : "bg-rose-500";

export function riskChipClass(risk: string | null): string {
  const r = risk?.toLowerCase() ?? "";
  if (r === "very high") return "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300";
  if (r === "high" || r === "moderately high") return "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300";
  if (r === "moderate") return "border-term-border-strong bg-term-inset text-term-muted";
  if (r === "low" || r === "moderately low" || r === "very low") return "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300";
  return "border-term-border-strong bg-term-inset text-term-muted";
}

export const OUTLOOK_TONE: Record<string, string> = {
  FAVOURABLE: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  NEUTRAL: "border-term-border-strong bg-term-inset text-term-muted",
  CAUTION: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "INSUFFICIENT DATA": "border-term-border-strong bg-term-inset text-term-subtle",
};

export const CONVICTION_TONE: Record<string, string> = {
  HIGH: "text-emerald-700 dark:text-emerald-300",
  MEDIUM: "text-teal-700 dark:text-teal-300",
  LOW: "text-term-subtle",
};

export function vsMedian(value: number | null, medianVal: number | null): string {
  if (value != null && medianVal != null) {
    const d = value - medianVal;
    return `${d >= 0 ? "+" : ""}${d.toFixed(1)}pp vs median ${fmtPct(medianVal, 1)}`;
  }
  if (medianVal != null) return `category median ${fmtPct(medianVal, 1)} (fund —)`;
  return "category median —";
}

export function fmtInr(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}

export function fmtInrSigned(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const rounded = Math.round(Math.abs(v) * 100) / 100;
  return `${v < 0 ? "−" : "+"}₹${rounded.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function pnlTone(v: number | null | undefined): string | undefined {
  if (v === null || v === undefined || !Number.isFinite(v)) return undefined;
  if (v > 0) return "text-emerald-700 dark:text-emerald-300";
  if (v < 0) return "text-rose-700 dark:text-rose-300";
  return "text-term-subtle";
}

export const TAB_TRIGGER_BASE =
  "h-8 flex-none gap-2 whitespace-nowrap rounded-none border-x-0 border-t-0 border-b-2 border-transparent px-4 text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg dark:text-term-subtle data-[state=active]:bg-term-surface data-[state=active]:shadow-none dark:data-[state=active]:bg-term-surface";

export const MASTER_KIND_BG: Record<string, string> = {
  good: "bg-emerald-500/15 text-emerald-700 border-emerald-500/30 dark:text-emerald-300",
  warn: "bg-amber-500/15 text-amber-700 border-amber-500/30 dark:text-amber-300",
  bad: "bg-rose-500/15 text-rose-700 border-rose-500/30 dark:text-rose-300",
  neutral: "bg-term-inset text-term-subtle border-term-border-strong",
};

export function masterBarTone(score: number | null): string {
  if (score === null) return "bg-term-faintest";
  if (score >= 70) return "bg-emerald-500";
  if (score >= 50) return "bg-amber-500";
  return "bg-rose-500";
}

export const MASTER_RULE_COVERAGE: Record<string, { measured: string; gaps: string; principles: string }> = {
  "monika-halan": {
    measured:
      "MFI-003 scheme diversification floor (≥25 holdings — 'each scheme holds between 25 and 50', all categories) · MFI-009 closed-end schemes fail · MFI-010 growth option, not IDCW (the 10%-tax-slab exception is investor-specific, not measurable on the fund) · MFI-012 direct plan (cheaper by 25 bps–1 pp) · MFI-017 fund-of-funds double-expense flag · MFI-022a the TER-slab value test (AUM >₹10,000 cr + ER hugging the slab cap = fail; above the slab ceiling = penalty) · MFI-022b active premium ≥4pp vs the category · MFI-025 category ER ceilings (liquid 1 · debt 1.5 · equity 3%) · MFI-031a debt must sit low (1–2) on the Risk-o-Meter · MFI-031b debt picked on past high returns = the credit-risk red flag (≥+5pp vs category) · MFI-034 beta discipline (95–105 = closet-indexer fail · >105 neutral · <95 pass) · MFI-037 the five-metric risk filter (standard deviation low · alpha high · beta low · Sharpe high · Sortino high vs the category peer medians, ≥3-of-5) · MFI-054 consistency across 3Y + 5Y vs the category · MFI-055 a negative 1-year return reads neutral (a flag, not a fail) · MFI-060 the 5-year record floor · MFI-063 active funds must show positive excess returns vs the category (the benchmark-TRI read is an open data gap — see gaps) · MFI-066 index funds only, no ETFs (the funnel's step 1) · MFI-067 bellwether index only (Nifty 50 / Sensex, no bespoke index names) · MFI-068 AUM ≥₹500 cr · MFI-069 ER ≤ 20 bps (≤1% neutral) · MFI-070 tracking error ≤ 0.10%",
    gaps: "MFI-054's full form runs the tables at 20/15/10/5/3 years and drops any fund outside the top two quartiles in at least three of the five — the stored surface carries only 1Y/3Y/5Y, so the two storable windows are measured (disclosed) · MFI-063's full form compares the active fund against its own total-return-index benchmark with a cost gap — no benchmark-TRI series is stored, so the category-median excess read stands in (disclosed) · the six-parameter product screen (needs lock-in/exit-cost fields) · return interrogation 3/5/10-year asks (displayed, not scored) · exit-load patterns by category (no stored load field) · the five-step active selection (rating-firm quartile data not stored) · money-market add-ons (Risk-o-Meter change history not stored) · the tracking-error cut runs on the COMPUTED proxy (the fund's stored NAV vs its mapped benchmark), not the book's own AMFI-published tracking-error table (that AMFI TE ingest is still open)",
    principles: "three-source validation (Mint50 + Value Research + Morningstar) · no-lock-in/portability · SWP discipline · SIP setup rules · rebalancing triggers + the fresh-money method · no category rotation — stay invested · flat-fee advisers, never % of assets",
  },
};

export function styleWatchStatusTone(status: string): string {
  switch (status) {
    case "STABLE":
      return "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300";
    case "DRIFTING":
      return "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300";
    case "MANAGER UNPROVEN":
      return "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300";
    default:
      return "border-term-border-strong bg-term-inset text-term-faint";
  }
}
