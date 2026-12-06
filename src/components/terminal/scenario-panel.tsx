"use client";

import * as React from "react";
import type {
  PriceAnalysis,
  PriceScenarios,
  ScenarioAssumptions,
  ScenarioHorizon,
  ScenarioPoint,
} from "@/lib/engine/types";
import { runPriceScenarios } from "@/lib/engine/scenarios";
import { SectionCard, Stat, WhyExpander } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtPct, fmtX, fmtPrice, pctTone } from "@/lib/format";
import { Ban, RotateCcw } from "lucide-react";

function Week52Bar({
  low,
  high,
  price,
  pct,
}: {
  low: number | null;
  high: number | null;
  price: number | null;
  pct: number | null;
}) {
  const pos = pct !== null ? Math.max(0, Math.min(100, pct)) : null;
  return (
    <div className="rounded-md border border-term-border bg-term-inset px-3 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <span className="text-12 font-medium uppercase tracking-wider text-term-faint">52-week position</span>
        <span className="font-mono text-13 font-semibold text-term-fg">
          {pos !== null ? `${pos.toFixed(0)}% of range` : "—"}
        </span>
      </div>
      <div
        className="relative mt-3 h-3"
        role="img"
        aria-label={
          pos !== null
            ? `Current price ${fmtPrice(price)} sits at ${pos.toFixed(0)}% of the 52-week range (low ${fmtPrice(low)}, high ${fmtPrice(high)})`
            : "52-week range position unavailable"
        }
      >
        <div className="absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 rounded-full border border-term-border bg-term-surface" />
        {pos !== null && (
          <div
            className="absolute top-1/2 h-4 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-teal-500"
            style={{ left: `${pos}%` }}
          />
        )}
      </div>
      <div className="mt-2 flex items-baseline justify-between font-mono text-12 text-term-faint">
        <span>low {fmtPrice(low)}</span>
        <span className="text-term-muted">now {fmtPrice(price)}</span>
        <span>high {fmtPrice(high)}</span>
      </div>
    </div>
  );
}

function changeTone(v: number | null): string {
  if (v === null) return "text-term-faint";
  return v >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300";
}

function ScenarioCard({ p, currentPrice }: { p: ScenarioPoint; currentPrice: number | null }) {
  const cardTone =
    p.label === "Base"
      ? "border-teal-500/40 bg-teal-500/10 dark:bg-teal-500/5"
      : p.label === "Bear"
        ? "border-rose-500/30 bg-rose-500/[0.04] dark:bg-rose-500/[0.06]"
        : "border-emerald-500/30 bg-emerald-500/[0.04] dark:bg-emerald-500/[0.06]";
  return (
    <div className={cn("rounded-md border p-3", cardTone)}>
      <p className="text-12 font-semibold uppercase tracking-wider text-term-subtle">{p.label}</p>
      <div className="mt-1 font-mono text-15 font-bold tabular-nums text-term-fg">
        {p.price !== null ? fmtPrice(p.price) : "—"}
      </div>
      <p className={cn("mt-1 font-mono text-12", changeTone(p.changePct))}>
        {p.changePct !== null
          ? `${p.changePct >= 0 ? "+" : ""}${p.changePct.toFixed(1)}% vs current ${fmtPrice(currentPrice)}`
          : "not computable"}
      </p>
      <p className="mt-2 font-mono text-12 text-term-faint">
        Assumed P/E {p.assumedPe !== null ? fmtX(p.assumedPe) : "—"} · Expected EPS{" "}
        {p.assumedEps !== null ? `₹${p.assumedEps.toFixed(2)}` : "—"}
      </p>
      <p className="mt-1 font-mono text-13 leading-relaxed text-term-faint">{p.formulaNote}</p>
    </div>
  );
}

function HorizonBlock({ h, currentPrice }: { h: ScenarioHorizon; currentPrice: number | null }) {
  return (
    <div>
      <p className="mb-2 text-12 font-semibold uppercase tracking-wider text-term-faint">
        {h.horizon} horizon — Bear / Base / Bull
      </p>
      <div className="grid grid-cols-3 gap-3">
        {h.points.map((p) => (
          <ScenarioCard key={p.label} p={p} currentPrice={currentPrice} />
        ))}
      </div>
    </div>
  );
}

