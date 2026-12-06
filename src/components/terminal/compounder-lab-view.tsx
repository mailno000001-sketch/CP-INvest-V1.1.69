"use client";

import * as React from "react";
import type { CompounderLabResult, LabInputs } from "@/lib/engine/types";
import { runCompounderLab, decomposeReturn } from "@/lib/engine/compounder-lab";
import { SectionCard, Stat, Badge } from "./ui-bits";
import { ChartFrame, useChartPalette, TOOLTIP_STYLE } from "./charts";
import { cn } from "@/lib/utils";
import { fmtPrice, fmtPct } from "@/lib/format";
import { FlaskConical, AlertCircle, Wand2, Loader2, CheckCircle2 } from "lucide-react";
import { ViewHeader } from "./view-header";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";

interface CompanyLite {
  id: string;
  ticker: string;
  name: string;
  price: number | null;
  sector: string;
}

interface CompanyEps {
  id: string;
  ticker: string;
  name: string;
  eps: number | null;
  price: number | null;
  pe: number | null;
  divYield: number | null;
  epsCagr5?: number | null;
}

interface AutoFillResponse {
  ticker: string;
  companyName: string;
  inputs: LabInputs;
  anchors: string[];
  missing: string[];
  error?: string;
}

const SCENARIO_TONE: Record<string, string> = {
  "Bear case": "border-rose-500/40 bg-rose-500/10 dark:bg-rose-500/5",
  "Base case": "border-teal-500/40 bg-teal-500/10 dark:bg-teal-500/5",
  "Bull case": "border-emerald-500/40 bg-emerald-500/10 dark:bg-emerald-500/5",
};

function fmtINR(v: number): string {
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}

