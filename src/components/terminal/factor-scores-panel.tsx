"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import type { FactorResult, FactorComponent } from "@/lib/engine/types";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown, Check, X, Minus } from "lucide-react";

const FACTOR_LABELS: Record<string, string> = {
  "dividend-consistency": "Dividend",
  "promoter-behaviour": "Promoter",
};

const AVAIL_TONE: Record<string, string> = {
  FULL: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  PARTIAL: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  INSUFFICIENT: "border-term-border-strong bg-term-inset text-term-faint",
};

function ComponentRow({ c }: { c: FactorComponent }) {
  return (
    <li className="flex items-start gap-2 py-1">
      <span className="mt-1 shrink-0" aria-hidden>
        {c.pass === true ? (
          <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
        ) : c.pass === false ? (
          <X className="h-4 w-4 text-rose-600 dark:text-rose-400" />
        ) : (
          <Minus className="h-4 w-4 text-term-faint" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="text-13 text-term-muted">
          {c.name}
          {c.value && <span className="ml-2 font-mono text-12 font-semibold text-term-fg">{c.value}</span>}
        </span>
        <span className="block text-12 leading-snug text-term-faint">{c.detail}</span>
      </span>
    </li>
  );
}

function FactorCard({ f }: { f: FactorResult }) {
  const [open, setOpen] = React.useState(false);
  const label = FACTOR_LABELS[f.id] ?? f.id;
  const insufficient = f.dataAvailability === "INSUFFICIENT";
  return (
    <div
      className={cn(
        "rounded-md border bg-term-inset/50 px-3 py-3 transition-colors",
        insufficient ? "border-term-border/60 opacity-70" : "border-term-border hover:border-term-border-strong",
      )}
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        disabled={insufficient}
        className="flex w-full items-baseline justify-between gap-2 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-md disabled:cursor-default"
        title={insufficient ? f.why : `${label} — click for the full component checklist`}
      >
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="text-13 font-semibold text-term-fg">{label}</span>
            <span
              className={cn(
                "inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-13 font-bold tracking-wider",
                AVAIL_TONE[f.dataAvailability] ?? AVAIL_TONE.INSUFFICIENT,
              )}
              title={`${f.dataAvailability} — ${f.why}`}
            >
              {f.dataAvailability}
            </span>
          </span>
          <span className="mt-1 block font-mono text-sm font-semibold tabular-nums text-term-fg">
            {f.score == null ? "—" : `${f.score}${f.max ? `/${f.max}` : ""}`}
            {f.label && <span className="ml-2 text-12 font-medium text-term-subtle">{f.label}</span>}
          </span>
          {!insufficient && <span className="mt-1 block line-clamp-2 text-12 leading-snug text-term-faint">{f.verdict}</span>}
        </span>
        {!insufficient && <ChevronDown className={cn("h-4 w-4 shrink-0 text-term-faint transition-transform", open && "rotate-180")} aria-hidden />}
      </button>
      {insufficient && <p className="mt-1 text-13 leading-snug text-term-faint">{f.why}</p>}
      {open && !insufficient && (
        <div className="mt-2 border-t border-term-border/60 pt-1">
          <ul className="max-h-64 overflow-y-auto scrollbar">
            {f.components.map((c, i) => (
              <ComponentRow key={i} c={c} />
            ))}
          </ul>
          <p className="mt-2 border-t border-term-border/60 pt-2 text-13 leading-relaxed text-term-faint">{f.why}</p>
        </div>
      )}
    </div>
  );
}

export function FactorScoresPanel({ factorScores }: { factorScores: FactorResult[] }) {
  const [open, setOpen] = React.useState(false);
  if (!factorScores || factorScores.length === 0) return null;
  const full = factorScores.filter((f) => f.dataAvailability !== "INSUFFICIENT").length;
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div className="rounded-lg border border-term-border bg-term-surface">
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="flex min-h-11 w-full items-center gap-2 px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-lg"
            aria-expanded={open}
            title="Factor engines — Dividend · Promoter (collapsed by default — declutter)"
          >
            <span className="font-mono text-xs text-teal-600/90 dark:text-teal-400/90">F</span>
            <h3 className="text-sm font-semibold tracking-wider text-term-fg uppercase">Factor Scores</h3>
            <span className="text-xs text-term-subtle">
              Dividend · Promoter
            </span>
            <span className="ml-auto font-mono text-12 text-term-faint">{full}/{factorScores.length} computed</span>
            <ChevronDown className={cn("h-4 w-4 shrink-0 text-term-faint transition-transform", open && "rotate-180")} aria-hidden />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="grid gap-2 border-t border-term-border px-4 py-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {factorScores.map((f) => (
              <FactorCard key={f.id} f={f} />
            ))}
          </div>
          <p className="border-t border-term-border/60 px-4 py-2 text-13 leading-relaxed text-term-faint">
            These factor engines are independent — a null score means insufficient inputs, never a guess. A PARTIAL
            chip = approximation (reason in the why). Expand components to inspect every check.
          </p>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
