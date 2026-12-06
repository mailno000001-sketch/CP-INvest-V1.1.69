import type { HydratedHolding, PfSortKey, PfSortDir } from "./portfolio-view-types";

export const PORTFOLIO_TYPES: { v: string; label: string; desc: string }[] = [
  { v: "coffee-can", label: "Saurabh Mukherjea", desc: "Only strict Saurabh Mukherjea PASS businesses, held for the long haul" },
  { v: "quality", label: "Quality", desc: "Exceptional businesses first, price second" },
  { v: "value", label: "Value", desc: "Margin of safety demanded on every purchase" },
  { v: "custom", label: "Custom", desc: "Your own written discipline" },
];

export const PF_SORTS: { key: PfSortKey; label: string; defDir: PfSortDir; hint: string }[] = [
  { key: "name", label: "Name", defDir: "asc", hint: "Holding name A→Z" },
  { key: "alloc", label: "Allocation", defDir: "desc", hint: "Allocation % of the portfolio" },
  { key: "cost", label: "Cost", defDir: "desc", hint: "Purchase price ₹" },
  { key: "now", label: "Now", defDir: "desc", hint: "Current price ₹ — undisclosed always last" },
  { key: "dprice", label: "Δ price", defDir: "desc", hint: "Price change since purchase % — undisclosed always last" },
  { key: "valuation", label: "Valuation", defDir: "asc", hint: "Engine valuation verdict (Cheap → Fair → Expensive)" },
  { key: "mos", label: "MoS", defDir: "desc", hint: "Margin of safety % — undisclosed always last" },
  { key: "bq", label: "Quality", defDir: "desc", hint: "Business Quality score (BQ) — undisclosed always last" },
  { key: "cmpd", label: "Compounder", defDir: "desc", hint: "Compounder score — undisclosed always last" },
  { key: "risk", label: "Risk", defDir: "desc", hint: "Number of high-severity risk flags — undisclosed always last" },
  { key: "cc", label: "Saurabh Mukherjea", defDir: "asc", hint: "Saurabh Mukherjea status" },
  { key: "classification", label: "Class", defDir: "asc", hint: "Growth classification" },
];

const VAL_ORDER: Record<string, number> = { Cheap: 0, Fair: 1, Expensive: 2 };

const CC_ORDER: Record<string, number> = { "SAURABH MUKHERJEA PASS": 0, "NEAR PASS": 1, FAIL: 2 };

export function sortHoldings(rows: HydratedHolding[], key: PfSortKey, dir: PfSortDir): HydratedHolding[] {
  const sign = dir === "asc" ? 1 : -1;
  const num = (a: number | null, b: number | null): number => {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return (a - b) * sign;
  };
  const rankStr = (a: string | null | undefined, b: string | null | undefined, order: Record<string, number>): number => {
    const va = a != null && order[a] != null ? order[a] : null;
    const vb = b != null && order[b] != null ? order[b] : null;
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    return (va - vb) * sign;
  };
  return [...rows].sort((a, b) => {
    let d: number;
    if (key === "name") d = a.name.localeCompare(b.name, "en") * sign;
    else if (key === "alloc") d = (a.allocationPct - b.allocationPct) * sign;
    else if (key === "cost") d = (a.purchasePrice - b.purchasePrice) * sign;
    else if (key === "now") d = num(a.currentPrice, b.currentPrice);
    else if (key === "dprice") d = num(a.priceChangePct, b.priceChangePct);
    else if (key === "valuation") d = rankStr(a.valuationVerdict, b.valuationVerdict, VAL_ORDER);
    else if (key === "mos") d = num(a.marginOfSafetyPct, b.marginOfSafetyPct);
    else if (key === "bq") d = num(a.qualityScore, b.qualityScore);
    else if (key === "cmpd") d = num(a.compounderScore, b.compounderScore);
    else if (key === "risk") d = num(a.riskLevel, b.riskLevel);
    else if (key === "cc") d = rankStr(a.coffeeCanStatus, b.coffeeCanStatus, CC_ORDER);
    else if (key === "classification") {
      const va = (a.classification ?? "").trim();
      const vb = (b.classification ?? "").trim();
      if (!va && !vb) d = 0;
      else if (!va) d = 1;
      else if (!vb) d = -1;
      else d = va.localeCompare(vb, "en") * sign;
    } else d = 0;
    if (d !== 0) return d;
    return a.ticker.localeCompare(b.ticker, "en");
  });
}

export function statusShort(s: string): string {
  switch (s) {
    case "THESIS STRENGTHENED": return "Strengthened";
    case "THESIS UNCHANGED": return "Unchanged";
    case "THESIS WEAKENING": return "Weakening";
    case "THESIS BROKEN": return "Broken";
    default: return "N/A";
  }
}

export const STATUS_TONE: Record<string, string> = {
  "THESIS STRENGTHENED": "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "THESIS UNCHANGED": "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "THESIS WEAKENING": "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "THESIS BROKEN": "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  "INSUFFICIENT DATA": "border-term-wash/40 bg-term-wash/15 text-term-muted",
};

export const DIRECTION_TONE: Record<string, { dot: string; text: string }> = {
  strengthened: { dot: "bg-emerald-400", text: "text-emerald-700 dark:text-emerald-300" },
  unchanged: { dot: "bg-teal-400", text: "text-teal-700 dark:text-teal-300" },
  weakened: { dot: "bg-amber-400", text: "text-amber-700 dark:text-amber-300" },
  broken: { dot: "bg-rose-400", text: "text-rose-700 dark:text-rose-300" },
  unavailable: { dot: "bg-term-faintest", text: "text-term-faint" },
};

export function sizingCapBadge(capped: "none" | "max-position" | "adv-liquidity" | "min-cut"): { label: string; cls: string; tip: string } | null {
  if (capped === "max-position") return { label: "Cap 20%", cls: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300", tip: "No single position above 20% of capital — the cap removed the extra weight" };
  if (capped === "min-cut") return { label: "Min cut", cls: "border-term-border bg-term-inset text-term-subtle", tip: "The weight fell under the 2% minimum and was cut" };
  if (capped === "adv-liquidity") return { label: "ADV liq", cls: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300", tip: "Capped by how much actually trades per day" };
  return null;
}

export const volTone = (v: number | null) =>
  v == null
    ? "text-term-faint"
    : v >= 45
      ? "text-rose-700 dark:text-rose-300"
      : v >= 30
        ? "text-amber-700 dark:text-amber-300"
        : "text-term-muted";

export const JOURNAL_ACTION_TONE: Record<string, string> = {
  BUY: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  ADD: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  SELL: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  REDUCE: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
};

export const JOURNAL_GRADE_TONE: Record<string, string> = {
  RIGHT: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  WRONG: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  MIXED: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  PENDING: "border-term-border bg-term-faint text-term-muted",
};

export const convictionStars = (n: number): string => "★".repeat(Math.max(0, Math.min(5, n))) + "☆".repeat(Math.max(0, 5 - n));

export function fmtInrCompact(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "" : "−"}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`;
}