export function CompounderLabView({ companies }: { companies: (CompanyLite & CompanyEps)[] }) {

  const pal = useChartPalette();

  const firstComputable = companies.find((c) => c.eps != null && c.eps > 0 && c.price != null && c.price > 0);
  const [companyId, setCompanyId] = React.useState<string>((firstComputable ?? companies[0])?.id ?? "");

  React.useEffect(() => {
    if (!companyId && companies.length > 0) setCompanyId((firstComputable ?? companies[0]).id);
  }, [companyId, companies, firstComputable]);
  const company = companies.find((c) => c.id === companyId);

  const [inputs, setInputs] = React.useState<LabInputs>({
    investmentAmount: 100000,
    epsCagrPct: 12,
    revenueCagrPct: 10,
    fcfCagrPct: 11,
    terminalPe: 25,
    dividendYieldPct: 1,
    holdingYears: 10,
  });
  const [initializedFor, setInitializedFor] = React.useState<string | null>(null);

  const [autoTicker, setAutoTicker] = React.useState("");
  const [autoLoading, setAutoLoading] = React.useState(false);
  const [autoFilled, setAutoFilled] = React.useState<{ ticker: string; companyName: string; anchors: string[]; missing: string[] } | null>(null);
  const [autoError, setAutoError] = React.useState<string | null>(null);

  const runAutoFill = async () => {
    const t = autoTicker.trim().toUpperCase();
    if (!t || autoLoading) return;
    setAutoLoading(true);
    setAutoError(null);
    setAutoFilled(null);
    try {
      const res = await fetch(`/api/compounder-lab?ticker=${encodeURIComponent(t)}`);
      const json = (await res.json()) as AutoFillResponse;
      if (!res.ok) {
        setAutoError(json.error ?? "Auto-fill failed — the stored record could not be read.");
        return;
      }
      setInputs(json.inputs);
      setAutoFilled({ ticker: json.ticker, companyName: json.companyName, anchors: json.anchors, missing: json.missing });

      const match = companies.find((c) => c.ticker === json.ticker);
      if (match) {
        setCompanyId(match.id);
        setInitializedFor(match.id);
      }
    } catch {
      setAutoError("Auto-fill failed — the terminal could not reach the local read. Try again in a moment.");
    } finally {
      setAutoLoading(false);
    }
  };

  React.useEffect(() => {
    if (!company || initializedFor === company.id) return;
    setInputs((prev) => ({
      ...prev,
      epsCagrPct: company.epsCagr5 != null ? Math.max(0, Math.min(25, Math.round(company.epsCagr5))) : prev.epsCagrPct,
      revenueCagrPct: prev.revenueCagrPct,
      terminalPe: company.pe !== null && company.pe > 3 ? Math.max(5, Math.min(80, Math.round(company.pe))) : prev.terminalPe,
      dividendYieldPct: company.divYield !== null ? Math.round(company.divYield * 10) / 10 : prev.dividendYieldPct,
    }));
    setInitializedFor(company.id);
  }, [company, initializedFor]);

  const result: CompounderLabResult = React.useMemo(() => {
    return runCompounderLab(inputs, company?.eps ?? null, company?.price ?? null);
  }, [inputs, company]);

  const decomposition = React.useMemo(
    () =>
      decomposeReturn({
        epsCagrPct: inputs.epsCagrPct,
        dividendYieldPct: inputs.dividendYieldPct,
        currentPe: company?.pe ?? null,
        terminalPe: inputs.terminalPe,
        holdingYears: inputs.holdingYears,
      }),
    [inputs, company]
  );

  const setVal = (key: keyof LabInputs, v: number) => setInputs((prev) => ({ ...prev, [key]: v }));

  const numberInput = (label: string, key: keyof LabInputs, step: number, suffix: string, hint?: string) => (
    <label className="block" title={hint}>
      <span className="block text-13 font-medium text-term-faint">{label}</span>
      <div className="mt-1 flex items-center rounded-md border border-input bg-term-bg focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
        <input
          type="number"
          step={step}
          value={inputs[key]}
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n)) setVal(key, n);
          }}
          aria-label={label}
          className="h-9 w-full bg-transparent px-2 font-mono text-13 tabular-nums text-term-fg focus-visible:outline-none"
        />
        <span className="pr-2 font-mono text-12 text-term-faint">{suffix}</span>
      </div>
    </label>
  );

  const chartRows = React.useMemo(() => {
    const base = result.scenarios.find((s) => s.label === "Base case");
    const bear = result.scenarios.find((s) => s.label === "Bear case");
    const bull = result.scenarios.find((s) => s.label === "Bull case");
    if (!base || base.rows.length === 0) return [];
    const n = base.rows.length;
    const out: Record<string, number | string>[] = [{ year: 0, base: inputs.investmentAmount, bear: inputs.investmentAmount, bull: inputs.investmentAmount }];
    for (let i = 0; i < n; i++) {
      const shares = company?.price && company.price > 0 ? inputs.investmentAmount / company.price : 1;
      out.push({
        year: i + 1,
        base: (base.rows[i].priceAtPe + base.rows[i].cumulativeDividendPerShare) * shares,
        bear: bear && bear.rows[i] ? (bear.rows[i].priceAtPe + bear.rows[i].cumulativeDividendPerShare) * shares : 0,
        bull: bull && bull.rows[i] ? (bull.rows[i].priceAtPe + bull.rows[i].cumulativeDividendPerShare) * shares : 0,
      });
    }
    return out;
  }, [result, inputs.investmentAmount, company]);

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<FlaskConical className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="See what a stock could become if its growth holds — you set the assumptions, the lab does the maths."
        title="Compounder Lab"
        subtitle="A scenario simulator, not a crystal ball — you set the assumptions, the lab shows the arithmetic."
        help="Ten-year compounding maths — you set the assumptions (growth, returns, the selling multiple), the lab shows the arithmetic. Defaults come from the selected company's own record. This is a what-if scenario, not a forecast; a breakdown of where the return comes from (growth + multiple change + dividends) is shown too."
        actions={

          <Badge className="border-amber-500/30 bg-amber-500/5 text-amber-700 dark:text-amber-300 text-13 font-medium" title="A what-if scenario, not a prediction — the lab shows the maths of your assumptions, never a forecast">
            <span className="sm:hidden">What-if, not a prediction</span>
            <span className="hidden sm:inline">A what-if scenario, not a prediction</span>
          </Badge>
        }
      />

      <SectionCard title="Inputs" subtitle="The assumptions are yours — defaults come from the selected company's own record">
        <div className="grid gap-3 lg:grid-cols-[240px_1fr]">
          <div>
            <label className="block text-13 font-medium text-term-faint">Company</label>
            <select
              value={companyId}
              onChange={(e) => setCompanyId(e.target.value)}
              aria-label="Select company"
              className="mt-1 h-9 w-full rounded-md border border-input bg-term-bg px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} {c.eps !== null ? `(EPS ₹${c.eps.toFixed(1)})` : "(no EPS)"}
                </option>
              ))}
            </select>
            {company && (
              <div className="mt-2 space-y-1 text-12 text-term-faint">
                <div>Current EPS <span className="font-mono tabular-nums">{company.eps !== null ? `₹${company.eps.toFixed(1)}` : "—"}</span></div>
                <div>Current price <span className="font-mono tabular-nums">{fmtPrice(company.price)}</span></div>
                <div>Current P/E <span className="font-mono tabular-nums">{company.pe !== null ? `${company.pe.toFixed(1)}×` : "—"}</span></div>
                <div>5-year EPS growth <span className="font-mono tabular-nums">{company.epsCagr5 != null ? fmtPct(company.epsCagr5) : "—"}</span></div>
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {numberInput("Investment amount", "investmentAmount", 10000, "₹")}
            {numberInput("EPS growth", "epsCagrPct", 0.5, "%/yr", "How fast yearly profit per share grows — the main engine of the result")}
            {numberInput("Revenue growth", "revenueCagrPct", 0.5, "%/yr", "How fast sales grow — context for the EPS assumption")}
            {numberInput("Free cash flow growth", "fcfCagrPct", 0.5, "%/yr", "How fast cash flow grows — earnings growing faster than cash is how traps are built")}
            {numberInput("Exit P/E", "terminalPe", 0.5, "×", "The P/E you assume when selling at the end — check it against the company's own history")}
            {numberInput("Dividend yield", "dividendYieldPct", 0.1, "%")}
            {numberInput("Holding period", "holdingYears", 1, "yrs")}
          </div>
        </div>

        <div className="mt-3 rounded-md border border-term-border bg-term-inset p-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-13 font-medium text-term-faint" title="Copies the company's own saved numbers into the form — nothing is fetched from the internet">Auto-fill from a ticker</span>
            <div className="flex items-center rounded-md border border-input bg-term-bg focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
              <input
                type="text"
                value={autoTicker}
                onChange={(e) => setAutoTicker(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void runAutoFill();
                }}
                placeholder="e.g. RELIANCE"
                aria-label="Ticker to auto-fill from"
                className="h-8 w-36 bg-transparent px-2 font-mono text-13 uppercase text-term-fg placeholder:normal-case placeholder:text-term-faint focus-visible:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => void runAutoFill()}
              disabled={autoLoading || autoTicker.trim().length === 0}
              className="flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:text-teal-300"
            >
              {autoLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wand2 className="h-4 w-4" />}
              {autoLoading ? "Filling…" : "Auto-fill"}
            </button>
            <span className="ml-auto flex items-center gap-1">
              <span className="text-13 text-term-faint">Horizon:</span>
              {[5, 10, 15, 20].map((y) => (
                <button
                  key={y}
                  type="button"
                  onClick={() => setVal("holdingYears", y)}
                  aria-label={`Set holding period to ${y} years`}
                  title={`${y}-year holding period`}
                  className={cn(
                    "h-7 rounded-md border px-2 font-mono text-13 tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    inputs.holdingYears === y
                      ? "border-teal-600 bg-teal-600/20 font-semibold text-teal-700 dark:text-teal-300"
                      : "border-term-border-strong bg-term-bg text-term-muted hover:border-teal-500/50 hover:text-term-fg",
                  )}
                >
                  {y}y
                </button>
              ))}
            </span>
          </div>
          {autoError && (
            <p className="mt-2 flex items-start gap-2 text-12 leading-relaxed text-rose-700 dark:text-rose-300">
              <AlertCircle className="mt-1 h-4 w-4 shrink-0" />
              {autoError}
            </p>
          )}
          {autoFilled && (
            <div className="mt-2 space-y-2">
              <p className="flex items-center gap-2 text-12 font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                Filled from the stored record of {autoFilled.companyName} ({autoFilled.ticker}) — every number below is still yours to edit.
              </p>
              {autoFilled.anchors.length > 0 && (
                <p className="text-13 leading-relaxed text-term-faint">
                  <span className="font-medium text-term-muted">Numbers used: </span>
                  {autoFilled.anchors.join(" · ")}
                </p>
              )}
              {autoFilled.missing.length > 0 && (
                <p className="text-13 leading-relaxed text-amber-700/90 dark:text-amber-300/90">
                  <span className="font-medium">Not found (defaults kept): </span>
                  {autoFilled.missing.join(" · ")}
                </p>
              )}
            </div>
          )}
          {!autoFilled && !autoError && (
            <p className="mt-2 text-13 leading-relaxed text-term-faint">
              Copies the company's own saved numbers (price, EPS, growth, dividends) into the form — a local read,
              nothing is fetched. Fields it cannot fill keep the documented defaults and say so.
            </p>
          )}
        </div>

        <details className="mt-2">
          <summary className="cursor-pointer select-none rounded-sm text-13 font-medium text-term-faint hover:text-term-subtle focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            Why revenue and cash growth matter here
          </summary>
          <p className="mt-2 text-13 leading-relaxed text-term-faint">
            Revenue and free-cash-flow growth are tracked as context for the quality of the EPS assumption — profit
            growing much faster than cash is how traps are built. The price arithmetic itself runs on EPS × exit P/E +
            dividends.
          </p>
        </details>
      </SectionCard>

      <div className="grid gap-3 md:grid-cols-3">
        {result.scenarios.map((s) => (
          <div key={s.label} className={cn("rounded-lg border p-4", SCENARIO_TONE[s.label] ?? "border-term-border")} title={s.label === "Bear case" ? "The pessimistic path — slower growth and a lower exit P/E" : s.label === "Bull case" ? "The optimistic path — faster growth and a higher exit P/E" : "The middle path — your exact inputs"}>
            <div className="flex items-baseline justify-between">
              <p className="text-14 font-semibold text-term-muted">{s.label}</p>
              <p className="text-12 text-term-faint">
                Growth <span className="font-mono tabular-nums">{s.inputs.epsCagrPct}%</span>/yr · exit P/E <span className="font-mono tabular-nums">{s.inputs.terminalPe}×</span>
              </p>
            </div>
            {s.cagrPct === null ? (
              <p className="mt-3 text-13 leading-relaxed text-amber-700/80 dark:text-amber-300/80">
                Not computable — the selected company has no positive profit and price in the saved record (the lab
                refuses rather than invent a base).
              </p>
            ) : (
              <>
                <div className="mt-2 flex items-baseline gap-2">
                  <span className={cn("font-mono text-18 font-bold tabular-nums", s.cagrPct >= 12 ? "text-emerald-700 dark:text-emerald-300" : s.cagrPct >= 6 ? "text-teal-700 dark:text-teal-300" : s.cagrPct >= 0 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300")}>
                    {s.cagrPct >= 0 ? "+" : ""}{s.cagrPct.toFixed(1)}%
                  </span>
                  <span className="text-12 text-term-faint" title="Compound annual growth rate — the average yearly gain including dividends">total CAGR</span>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <Stat label="Future EPS" value={s.futureEps !== null ? `₹${s.futureEps.toFixed(1)}` : "—"} />
                  <Stat label="Future estimated price" value={s.futureEstimatedPrice !== null ? fmtPrice(s.futureEstimatedPrice) : "—"} sub={`EPS × ${s.inputs.terminalPe.toFixed(1)}×`} />
                  <Stat label="Dividends (cash)" value={s.dividendsTotal !== null ? fmtINR(s.dividendsTotal) : "—"} sub="not reinvested" />
                  <Stat label="Final value" value={s.finalValue !== null ? fmtINR(s.finalValue) : "—"} sub={`${s.multiple?.toFixed(2) ?? "—"}×`} />
                </div>
              </>
            )}
          </div>
        ))}
      </div>

      {chartRows.length > 1 && (
        <SectionCard title="Scenario paths — portfolio value (₹)" subtitle="Price + accumulated dividends, per scenario">
          <ChartFrame title="Value of the investment over the holding period">
            <LineChart data={chartRows} margin={{ top: 4, right: 8, left: 4, bottom: 0 }}>
              <CartesianGrid stroke={pal.grid} vertical={false} />
              <XAxis dataKey="year" stroke={pal.axis} fontSize={12} tickLine={false} axisLine={{ stroke: pal.grid }} />
              <YAxis stroke={pal.axis} fontSize={12} tickLine={false} axisLine={false} tickFormatter={(v: number) => (v >= 100000 ? `${(v / 100000).toFixed(1)}L` : `${(v / 1000).toFixed(0)}k`)} width={48} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(v) => (typeof v === "number" ? fmtINR(v) : "—")}
              />
              <Line dataKey="bull" stroke={pal.emerald} strokeWidth={2} dot={false} name="Bull" connectNulls />
              <Line dataKey="base" stroke={pal.teal} strokeWidth={2.5} dot={false} name="Base" connectNulls />
              <Line dataKey="bear" stroke={pal.rose} strokeWidth={2} dot={false} name="Bear" connectNulls />
            </LineChart>
          </ChartFrame>
        </SectionCard>
      )}

      <SectionCard
        title="Sensitivity — EPS growth × exit P/E"
        subtitle="Each cell: the total yearly return for that pair · the grid, not the single number, is the insight"
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-140 text-13">
            <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
              <tr>
                <th className="px-2 py-3 font-medium" title="Rows: assumed yearly EPS growth · Columns: assumed exit P/E">EPS growth ↓ / exit P/E →</th>
                {result.sensitivity.terminalPeValues.map((pe) => (
                  <th key={pe} className="px-2 py-3 text-right font-mono font-medium">
                    {pe.toFixed(1)}×
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.sensitivity.epsCagrValues.map((g, ri) => (
                <tr key={g} className="border-t border-term-border/60">
                  <td className="px-2 py-3 text-right font-mono text-term-muted">{g.toFixed(1)}%</td>
                  {result.sensitivity.cagr[ri].map((c, ci) => (
                    <td key={ci} className="px-2 py-3 text-right">
                      <span
                        className={cn(
                          "inline-block rounded-md px-2 py-1 font-mono text-13 tabular-nums",
                          c >= 12 ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : c >= 6 ? "bg-teal-500/10 text-teal-700 dark:text-teal-300" : c >= 0 ? "bg-amber-500/10 text-amber-700 dark:text-amber-300" : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                        )}
                        title={`EPS CAGR ${g}% × terminal P/E ${result.sensitivity.terminalPeValues[ci]}× → ${c.toFixed(1)}%/yr total CAGR`}
                      >
                        {c >= 0 ? "+" : ""}{c.toFixed(1)}
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-13 leading-relaxed text-term-subtle">{result.sensitivity.note}</p>
      </SectionCard>

      <SectionCard
        title="Where the return comes from (same assumptions)"
        subtitle="Earnings growth + dividends + multiple change — the anatomy of the middle-scenario return"
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          <Stat label="Earnings growth" value={fmtPct(decomposition.earningsGrowthComponentPct, 1, true)} tone="text-emerald-700 dark:text-emerald-300" />
          <Stat label="Dividend" value={fmtPct(decomposition.dividendComponentPct, 1, true)} tone="text-teal-700 dark:text-teal-300" />
          <Stat
            label={decomposition.valuationComponentPct >= 0 ? "P/E expansion" : "P/E contraction"}
            value={fmtPct(decomposition.valuationComponentPct, 1, true)}
            tone={decomposition.valuationComponentPct >= 0 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300"}
          />
          <Stat label="Interaction" value={fmtPct(decomposition.interactionPct, 2, true)} sub="compounding cross-term" />
          <Stat label="Scenario total" value={fmtPct(decomposition.totalScenarioReturnCagrPct, 1, true)} tone={decomposition.totalScenarioReturnCagrPct >= 8 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"} />
        </div>
        <p className="mt-2 text-13 leading-relaxed text-term-subtle">{decomposition.note}</p>
      </SectionCard>

      <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 dark:bg-amber-500/5 p-4">
        <p className="flex items-start gap-2 text-13 leading-relaxed text-amber-800/90 dark:text-amber-200/90">
          <AlertCircle className="mt-1 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
          <span>
            <span className="font-semibold">A what-if scenario, not a prediction.</span>{" "}
            {result.disclaimers.slice(1).join(" ")} The exit multiple is the assumption people get most wrong — check
            it against the company&apos;s own 5/10-year P/E history (in its dossier) before believing any cell.
          </span>
        </p>
      </div>
    </div>
  );
}