const ASSUMPTION_FIELDS: { key: keyof ScenarioAssumptions; label: string; step: number; suffix: string }[] = [
  { key: "epsGrowthPct", label: "EPS growth (annual)", step: 0.5, suffix: "%/yr" },
  { key: "peBear", label: "Assumed P/E — Bear", step: 0.5, suffix: "×" },
  { key: "peBase", label: "Assumed P/E — Base", step: 0.5, suffix: "×" },
  { key: "peBull", label: "Assumed P/E — Bull", step: 0.5, suffix: "×" },
];

export function ScenarioPanel({ ps, pa }: { ps: PriceScenarios; pa?: PriceAnalysis }) {
  const refused = ps.refusal !== null && ps.refusal !== "";

  const [assumptions, setAssumptions] = React.useState<ScenarioAssumptions>(ps.defaults);
  const threeMonth = React.useMemo(
    () => runPriceScenarios(ps.currentPrice, ps.currentEps, assumptions, "3-MONTH"),
    [ps.currentPrice, ps.currentEps, assumptions]
  );
  const sixMonth = React.useMemo(
    () => runPriceScenarios(ps.currentPrice, ps.currentEps, assumptions, "6-MONTH"),
    [ps.currentPrice, ps.currentEps, assumptions]
  );
  const edited = React.useMemo(
    () =>
      assumptions.epsGrowthPct !== ps.defaults.epsGrowthPct ||
      assumptions.peBear !== ps.defaults.peBear ||
      assumptions.peBase !== ps.defaults.peBase ||
      assumptions.peBull !== ps.defaults.peBull,
    [assumptions, ps.defaults]
  );

  const setVal = (key: keyof ScenarioAssumptions, v: number) => {
    setAssumptions((prev) => ({ ...prev, [key]: v }));
  };
  const reset = () => setAssumptions(ps.defaults);

  const currentPrice = pa?.currentPrice ?? ps.currentPrice;
  const w52Low = pa?.w52Low ?? ps.w52.low;
  const w52High = pa?.w52High ?? ps.w52.high;
  const positionPct = pa?.positionIn52wkPct ?? ps.w52.positionPct;

  return (
    <SectionCard
      num="§13–15"
      id="price-scenarios"
      title="Price Analysis & 3M/6M Model Scenarios"
      subtitle="Expected EPS × Assumed P/E — one formula, every assumption editable, no other inputs"
    >
      <div
        className="rounded-md border border-amber-500/40 bg-amber-500/10 dark:bg-amber-500/5 px-3 py-3"
        role="note"
      >
        <p className="text-13 font-bold tracking-wider text-amber-700 dark:text-amber-300">
          {ps.label}
        </p>
        <p className="mt-1 text-12 leading-relaxed text-amber-800/80 dark:text-amber-200/80">
          {ps.disclaimer}
        </p>
      </div>

      {refused && (
        <div className="mt-3 rounded-md border border-rose-500/40 bg-rose-500/10 dark:bg-rose-500/5 p-3" role="alert">
          <p className="flex items-center gap-2 text-13 font-semibold text-rose-700 dark:text-rose-300">
            <Ban className="h-4 w-4 shrink-0" aria-hidden="true" /> SCENARIO ANALYSIS REFUSED
          </p>
          <p className="mt-1 text-13 leading-relaxed text-rose-800/90 dark:text-rose-200/90">{ps.refusal}</p>
          <p className="mt-1 text-12 leading-relaxed text-term-subtle">
            No scenario numbers are shown for this company — the model refuses rather than fabricate a price path.
            The price context below is factual and unaffected.
          </p>
        </div>
      )}

      <div className="mt-3 grid gap-3 lg:grid-cols-[minmax(0,340px)_1fr]">
        <Week52Bar low={w52Low} high={w52High} price={currentPrice} pct={positionPct} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
          <Stat label="Current price" value={fmtPrice(currentPrice)} />
          <Stat label="P/E" value={fmtX(pa?.pe)} />
          <Stat label="P/B" value={fmtX(pa?.pb)} />
          <Stat label="EV/EBITDA" value={fmtX(pa?.evEbitda)} />
          <Stat label="P/FCF" value={fmtX(pa?.pFcf)} />
          <Stat label="FCF yield" value={fmtPct(pa?.fcfYieldPct)} />
          <Stat label="Earnings yield" value={fmtPct(pa?.earningsYieldPct)} />
          <Stat label="P/E 5Y median" value={fmtX(pa?.histPe5yMedian)} sub="own history" />
          <Stat label="P/E 10Y median" value={fmtX(pa?.histPe10yMedian)} sub="own history" />
          <Stat label="P/E vs 5Y median" value={fmtPct(pa?.peVs5yPct, 0, true)} tone={pctTone(pa?.peVs5yPct, "low")} />
        </div>
      </div>
      {pa?.sourceNote && (
        <p className="mt-2 text-12 leading-relaxed text-term-faint">{pa.sourceNote}</p>
      )}

      {!refused && (
        <div className="mt-4 space-y-4">
          <HorizonBlock h={threeMonth} currentPrice={ps.currentPrice} />
          <HorizonBlock h={sixMonth} currentPrice={ps.currentPrice} />
        </div>
      )}

      <div className="mt-4 rounded-md border border-term-border bg-term-bg/40 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">
            Edit the assumptions — scenarios recompute live
          </p>
          {edited && !refused && (
            <span
              className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-13 font-bold tracking-wider text-amber-700 dark:text-amber-300"
              title="Your values differ from the engine defaults — the cards above use YOUR assumptions"
            >
              EDITED
            </span>
          )}
          <button
            type="button"
            onClick={reset}
            disabled={refused}
            className="ml-auto inline-flex min-h-11 items-center gap-1 rounded-md border border-term-border-strong bg-term-surface px-3 text-12 font-medium text-term-subtle hover:border-teal-500/50 hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" aria-hidden="true" /> reset to engine defaults
          </button>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {ASSUMPTION_FIELDS.map((f) => (
            <label key={f.key} className="block">
              <span className="block text-12 font-medium uppercase tracking-wider text-term-faint">{f.label}</span>
              <div className="mt-1 flex items-center rounded-md border border-input bg-term-bg focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
                <input
                  type="number"
                  inputMode="decimal"
                  step={f.step}
                  value={assumptions[f.key]}
                  disabled={refused}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n)) setVal(f.key, n);
                  }}
                  aria-label={`${f.label} assumption`}
                  className="h-11 w-full bg-transparent px-2 font-mono text-xs tabular-nums text-term-fg focus-visible:outline-none disabled:opacity-50"
                />
                <span className="pr-2 font-mono text-12 text-term-faint">{f.suffix}</span>
              </div>
            </label>
          ))}
        </div>
        {ps.basis && (
          <p className="mt-2 text-12 leading-relaxed text-term-faint">Default basis: {ps.basis}</p>
        )}
      </div>

      <WhyExpander
        label="Method — what the model prices and what it refuses to"
        why="Each scenario price is exactly Expected EPS × Assumed P/E, where Expected EPS = current EPS grown at the assumed annual rate for 0.25 years (3-month) or 0.5 years (6-month). Default P/Es come from the company's OWN 5-year multiple band: Bear = band low, Base = band median, Bull = band high (capped for sanity); the default EPS growth is the delivered 5-year EPS CAGR, falling back to revenue CAGR, then to 0% — every fallback is written in the basis line. Over 3–6 months price change is dominated by multiple re-rating and near-term earnings revisions, so that is all the model prices. It does not forecast news, order wins, sentiment or flows. When the latest year is a loss, 'Expected EPS × P/E' would be meaningless — the engine refuses and nothing is shown. Editing assumptions recomputes both horizons live in your browser through the same pure function the server runs."
        evidence={[
          "3-MONTH horizon compounds EPS over 0.25 years; 6-MONTH over 0.5 years",
          "Bull P/E is capped at a sanity multiple of the 5-year median (rule-engine config)",
          "Fallback band (± a fraction of the current multiple) is used only when fewer than 3 usable history years exist",
        ]}
      />
    </SectionCard>
  );
}
