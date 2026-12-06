export function fmtCr(v: number | null | undefined, opts?: { compact?: boolean }): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  if (opts?.compact) {
    const abs = Math.abs(v);
    if (abs >= 100000) return `₹${(v / 100000).toFixed(2)}L cr`;
    if (abs >= 1000) return `₹${(v / 1000).toFixed(1)}k cr`;
    return `₹${v.toFixed(0)} cr`;
  }
  return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })} cr`;
}

export function fmtNum(v: number | null | undefined, dp = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";

  const roundsToZero = Number(v.toFixed(dp)) === 0;
  return (roundsToZero ? 0 : v).toLocaleString("en-IN", { maximumFractionDigits: dp, minimumFractionDigits: 0 });
}

export function fmtPct(v: number | null | undefined, dp = 1, signed = false): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";

  const raw = v.toFixed(dp);
  const s = /^-0(\.0+)?$/.test(raw) ? raw.slice(1) : raw;
  if (signed && v > 0) return `+${s}%`;
  return `${s}%`;
}

export function fmtX(v: number | null | undefined, dp = 1): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v.toFixed(dp)}×`;
}

export function fmtPrice(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 1 })}`;
}

export function fmtINR(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}

export function fmtScore(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return String(Math.round(v));
}

export function nullNote(label = "Data unavailable"): string {
  return label;
}

export function scoreTone(score: number | null | undefined): string {
  if (score === null || score === undefined) return "text-term-subtle";
  if (score >= 85) return "text-emerald-700 dark:text-emerald-400";
  if (score >= 70) return "text-teal-700 dark:text-teal-300";
  if (score >= 55) return "text-amber-700 dark:text-amber-300";
  if (score >= 40) return "text-orange-700 dark:text-orange-400";
  return "text-rose-700 dark:text-rose-400";
}

export function scoreBg(score: number | null | undefined): string {
  if (score === null || score === undefined) return "bg-term-inset text-term-subtle";
  if (score >= 85) return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/30";
  if (score >= 70) return "bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/30";
  if (score >= 55) return "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30";
  if (score >= 40) return "bg-orange-500/15 text-orange-700 dark:text-orange-400 border-orange-500/30";
  return "bg-rose-500/15 text-rose-700 dark:text-rose-400 border-rose-500/30";
}

export function saurabhMukherjeaTone(status: string): string {
  switch (status) {
    case "SAURABH MUKHERJEA PASS":
      return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40";
    case "NEAR PASS":
      return "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40";
    case "FAIL":
      return "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40";
    default:
      return "bg-term-wash/15 text-term-muted border-term-wash/40";
  }
}

export function severityTone(s: string): string {
  if (s === "high") return "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40";
  if (s === "medium") return "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40";
  return "bg-term-wash/15 text-term-muted border-term-wash/40";
}

export function pctTone(v: number | null | undefined, good: "high" | "low" = "high"): string {
  if (v === null || v === undefined) return "text-term-subtle";
  if (good === "high") {
    if (v >= 15) return "text-emerald-700 dark:text-emerald-400";
    if (v >= 0) return "text-amber-700 dark:text-amber-300";
    return "text-rose-700 dark:text-rose-400";
  }
  if (v <= 0.3) return "text-emerald-700 dark:text-emerald-400";
  if (v <= 1) return "text-amber-700 dark:text-amber-300";
  return "text-rose-700 dark:text-rose-400";
}

const VERDICT_LADDER: Record<string, string> = {
  "Exceptional Compounder": "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "Quality Compounder": "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "Saurabh Mukherjea Candidate": "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "Quality at Reasonable Price": "border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  "Value Opportunity": "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  Watchlist: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "High Risk": "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  "Insufficient Data": "border-term-border-strong bg-term-inset text-term-subtle",
};

export function classificationTone(c: string | null | undefined): string {
  if (!c) return "border-term-border-strong bg-term-inset text-term-subtle";
  return VERDICT_LADDER[c] ?? "border-term-border-strong bg-term-inset text-term-subtle";
}

export function classificationTextTone(c: string | null | undefined): string {
  if (!c) return "text-term-subtle";
  switch (c) {
    case "Exceptional Compounder":
    case "Value Opportunity":
      return "text-emerald-700 dark:text-emerald-300";
    case "Quality Compounder":
    case "Saurabh Mukherjea Candidate":
    case "Quality at Reasonable Price":
      return "text-teal-700 dark:text-teal-300";
    case "Watchlist":
      return "text-amber-700 dark:text-amber-300";
    case "High Risk":
      return "text-rose-700 dark:text-rose-300";
    default:
      return "text-term-subtle";
  }
}

export function isClassification(c: string | null | undefined): boolean {
  return c != null && c in VERDICT_LADDER;
}

export function classificationShort(c: string | null | undefined): string {
  switch (c) {
    case "Exceptional Compounder": return "EXCEPTIONAL";
    case "Quality at Reasonable Price": return "QRP";
    case "Quality Compounder": return "QUALITY";
    case "Saurabh Mukherjea Candidate": return "SM CAND";
    case "Value Opportunity": return "VALUE";
    case "Watchlist": return "WATCHLIST";
    case "High Risk": return "HIGH RISK";
    case "Insufficient Data": return "NO DATA";
    default: return "—";
  }
}

export function fmtDataBytes(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n)) return "unknown";
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}
