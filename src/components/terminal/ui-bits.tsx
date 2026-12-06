"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { ChevronDown, Info, CheckCircle2, RotateCw, AlertTriangle, XCircle, Clock, HelpCircle, Ban, Minus, ArrowUpRight, ArrowDownRight } from "lucide-react";
import { motion } from "framer-motion";
import { FadeIn } from "./motion-bits";
import { fmtINR, fmtPct } from "@/lib/format";

export function SectionCard({
  num,
  title,
  subtitle,
  actions,
  children,
  className,
  id,
  collapsible = false,
  defaultOpen = true,
  openSignal = 0,
  closeSignal = 0,
}: {
  num?: number | string | null;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  id?: string;
  collapsible?: boolean;
  defaultOpen?: boolean;
  openSignal?: number;
  closeSignal?: number;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  React.useEffect(() => {
    if (openSignal > 0) setOpen(true);
  }, [openSignal]);
  React.useEffect(() => {
    if (closeSignal > 0) setOpen(false);
  }, [closeSignal]);
  const headerId = id ? `${id}-header` : undefined;
  const regionId = id ? `${id}-region` : undefined;
  return (
    <FadeIn className={cn("min-w-0 rounded-lg border border-term-border bg-term-surface shadow-xs transition-colors", collapsible ? "p-0" : "p-4 sm:p-5", className)}>
    <section
      id={id}
      aria-labelledby={collapsible ? headerId : undefined}
    >
      <div
        className={cn(
          "flex flex-wrap items-baseline gap-x-3 gap-y-1",
          collapsible ? "cursor-pointer select-none px-4 py-4 hover:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50 sm:px-5 sm:py-4" : "mb-4",
        )}
        onClick={collapsible ? () => setOpen((o) => !o) : undefined}
        onKeyDown={
          collapsible
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  setOpen((o) => !o);
                }
              }
            : undefined
        }
        tabIndex={collapsible ? 0 : undefined}
        role={collapsible ? "button" : undefined}
        aria-expanded={collapsible ? open : undefined}
        aria-controls={collapsible ? regionId : undefined}
      >
        {num !== undefined && num !== null && (
          <span className="font-mono text-12 font-semibold text-teal-600/90 dark:text-teal-400/90">
            {String(num).padStart(2, "0")}
          </span>
        )}
        <h3 id={headerId} className="text-15 font-semibold leading-tight text-term-fg">
          {title}
        </h3>
        {subtitle && !collapsible && <p className="text-13 text-term-subtle">{subtitle}</p>}
        <span className={cn("flex items-center gap-2", "ml-auto")}>
          {actions}
          {collapsible && (
            <span className="inline-flex items-center gap-1 text-12 font-medium text-teal-700 dark:text-teal-300" aria-hidden>
              {open ? "Hide" : "Details"}
              <ChevronDown className={cn("h-4 w-4 transition-transform", open ? "" : "-rotate-90")} />
            </span>
          )}
        </span>
      </div>
      {(!collapsible || open) && (
        <div
          id={regionId}
          className={cn(collapsible && "border-t border-term-border/60 px-4 pb-4 pt-4 sm:px-5 sm:pb-5 sm:pt-5")}
        >
          {collapsible && subtitle && <p className="mb-2 text-13 text-term-subtle">{subtitle}</p>}
          {children}
        </div>
      )}
    </section>
    </FadeIn>
  );
}

