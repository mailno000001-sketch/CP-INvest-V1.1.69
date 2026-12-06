export const fmt = (n: number | null | undefined, dp = 1): string =>
  n === null || n === undefined || !Number.isFinite(n) ? "—" : n.toFixed(dp);
export const fmtSigned = (n: number | null | undefined, dp = 1): string =>
  n === null || n === undefined || !Number.isFinite(n) ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(dp)}%`;
export const toneOf = (n: number | null | undefined): string =>
  n == null ? "text-term-subtle" : n >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300";

export const CONF_TONE: Record<string, string> = {
  HIGH: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  MEDIUM: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  LOW: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
};

export const DIR_TONE: Record<string, string> = {
  bullish: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  bearish: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  neutral: "border-term-border bg-term-faint text-term-muted",
};

export const BREAKER_TONE: Record<string, string> = {
  TRIGGERED: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  WATCH: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "NOT TRIGGERED": "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "DATA UNAVAILABLE": "border-term-border-strong bg-term-faint text-term-faint",
};

export const JOURNAL_ACTION_CHOICES: Array<{ v: "BUY" | "SELL" | "ADD" | "REDUCE"; hint: string }> = [
  { v: "BUY", hint: "A new delivery position (real shares in the demat — never F&O)" },
  { v: "SELL", hint: "Exiting (fully or mostly) a held position" },
  { v: "ADD", hint: "Adding to an existing position (a resize, not a new directional call)" },
  { v: "REDUCE", hint: "Trimming an existing position (a resize, not a new directional call)" },
];

export function fmtInr(v: number): string {
  if (!Number.isFinite(v)) return "—";
  if (v >= 1e7) return `₹${(v / 1e7).toFixed(v >= 1e9 ? 0 : 2)} Cr`;
  if (v >= 1e5) return `₹${(v / 1e5).toFixed(v >= 1e6 ? 0 : 2)} L`;
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}
