"use client";

import * as React from "react";
import type { DcfBundle, DcfInputs, DcfScenarioName } from "@/lib/engine/types";
import { SectionCard, Badge, WhyExpander } from "./ui-bits";
import { DcfResultTable, DcfScenarioStrip } from "./part2-panels";
import { cn } from "@/lib/utils";
import { Loader2, RotateCcw, Play } from "lucide-react";

const SCENARIOS: DcfScenarioName[] = ["bear", "base", "bull"];

const INPUT_FIELDS: { key: keyof DcfInputs; label: string; step: number; suffix: string; hint: string }[] = [
  { key: "growthPct", label: "Revenue growth", step: 0.5, suffix: "%/yr", hint: "lenders: earnings/book growth" },
  { key: "ebitMarginPct", label: "EBIT margin", step: 0.5, suffix: "%", hint: "lenders: unused" },
  { key: "taxRatePct", label: "Tax rate", step: 0.5, suffix: "%", hint: "effective" },
  { key: "reinvestmentPct", label: "Reinvestment", step: 1, suffix: "% NOPAT", hint: "lenders: book retention" },
  { key: "waccPct", label: "Discount rate (WACC)", step: 0.25, suffix: "%", hint: "your required return" },
  { key: "terminalGrowthPct", label: "Terminal growth", step: 0.25, suffix: "%", hint: "must stay < WACC" },
  { key: "projectionYears", label: "Forecast years", step: 1, suffix: "yrs", hint: "5–15" },
];

export function DcfStudio({
  companyId,
  initial,
  financial,
}: {
  companyId: string;
  initial: DcfBundle;
  financial: boolean;
}) {
  const [active, setActive] = React.useState<DcfScenarioName>("base");
  const [inputs, setInputs] = React.useState<Record<DcfScenarioName, DcfInputs>>({
    bear: initial.results.bear.inputs,
    base: initial.results.base.inputs,
    bull: initial.results.bull.inputs,
  });
  const [bundle, setBundle] = React.useState<DcfBundle>(initial);
  const [loading, setLoading] = React.useState(false);
  const [dirty, setDirty] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const runReqRef = React.useRef(0);

  const run = React.useCallback(async () => {
    const reqId = ++runReqRef.current;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/valuation/dcf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: companyId, scenarios: inputs }),
      });
      if (!res.ok) throw new Error("failed");
      const data: DcfBundle = await res.json();
      if (reqId !== runReqRef.current) return;
      setBundle(data);
      setDirty(false);
    } catch {
      if (reqId !== runReqRef.current) return;
      setError("Could not recompute the DCF — showing the last successful run.");
    } finally {
      if (reqId === runReqRef.current) setLoading(false);
    }
  }, [companyId, inputs]);

  React.useEffect(() => {
    if (!dirty) return;
    const t = setTimeout(() => void run(), 600);
    return () => clearTimeout(t);
  }, [inputs, dirty, run]);

  const setVal = (key: keyof DcfInputs, v: number) => {
    setInputs((prev) => ({ ...prev, [active]: { ...prev[active], [key]: v } }));
    setDirty(true);
  };

  const resetScenario = () => {
    const spec = initial.scenarios.find((s) => s.name === active);
    if (spec) {
      setInputs((prev) => ({ ...prev, [active]: spec.inputs }));
      setDirty(true);
    }
  };

  const activeSpec = bundle.scenarios.find((s) => s.name === active) ?? {
    name: active,
    label: active,
    inputs: bundle.scenarios[0]?.inputs ?? {},
    rationale: "",
  };
  const activeResult = bundle.results[active];

  return (
    <SectionCard
      num={18}
      id="dcf-studio"
      title="DCF Studio"
      subtitle={financial ? "Residual-income DCF (lender) — every assumption yours to challenge" : "Free-cash-flow DCF — every assumption yours to challenge"}
    >
      <div className="flex flex-wrap items-center gap-2">
        {SCENARIOS.map((s) => {
          const spec = bundle.scenarios.find((x) => x.name === s) ?? { label: s };
          return (
            <button
              key={s}
              type="button"
              onClick={() => setActive(s)}
              aria-pressed={active === s}
              className={cn(
                "rounded-md border px-3 py-2 text-xs font-semibold focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                active === s
                  ? s === "bear"
                    ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                    : s === "base"
                      ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                      : "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : "border-term-border-strong text-term-subtle hover:text-term-fg"
              )}
            >
              {spec.label}
            </button>
          );
        })}
        <div className="ml-auto flex items-center gap-2">
          {loading && <Loader2 className="h-4 w-4 animate-spin text-teal-700 dark:text-teal-300" />}
          {dirty && !loading && <span className="font-mono text-12 text-amber-700 dark:text-amber-300">recomputing…</span>}
          <button
            type="button"
            onClick={resetScenario}
            className="inline-flex items-center gap-1 rounded-md border border-term-border-strong px-2 py-1 text-12 text-term-subtle hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
          >
            <RotateCcw className="h-3 w-3" /> reset {activeSpec.label.toLowerCase()} to defaults
          </button>
          <button
            type="button"
            onClick={() => void run()}
            disabled={loading}
            className="inline-flex items-center gap-1 rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 text-12 font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            <Play className="h-3 w-3" /> run
          </button>
        </div>
      </div>

      {error && (
        <p className="mt-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">
          {error}
        </p>
      )}

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {INPUT_FIELDS.map((f) => {
          const v = inputs[active][f.key];
          return (
            <label key={String(f.key)} className="block">
              <span className="block text-12 font-medium uppercase tracking-wider text-term-faint">
                {f.label}
                <span className="ml-1 font-mono text-13 normal-case text-term-faint">{f.hint}</span>
              </span>
              <div className="mt-1 flex items-center rounded-md border border-input bg-term-bg focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
                <input
                  type="number"
                  step={f.step}
                  value={v}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n)) setVal(f.key, n);
                  }}
                  aria-label={f.label}
                  className="h-9 w-full bg-transparent px-2 font-mono text-xs tabular-nums text-term-fg focus-visible:outline-none"
                />
                <span className="pr-2 font-mono text-12 text-term-faint">{f.suffix}</span>
              </div>
            </label>
          );
        })}
      </div>

      <div className="mt-4 space-y-3">
        <DcfScenarioStrip dcf={bundle} />
        <DcfResultTable result={activeResult} financial={financial} />
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Badge className="border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300">Scenario output — not a guaranteed value</Badge>
        <Badge>Terminal value = {activeResult.rows.length > 0 ? `${((activeResult.pvTerminal / Math.max(activeResult.enterpriseValue, 1)) * 100).toFixed(0)}% of EV` : "—"}</Badge>
        {activeResult.terminalImpliedEbitdaMultiple != null && !financial && (
          <Badge>TV = {activeResult.terminalImpliedEbitdaMultiple.toFixed(1)}× current EBITDA</Badge>
        )}
      </div>

      {activeResult.notes.length > 0 && (
        <ul className="mt-2 space-y-1 text-13 leading-relaxed text-term-subtle">
          {activeResult.notes.map((n, i) => (
            <li key={i}>· {n}</li>
          ))}
        </ul>
      )}

      <WhyExpander
        label="Method & default rationale"
        why={`${bundle.method} ${activeSpec.rationale}`}
        evidence={bundle.assumptions}
      />
      <p className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-12 leading-relaxed text-amber-800/80 dark:text-amber-200/80">
        {bundle.disclaimer}
      </p>
    </SectionCard>
  );
}