export function WhyExpander({
  label = "Why?",
  why,
  evidence,
  missing,
  defaultOpen = false,
}: {
  label?: string;
  why: string;
  evidence?: string[];
  missing?: string[];
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 text-12 font-medium text-teal-700 dark:text-teal-400 hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-md px-1"
      >
        <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
        {label}
      </button>
      {open && (
        <motion.div
          initial={{ opacity: 0, y: -3 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16, ease: [0.25, 0.46, 0.45, 0.94] }}
          className="mt-2 space-y-2 rounded-md border border-term-border bg-term-inset p-3 text-13 leading-relaxed text-term-muted"
        >
          <p>{why}</p>
          {evidence && evidence.length > 0 && (
            <ul className="space-y-1 font-mono text-13 text-term-subtle">
              {evidence.map((e, i) => (
                <li key={i}>· {e}</li>
              ))}
            </ul>
          )}
          {missing && missing.length > 0 && (
            <p className="text-13 text-amber-700/90 dark:text-amber-300/90">
              Data unavailable: {missing.join(", ")} — scoring weight was redistributed, not guessed.
            </p>
          )}
        </motion.div>
      )}
    </div>
  );
}

export function Stat({
  label,
  value,
  sub,
  tone,
  mono = true,
  className,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: string;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("rounded-md border border-term-border bg-term-inset px-3 py-3", className)}>
      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">{label}</div>
      <div className={cn("mt-1 text-15 font-semibold leading-tight tabular-nums [overflow-wrap:anywhere]", mono && "font-mono", tone ?? "text-term-fg")}>
        {value}
      </div>
      {sub && <div className="mt-1 text-12 text-term-subtle [overflow-wrap:anywhere]">{sub}</div>}
    </div>
  );
}

export function Badge({
  children,
  className,
  title,
}: {
  children: React.ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-12 font-medium whitespace-nowrap",
        "border-term-border-strong bg-term-inset text-term-muted",
        className
      )}
    >
      {children}
    </span>
  );
}

export function MetricCell({ v, children }: { v: number | null | undefined; children: React.ReactNode }) {
  if (v === null || v === undefined) {
    return (
      <span
        className="inline-flex items-center gap-1 text-term-faint"
        title="Data unavailable — never fabricated. Usual causes: the public source (screener.in / Yahoo) publishes nothing for this company or year (common for recently listed, BSE-only, renamed or thinly covered companies), or the year predates what free sources serve. It fills in automatically as the import / deep-history pilots find a real source — Settings → Data depth & history → EXTEND HISTORY runs a batch immediately."
      >
        —<Info className="h-3 w-3 text-term-faint" />
      </span>
    );
  }
  return <>{children}</>;
}

export function SkeletonRows({ rows = 4, ariaLabel }: { rows?: number; ariaLabel?: string }) {
  return (
    <div
      className="overflow-hidden rounded-lg border border-term-border bg-term-surface"
      role="status"
      aria-label={ariaLabel ?? "Loading"}
    >
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="flex items-center gap-3 border-b border-term-border/40 px-4 py-3 last:border-0"
        >
          <div className="h-4 w-24 shrink-0 animate-pulse rounded-md bg-term-inset" style={{ animationDelay: `${-i * 150}ms` }} />
          <div className="h-4 w-40 max-w-[45%] animate-pulse rounded-md bg-term-inset" style={{ animationDelay: `${-i * 220}ms` }} />
          <div className="ml-auto h-4 w-14 shrink-0 animate-pulse rounded-md bg-term-inset" style={{ animationDelay: `${-i * 300}ms` }} />
        </div>
      ))}
    </div>
  );
}

export function ScoreBar({ score, max, toneClass }: { score: number; max: number; toneClass: string }) {
  const pct = max > 0 ? Math.min(100, (score / max) * 100) : 0;
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-term-inset">
      <div className={cn("h-full rounded-full", toneClass)} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function FilterGroup({
  title,
  children,
  defaultOpen = false,
}: {
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div className="border-b border-term-border last:border-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between py-3 text-left text-12 font-semibold uppercase tracking-wider text-term-faint hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-md"
      >
        {title}
        <ChevronDown className={cn("h-4 w-4 text-term-faint transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="pb-3 space-y-3">{children}</div>}
    </div>
  );
}

export function RangeInput({
  label,
  min,
  max,
  onMin,
  onMax,
  placeholder = ["min", "max"],
}: {
  label: string;
  min?: number;
  max?: number;
  onMin: (v: number | undefined) => void;
  onMax: (v: number | undefined) => void;
  placeholder?: [string, string];
}) {
  const parse = (s: string): number | undefined => {
    const t = s.trim();
    if (t === "") return undefined;
    const n = Number(t);
    return Number.isFinite(n) ? n : undefined;
  };
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-13 font-medium text-term-muted">{label}</span>
        {(min !== undefined || max !== undefined) && (
          <button
            type="button"
            onClick={() => {
              onMin(undefined);
              onMax(undefined);
            }}
            className="rounded-md text-12 font-medium text-term-faint hover:text-rose-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-rose-300"
          >
            Clear
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <input
          type="number"
          inputMode="decimal"
          value={min ?? ""}
          onChange={(e) => onMin(parse(e.target.value))}
          placeholder={placeholder[0]}
          aria-label={`${label} minimum`}
          className="h-9 w-full rounded-md border border-input bg-term-bg px-2 text-13 tabular-nums text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
        <input
          type="number"
          inputMode="decimal"
          value={max ?? ""}
          onChange={(e) => onMax(parse(e.target.value))}
          placeholder={placeholder[1]}
          aria-label={`${label} maximum`}
          className="h-9 w-full rounded-md border border-input bg-term-bg px-2 text-13 tabular-nums text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      </div>
    </div>
  );
}

export function fmtSweep(iso: string | null | undefined, invalid = "never"): string {
  if (!iso) return invalid;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return invalid;
  return d.toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

export function fmtDay(dateKey: string, occurredAt: string): string {
  const d = new Date(occurredAt);
  if (Number.isNaN(d.getTime())) return dateKey;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short" });
}

export function fmtSourceDomain(source: string): string {
  const m = source.match(/\(([^()]+)\)\s*$/);
  const inner = (m ? m[1] : source).replace(/^www\./, "");
  return inner.includes(".") ? inner : source;
}

export function rfCiteTooltip(cite: string): string {
  const bookOf = (part: string): string => {
    if (part.startsWith("OU R&F")) return "One Up on Wall Street";
    if (part.startsWith("BTS R&F")) return "Beating the Street";
    if (part.startsWith("II R&F")) return "The Defensive Strength composite";
    if (part.startsWith("SA R&F")) return "Security Analysis";
    if (part.startsWith("CC")) return "Coffee Can Investing";
    if (part.startsWith("CS")) return "Common Stocks and Uncommon Profits";
    if (part.startsWith("LTM")) return "Let's Talk Money";
    return "the R&F library";
  };
  const books = [...new Set(cite.split(" · ").map(bookOf))];
  const plural = cite.includes(" · ") ? "rules" : "rule";
  return `R&F book ${plural} — ${books.join(" + ")} (the protected R&F library)`;
}

export function DetailMetric({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return (
    <div className="rounded-md border border-term-border bg-term-inset/40 px-3 py-2">
      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">{label}</div>
      <div className={cn("mt-1 font-mono text-13 font-semibold tabular-nums", tone ?? "text-term-fg")}>{value}</div>
      {sub && <div className="mt-1 text-12 leading-snug text-term-faint">{sub}</div>}
    </div>
  );
}

export function MetricTile({
  label,
  value,
  sub,
  tone,
  children,
  compact = false,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  tone?: string;
  children?: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div className={compact ? "rounded-md border border-term-border bg-term-inset px-3 py-2" : "rounded-md border border-term-border bg-term-inset px-3 py-3"}>
      <div className="text-11 font-medium uppercase tracking-wider text-term-faint">{label}</div>
      <div className={cn("mt-1 font-mono text-lg font-semibold leading-tight tabular-nums [overflow-wrap:anywhere]", tone ?? "text-term-fg")}>{value}</div>
      {sub && <div className={cn("mt-1 text-12 text-term-faint", !compact && "leading-snug")}>{sub}</div>}
      {children}
    </div>
  );
}

export function TileSkeleton({ gridClass, tiles, tileClass }: { gridClass: string; tiles: number; tileClass: string }) {
  return (
    <div className={cn("gap-3", gridClass)} aria-hidden>
      {Array.from({ length: tiles }).map((_, i) => (
        <div key={i} className={cn("animate-pulse rounded-md border border-term-border bg-term-inset/60", tileClass)} />
      ))}
    </div>
  );
}

export interface ExitSignalLite {
  kind: "HOLDING" | "WATCHLIST";
  holdingId?: string;
  ticker: string;
  name: string;
  signal: "HOLD" | "HOLD & ACCUMULATE" | "REVIEW SOON" | "EXIT REVIEW";
  conviction: "high" | "medium" | "low";
  holdHorizonMonths: number | null;
  reasons: string[];
  plainEnglish: string;
}

const SIGNAL_TONE: Record<string, string> = {
  HOLD: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "HOLD & ACCUMULATE": "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "REVIEW SOON": "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "EXIT REVIEW": "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

const SIGNAL_LABEL: Record<string, string> = {
  HOLD: "Hold",
  "HOLD & ACCUMULATE": "Hold & add",
  "REVIEW SOON": "Review soon",
  "EXIT REVIEW": "Exit review",
};

export function signalBadgeTone(s: string): string {
  if (s === "EXIT REVIEW") return "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  if (s === "REVIEW SOON") return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  if (s === "HOLD & ACCUMULATE") return "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300";
  return "border-term-border bg-term-inset text-term-muted";
}

function signalHorizonText(months: number | null): string {
  if (months == null) return "horizon n/a";
  if (months === 0) return "review now";
  return `\u2248 ${months} mo`;
}

export function SignalChip({ item, loading }: { item: ExitSignalLite | null; loading: boolean }) {
  if (loading) {
    return <span className="inline-block rounded-md border border-term-border bg-term-inset px-2 py-1 font-mono text-12 text-term-faint">…</span>;
  }
  if (!item) {
    return (
      <span
        className="inline-block rounded-md border border-term-border bg-term-inset px-2 py-1 font-mono text-12 text-term-faint"
        title="Signals unavailable — the signal service could not be reached. Review decisions remain yours; nothing is guessed."
      >
        signals unavailable
      </span>
    );
  }
  const tooltip = `${item.plainEnglish}\n\n${item.reasons.map((r, i) => `${i + 1}. ${r}`).join("\n")}`;
  return (
    <div className="flex flex-col items-end gap-1">
      <span
        className={cn("inline-block rounded-md border px-2 py-1 font-mono text-12 font-semibold whitespace-nowrap", SIGNAL_TONE[item.signal] ?? "")}
        title={tooltip}
      >
        {SIGNAL_LABEL[item.signal] ?? item.signal}
      </span>
      <span className="text-12 text-term-faint" title={`Conviction: ${item.conviction}`}>
        {signalHorizonText(item.holdHorizonMonths)}
      </span>
    </div>
  );
}

export function useExitSignals(keyOf: (it: ExitSignalLite) => string | null): Map<string, ExitSignalLite> | "failed" | null {
  const [signals, setSignals] = React.useState<Map<string, ExitSignalLite> | "failed" | null>(null);
  const keyOfRef = React.useRef(keyOf);
  React.useEffect(() => {
    keyOfRef.current = keyOf;
  }, [keyOf]);
  React.useEffect(() => {
    setSignals(null);

    let alive = true;
    fetch("/api/exit-signals")
      .then((r) => r.json())
      .then((d: { items?: ExitSignalLite[] }) => {
        if (!alive) return;
        const map = new Map<string, ExitSignalLite>();
        for (const it of d.items ?? []) {
          const k = keyOfRef.current(it);
          if (k) map.set(k, it);
        }
        setSignals(map);
      })
      .catch(() => {
        if (alive) setSignals("failed");
      });
    return () => {
      alive = false;
    };
  }, []);
  return signals;
}

export function trackerSweepNote(
  d: { started?: boolean; rateLimited?: boolean; inFlight?: boolean; error?: string; backfill?: { months: number } | null },
): string {
  if (d.error) return `Sweep failed — ${d.error}`;
  if (d.rateLimited) return "Sweep rate-limited (20-min interval) — try again in a little while.";
  if (d.started)
    return d.backfill && d.backfill.months > 0
      ? `Sweep started in the background — fetching ${d.backfill.months} pending history month(s) first (2024/2025 backfill), then the live flow. This can take a few minutes; the feed refreshes as rows land.`
      : "Sweep started in the background — the feed refreshes in seconds.";
  if (d.inFlight) return "A sweep is already running…";
  return "Sweep started in the background — the feed refreshes in seconds.";
}

export function useTrackerSweep(endpoint: string, startNote: string, reload: () => void): {
  sweeping: boolean;
  sweepNote: string | null;
  sweep: () => void;
} {
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);
  const reloadRef = React.useRef(reload);
  React.useEffect(() => {
    reloadRef.current = reload;
  }, [reload]);

  const teardownRef = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => { teardownRef.current?.(); }, []);
  const sweep = React.useCallback(() => {
    if (sweeping) return;
    setSweeping(true);
    setSweepNote(startNote);
    let alive = true;

    const timer = setTimeout(() => {
      if (alive) reloadRef.current();
    }, 4000);
    const slowTimer = setTimeout(() => {
      if (alive) reloadRef.current();
    }, 75_000);
    teardownRef.current = () => {
      alive = false;
      clearTimeout(timer);
      clearTimeout(slowTimer);
    };
    fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },

      body: JSON.stringify({ force: true, backfill: true }),
    })
      .then((r) => r.json())
      .then((d: { started?: boolean; rateLimited?: boolean; inFlight?: boolean; error?: string; backfill?: { months: number } | null }) => {
        if (!alive) return;
        setSweepNote(trackerSweepNote(d));
        reloadRef.current();
      })
      .catch(() => {
        if (alive) setSweepNote("Sweep failed — network error");
      })
      .finally(() => {
        if (alive) setSweeping(false);
      });
  }, [endpoint, startNote, sweeping]);
  return { sweeping, sweepNote, sweep };
}

export function parseNum(raw: string): number | null {
  const t = raw.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function NumField({
  label,
  value,
  onChange,
  suffix,
  step,
  error,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  suffix: string;
  step?: string;
  error?: string | null;
  hint?: string;
}) {
  return (
    <label className="block">
      <span className="block text-13 font-medium text-term-faint">{label}</span>
      <div
        className={cn(
          "mt-1 flex items-center rounded-md border border-input bg-term-bg transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50",
          error && "border-rose-500/60 focus-within:border-rose-500"
        )}
      >
        <input
          type="number"
          inputMode="decimal"
          step={step ?? "any"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-label={label}
          aria-invalid={error ? true : undefined}
          className="h-9 w-full min-w-0 bg-transparent px-2 font-mono text-13 tabular-nums text-term-fg focus-visible:outline-none"
        />
        <span className="shrink-0 pr-2 text-13 text-term-faint">{suffix}</span>
      </div>
      {hint && !error && <span className="mt-1 block text-12 text-term-faint">{hint}</span>}
      {error && (
        <span className="mt-1 block text-12 leading-snug text-rose-700 dark:text-rose-300" role="alert">
          {error}
        </span>
      )}
    </label>
  );
}

export function DirectionToggle({ dir, onChange }: { dir: "long" | "short"; onChange: (d: "long" | "short") => void }) {
  const base =
    "inline-flex h-9 items-center justify-center gap-2 px-3 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
  return (
    <div>
      <span className="block text-13 font-medium text-term-faint">Direction</span>
      <div className="mt-1 inline-flex overflow-hidden rounded-md border border-input" role="group" aria-label="Trade direction">
        <button
          type="button"
          onClick={() => onChange("long")}
          aria-pressed={dir === "long"}
          className={cn(
            base,
            dir === "long"
              ? "bg-teal-500/15 text-teal-700 dark:text-teal-300"
              : "bg-term-bg text-term-faint hover:text-term-fg"
          )}
        >
          Long
        </button>
        <button
          type="button"
          onClick={() => onChange("short")}
          aria-pressed={dir === "short"}
          className={cn(
            base,
            dir === "short"
              ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
              : "bg-term-bg text-term-faint hover:text-term-fg"
          )}
        >
          Short
        </button>
      </div>
      <span className="mt-1 block text-12 text-term-faint">
        {dir === "long" ? "profit as the price rises — stop sits below entry" : "profit as the price falls — stop sits above entry"}
      </span>
    </div>
  );
}

export const TEAL_STAT = "text-teal-700 dark:text-teal-300";
export const EMERALD_STAT = "text-emerald-700 dark:text-emerald-300";
export const AMBER_STAT = "text-amber-700 dark:text-amber-300";
export const ROSE_STAT = "text-rose-700 dark:text-rose-300";

export type PillStatus =
  | "HEALTHY"
  | "RECOVERED"
  | "WARNING"
  | "FAILED"
  | "STALE"
  | "UNVERIFIED"
  | "BLOCKED";

const PILL_LADDER: Record<PillStatus, { cls: string; icon: React.ReactNode }> = {
  HEALTHY: {
    cls: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    icon: <CheckCircle2 className="h-3 w-3" aria-hidden />,
  },
  RECOVERED: {
    cls: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
    icon: <RotateCw className="h-3 w-3" aria-hidden />,
  },
  WARNING: {
    cls: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    icon: <AlertTriangle className="h-3 w-3" aria-hidden />,
  },
  FAILED: {
    cls: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    icon: <XCircle className="h-3 w-3" aria-hidden />,
  },
  STALE: {
    cls: "border-amber-500/30 bg-term-inset text-amber-700 dark:text-amber-300",
    icon: <Clock className="h-3 w-3" aria-hidden />,
  },
  UNVERIFIED: {
    cls: "border-term-border-strong border-dashed bg-term-inset text-term-subtle",
    icon: <HelpCircle className="h-3 w-3" aria-hidden />,
  },
  BLOCKED: {
    cls: "border-term-border-strong bg-term-wash/30 text-term-muted",
    icon: <Ban className="h-3 w-3" aria-hidden />,
  },
};

export function StatusPill({
  status,
  label,
  title,
  className,
}: {
  status: PillStatus;
  label?: string;
  title?: string;
  className?: string;
}) {
  const entry = PILL_LADDER[status] ?? PILL_LADDER.UNVERIFIED;
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-2 rounded-md border px-2 py-1 text-12 font-medium whitespace-nowrap",
        entry.cls,
        className
      )}
    >
      {entry.icon}
      {label ?? status}
    </span>
  );
}

export function PnlValue({ v, pct }: { v: number | null; pct?: number | null }) {
  if (v == null || !Number.isFinite(v)) return <span className="text-term-faint">—</span>;
  const up = v > 0;
  const flat = v === 0;
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-baseline gap-1", flat ? "text-term-muted" : up ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
      <Icon className="h-4 w-4 self-center" aria-hidden />
      <span>{fmtINR(Math.abs(v)).replace("₹", up ? "₹+" : "₹−")}</span>
      {pct != null && Number.isFinite(pct) && <span className="text-12 font-normal opacity-80">({fmtPct(pct, 1, true)})</span>}
    </span>
  );
}
