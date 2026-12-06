"use client";

import * as React from "react";
import type {
  RelativeValuation,
  MarginOfSafetyAssessment,
  ReverseDcfResult,
  ReturnDecomposition,
  FinalReport,
  DcfBundle,
  DcfResult,
  DcfScenarioName,
} from "@/lib/engine/types";
import { SectionCard, Stat, Badge, WhyExpander, MetricCell } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtPct, fmtX, fmtPrice, fmtNum, scoreTone, classificationTone } from "@/lib/format";
import { AlertTriangle, TrendingDown, TrendingUp, Sigma, Ban } from "lucide-react";

export function RelativeValuationPanel({ rel, financial }: { rel: RelativeValuation; financial: boolean }) {
  const lender = financial;
  return (
    <SectionCard
      num={17}
      id="relative-valuation"
      title="Relative & Peer Valuation"
      subtitle="Today's multiple vs the company's OWN history and its sector peers"
    >
      <p className="text-xs leading-relaxed text-term-muted">{rel.interpretation}</p>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {lender ? (
          <>
            <Stat label="Current P/B" value={fmtX(rel.currentPb, 2)} />
            <Stat label="P/B 5Y median" value={fmtX(rel.medianPb5y, 2)} sub="own history" />
            <Stat label="P/B 10Y median" value={fmtX(rel.medianPb10y, 2)} sub="own history" />
            <Stat label="vs 5Y" value={fmtPct(rel.pbVs5yPct, 0, true)} tone={toneFor(rel.pbVs5yPct, "low")} />
            <Stat label="vs 10Y" value={fmtPct(rel.pbVs10yPct, 0, true)} tone={toneFor(rel.pbVs10yPct, "low")} />
            <Stat label="Sector median P/B" value={fmtX(rel.sectorMedianPb, 2)} />
          </>
        ) : (
          <>
            <Stat label="Current P/E" value={fmtX(rel.currentPe, 1)} />
            <Stat label="P/E 5Y median" value={fmtX(rel.medianPe5y, 1)} sub="own history" />
            <Stat label="P/E 10Y median" value={fmtX(rel.medianPe10y, 1)} sub="own history" />
            <Stat label="vs 5Y" value={fmtPct(rel.peVs5yPct, 0, true)} tone={toneFor(rel.peVs5yPct, "low")} />
            <Stat label="vs 10Y" value={fmtPct(rel.peVs10yPct, 0, true)} tone={toneFor(rel.peVs10yPct, "low")} />
            <Stat label="Sector median P/E" value={fmtX(rel.sectorMedianPe, 1)} />
          </>
        )}
      </div>

      {(() => {
        const rz = lender ? rel.pbVsSectorRobustZ : rel.peVsSectorRobustZ;
        if (rz === null || rz === undefined) return null;
        return (
          <div className="mt-2">
            <Stat
              label="vs sector (robust σ)"
              value={`${rz >= 0 ? "+" : ""}${rz.toFixed(1)}σ`}
              sub="winsorized cross-section"
              tone={Math.abs(rz) >= 3 ? "font-mono text-amber-600 dark:text-amber-400" : undefined}
            />
          </div>
        );
      })()}

      {!lender && (
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Stat label="EV/EBITDA" value={fmtX(rel.evEbitda, 1)} sub={rel.sectorMedianEvEbitda != null ? `sector ${fmtX(rel.sectorMedianEvEbitda, 1)}` : undefined} />
          <Stat label="P/FCF" value={fmtX(rel.pFcf, 1)} />
          <Stat label="FCF yield" value={fmtPct(rel.fcfYieldPct)} />
        </div>
      )}

      {rel.peers.length > 1 && (
        <div className="mt-4">
          <p className="mb-2 text-12 font-semibold uppercase tracking-wider text-term-faint">
            Sector peer set — multiples computed identically (cyclicals on normalised earnings)
          </p>
          <div className="max-h-64 overflow-x-auto overflow-y-auto rounded-md border border-term-border">
            <table className="w-full min-w-105 text-xs">
              <thead className="sticky top-0 bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                <tr>
                  <th className="px-3 py-3 font-medium">Peer</th>
                  <th className="px-3 py-3 text-right font-medium">{lender ? "P/B" : "P/E"}</th>
                  <th className="px-3 py-3 text-right font-medium">EV/EBITDA</th>
                  <th className="px-3 py-3 text-right font-medium">FCF yield</th>
                </tr>
              </thead>
              <tbody>
                {rel.peers.map((p) => (
                  <tr key={p.ticker} className="border-t border-term-border/60">
                    <td className="px-3 py-3 text-term-muted">
                      {p.name}
                      <span className="ml-2 font-mono text-12 text-term-faint">{p.ticker}</span>
                      {p.outlier && (
                        <span
                          className="ml-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-11 font-semibold text-amber-700 dark:text-amber-300"
                          title="Outside the sector's Tukey fences (1.5×IQR) — a genuine outlier. It keeps its row here (a fact, not noise) but the winsorized sector statistics cannot be dragged by it."
                        >
                          outlier
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-term-fg">
                      <MetricCell v={lender ? p.pb : p.pe}>{fmtX(lender ? p.pb : p.pe, 1)}</MetricCell>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-term-fg">
                      <MetricCell v={p.evEbitda}>{fmtX(p.evEbitda, 1)}</MetricCell>
                    </td>
                    <td className="px-3 py-3 text-right font-mono tabular-nums text-term-fg">
                      <MetricCell v={p.fcfYield}>{fmtPct(p.fcfYield)}</MetricCell>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {rel.notes.length > 0 && (
        <ul className="mt-2 space-y-1 text-13 text-term-faint">
          {rel.notes.map((n, i) => (
            <li key={i}>· {n}</li>
          ))}
        </ul>
      )}

      <WhyExpander
        why="A premium multiple is a claim about the future: it is only defensible when the quality chapters (returns, cash, moat) support it. A discount is a question: value or warning? Comparing a company against its OWN history separates 'the market re-rated the business' from 'the business changed'. Peer multiples are computed with the same engine — cyclicals on normalised earnings — so the comparison is apples-to-apples. Historical multiples are stored as data with per-row provenance; fewer than 3 observations withholds the median rather than guessing it."
      />
    </SectionCard>
  );
}

function toneFor(v: number | null | undefined, good: "high" | "low"): string | undefined {
  if (v === null || v === undefined) return undefined;
  if (good === "low") return v <= -10 ? "text-emerald-700 dark:text-emerald-300" : v >= 15 ? "text-amber-700 dark:text-amber-300" : "text-term-fg";
  return v >= 15 ? "text-emerald-700 dark:text-emerald-300" : v <= -10 ? "text-rose-700 dark:text-rose-300" : "text-term-fg";
}

export function MarginOfSafetyPanel({ mos }: { mos: MarginOfSafetyAssessment }) {
  return (
    <SectionCard
      num={20}
      id="margin-of-safety"
      title="Margin of Safety"
      subtitle="(Intrinsic Value − Price) ÷ Intrinsic Value — across scenario values and methods"
    >
      {mos.uncertaintyHigh && (
        <div className="mb-3 flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-3" role="alert">
          <AlertTriangle className="mt-1 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">High valuation uncertainty</p>
            <p className="mt-1 text-13 leading-relaxed text-amber-800/90 dark:text-amber-200/90">{mos.uncertaintyWhy}</p>
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Stat label="Conservative (bear)" value={fmtPrice(mos.conservativePerShare)} sub="DCF bear case" />
        <Stat label="Base value" value={fmtPrice(mos.basePerShare)} sub="DCF base case" />
        <Stat label="Bull value" value={fmtPrice(mos.bullPerShare)} sub="DCF bull case" />
        <Stat label="Earnings-power" value={fmtPrice(mos.earningsPowerPerShare)} sub="Part-1 Gordon/justified-P/B" />
        <Stat label="Current price" value={fmtPrice(mos.price)} tone="text-term-fg" />
      </div>

      <div className="mt-2 grid grid-cols-3 gap-3">
        <Stat label="MoS conservative" value={fmtPct(mos.mosConservativePct, 0, true)} tone={mosTone(mos.mosConservativePct)} />
        <Stat label="MoS base" value={fmtPct(mos.mosBasePct, 0, true)} tone={mosTone(mos.mosBasePct)} />
        <Stat label="MoS bull" value={fmtPct(mos.mosBullPct, 0, true)} tone={mosTone(mos.mosBullPct)} />
      </div>

      {mos.basePerShare !== null && mos.price !== null && (
        <div className="mt-4">
          <ValueLadder
            values={[
              { label: "Bear IV", v: mos.conservativePerShare },
              { label: "Base IV", v: mos.basePerShare },
              { label: "Bull IV", v: mos.bullPerShare },
              { label: "Earnings-power", v: mos.earningsPowerPerShare },
            ]}
            price={mos.price}
          />
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Badge
          className={cn(
            mos.verdict === "Wide margin of safety" && "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
            mos.verdict === "Fair margin of safety" && "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
            (mos.verdict === "Thin or negative margin" || mos.verdict === "Cannot assess") && "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
          )}
        >
          {mos.verdict}
        </Badge>
        <span className="text-13 text-term-faint">
          The spec of this tool: demand a margin of safety — but only you can decide which assumptions are conservative enough.
        </span>
      </div>

      <WhyExpander why={mos.why} />
    </SectionCard>
  );
}

function mosTone(v: number | null | undefined): string | undefined {
  if (v === null || v === undefined) return "text-term-faint";
  if (v >= 25) return "text-emerald-700 dark:text-emerald-300";
  if (v >= 10) return "text-teal-700 dark:text-teal-300";
  if (v >= -10) return "text-amber-700 dark:text-amber-300";
  return "text-rose-700 dark:text-rose-300";
}

function ValueLadder({ values, price }: { values: { label: string; v: number | null }[]; price: number | null }) {
  const pts = values.filter((x) => x.v !== null && x.v > 0).map((x) => ({ ...x, v: x.v as number }));
  if (price === null || price <= 0 || pts.length === 0) return null;
  const all = [...pts.map((p) => p.v), price];
  const lo = Math.min(...all) * 0.85;
  const hi = Math.max(...all) * 1.12;
  const pos = (v: number) => ((v - lo) / (hi - lo)) * 100;

  const anchor = (at: number) => (at > 60 ? "right-1.5" : "left-1.5");
  return (
    <div className="relative h-16 rounded-md border border-term-border bg-term-inset">
      {pts.map((p, i) => {
        const at = Math.min(97, Math.max(1, pos(p.v)));
        return (
          <div key={i} className="absolute top-1 h-4 w-1 rounded-md bg-chart-1" style={{ left: `${at}%` }} title={`${p.label}: ₹${p.v.toFixed(0)}`}>
            <div className={`absolute -top-0.5 ${anchor(at)} whitespace-nowrap font-mono text-13 text-term-subtle`}>{p.label}</div>
            <div className={`absolute top-3.5 ${anchor(at)} whitespace-nowrap font-mono text-12 text-teal-700 dark:text-teal-300`}>₹{p.v.toFixed(0)}</div>
          </div>
        );
      })}
      <div className="absolute bottom-2 h-8 w-0.5 bg-chart-3" style={{ left: `${Math.min(98, Math.max(1, pos(price)))}%` }}>
        {(() => { const priceAt = Math.min(98, Math.max(1, pos(price))); return (
          <div className={`absolute -top-1 ${priceAt > 60 ? "right-1" : "left-1"} whitespace-nowrap font-mono text-13 font-semibold text-amber-700 dark:text-amber-300`}>PRICE ₹{price.toFixed(0)}</div>
        ); })()}
      </div>
    </div>
  );
}

export function ReverseDcfPanel({ rev, financial }: { rev: ReverseDcfResult; financial: boolean }) {
  const verdictTone = {
    "Priced for unrealistic growth": "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
    "Priced for excellence": "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
    "Priced in line with history": "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
    "Price implies decline": "border-term-wash/40 bg-term-wash/15 text-term-muted",
    "Cannot assess": "border-term-wash/40 bg-term-wash/15 text-term-subtle",
  }[rev.verdict];

  return (
    <SectionCard
      num={19}
      id="reverse-dcf"
      title="Reverse DCF — What Is the Price Assuming?"
      subtitle="Solve for the growth today's price already demands, holding all else at base"
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <Stat label="Current price" value={fmtPrice(rev.price)} />
        <Stat
          label={financial ? "Required earnings growth" : "Required growth (solved)"}
          value={rev.requiredGrowthPct !== null ? `${fmtPct(rev.requiredGrowthPct, 1)}/yr` : "—"}
          tone={rev.requiredGrowthPct !== null ? (rev.requiredGrowthPct > 20 ? "text-rose-700 dark:text-rose-300" : rev.requiredGrowthPct > 12 ? "text-amber-700 dark:text-amber-300" : "text-teal-700 dark:text-teal-300") : "text-term-faint"}
          sub={rev.requiredGrowthPct !== null ? "to justify the price" : "outside solvable band"}
        />
        <Stat
          label={rev.impliedFcfGrowthPct !== null ? "Implied FCF growth" : "Implied book growth (lender)"}
          value={
            rev.impliedFcfGrowthPct !== null
              ? `${fmtPct(rev.impliedFcfGrowthPct, 1)}/yr`
              : rev.requiredGrowthPct !== null
                ? `${fmtPct(rev.requiredGrowthPct, 1)}/yr`
                : "—"
          }
          sub={rev.impliedFcfGrowthPct !== null ? "model: FCF tracks revenue at constant margins" : "growth ÷ retention → required ROE"}
        />
        <Stat
          label="Implied terminal margin"
          value={rev.impliedTerminalMarginPct !== null ? fmtPct(rev.impliedTerminalMarginPct, 1) : "n/a (lender)"}
          sub={rev.impliedTerminalMarginPct !== null ? "EBIT margin held flat by the model — stress it in the DCF Studio" : "interest spread is the margin"}
        />
        <Stat
          label="Required terminal multiple"
          value={rev.requiredTerminalMultiple !== null ? fmtX(rev.requiredTerminalMultiple, 0) : "—"}
          sub={financial ? "exit P/E at base growth" : "× terminal-year FCF"}
        />
      </div>

      <div className="mt-3">
        <Badge className={cn(verdictTone, "text-xs")}>{rev.verdict}</Badge>
      </div>

      {rev.justification && (
        <p className="mt-2 rounded-md border border-teal-500/30 bg-teal-500/10 dark:bg-teal-500/5 px-3 py-2 text-13 leading-relaxed text-term-muted">
          {rev.justification}
        </p>
      )}
      <p className="mt-2 text-xs leading-relaxed text-term-muted">{rev.why}</p>

      {rev.impliedAssumptions.length > 0 && (
        <div className="mt-3 rounded-md border border-term-border bg-term-bg/50 p-3">
          <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Implied assumptions the price demands</p>
          <ul className="mt-2 space-y-1 text-13 leading-relaxed text-term-muted">
            {rev.impliedAssumptions.map((a, i) => (
              <li key={i} className="flex gap-2">
                <span className="text-teal-700 dark:text-teal-500">·</span> {a}
              </li>
            ))}
          </ul>
        </div>
      )}

      <WhyExpander
        why={`Method: ${rev.assumptions.join(" ")} This is the antidote to 'great company, any price' thinking — an excellent business can be a poor investment when the price has already banked a decade of excellence. Compare the required growth to the delivered numbers above before trusting any DCF output.`}
      />
    </SectionCard>
  );
}

export function ReturnDecompositionPanel({ rd }: { rd: ReturnDecomposition }) {
  const parts = [
    { label: "Earnings growth", v: rd.earningsGrowthComponentPct, tone: "bg-emerald-400", icon: <TrendingUp className="h-4 w-4 text-emerald-700 dark:text-emerald-300" /> },
    { label: "Dividend", v: rd.dividendComponentPct, tone: "bg-teal-400", icon: <Sigma className="h-4 w-4 text-teal-700 dark:text-teal-300" /> },
    { label: rd.valuationComponentPct >= 0 ? "P/E expansion" : "P/E contraction", v: rd.valuationComponentPct, tone: rd.valuationComponentPct >= 0 ? "bg-amber-400" : "bg-rose-400", icon: rd.valuationComponentPct >= 0 ? <TrendingUp className="h-4 w-4 text-amber-700 dark:text-amber-300" /> : <TrendingDown className="h-4 w-4 text-rose-700 dark:text-rose-300" /> },
  ];
  const total = rd.totalScenarioReturnCagrPct;
  const scale = Math.max(1, ...parts.map((p) => Math.abs(p.v)), Math.abs(total));
  const mid = 50;

  return (
    <SectionCard
      num={21}
      id="return-decomposition"
      title="Return Decomposition"
      subtitle={`Where a ${rd.holdingYears}-year holding period's return would come from — earnings, dividends, multiple`}
    >
      <div className="space-y-3">
        {parts.map((p) => {
          const w = (Math.abs(p.v) / scale) * 45;
          const isNeg = p.v < 0;
          return (
            <div key={p.label} className="flex items-center gap-3">
              <div className="flex w-36 shrink-0 items-center gap-2 text-xs text-term-muted">
                {p.icon}
                {p.label}
              </div>
              <div className="relative h-5 flex-1 rounded-md bg-term-inset">
                <div className="absolute inset-y-0 left-1/2 w-px bg-term-inset" />
                <div
                  className={cn("absolute inset-y-1 rounded-md", p.tone)}
                  style={isNeg ? { right: `${mid}%`, width: `${w}%` } : { left: `${mid}%`, width: `${w}%` }}
                />
              </div>
              <div className={cn("w-16 shrink-0 text-right font-mono text-xs tabular-nums", p.v >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                {p.v >= 0 ? "+" : ""}
                {p.v.toFixed(1)}%
              </div>
            </div>
          );
        })}
        <div className="flex items-center gap-3 border-t border-term-border pt-3">
          <div className="w-36 shrink-0 text-xs font-semibold text-term-fg">Potential scenario return</div>
          <div className="flex-1 text-12 text-term-faint">
            ≈ earnings + dividend + valuation
            {Math.abs(rd.interactionPct) > 0.2 ? ` (+${rd.interactionPct.toFixed(1)}% compounding interaction)` : ""}
          </div>
          <div className={cn("w-16 shrink-0 text-right font-mono text-sm font-bold tabular-nums", total >= 8 ? "text-emerald-700 dark:text-emerald-300" : total >= 0 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300")}>
            {total >= 0 ? "+" : ""}
            {total.toFixed(1)}%
          </div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="EPS CAGR assumed" value={fmtPct(rd.epsCagrPct)} sub="10Y record-anchored" />
        <Stat label="Dividend yield" value={fmtPct(rd.dividendYieldPct)} />
        <Stat label="Entry P/E" value={fmtX(rd.currentPe, 1)} sub="today" />
        <Stat label="Exit P/E assumed" value={fmtX(rd.terminalPe, 1)} sub="own 5Y median" />
      </div>

      <WhyExpander why={rd.note} />
      <p className="mt-1 text-12 leading-relaxed text-term-faint">
        Scenario analysis, not a prediction — the exit multiple and growth rate are assumptions you can challenge in the Compounder Lab.
      </p>
    </SectionCard>
  );
}

const RULE_SUMMARY_TONES: Record<string, string> = {
  good: "border-emerald-500/40 bg-emerald-500/10 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  warn: "border-amber-500/40 bg-amber-500/10 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300",
  bad: "border-rose-500/40 bg-rose-500/10 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300",
  neutral: "border-term-border-strong bg-term-inset text-term-subtle",
};

export function FinalReportPanel({ report }: { report: FinalReport }) {
  const scoreRows: { label: string; v: number | null }[] = [
    { label: "Business Quality", v: report.businessQuality },
    { label: "Financial Quality", v: report.financialQuality },
    { label: "Growth Quality", v: report.growthQuality },
    { label: "Management", v: report.management },
    { label: "Saurabh Mukherjea Score", v: report.coffeeCanScore },
    { label: "Defensive Strength Score", v: report.defensiveStrengthScore },
    { label: "Compounder Score", v: report.compounderScore },
  ];
  return (
    <SectionCard
      num={22}
      id="final-report"
      title="Final Stock Report"
      subtitle="The one-page verdict — the rule summary, every score, the classification, the thesis and its breakers"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-md border px-3 py-1 font-mono text-xs font-bold", classificationTone(report.classification))}>
          {report.classification}
        </span>
        {report.valuationStage && (
          <Badge className={cn(
            report.valuationStage === "CHEAP" && "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
            report.valuationStage === "REASONABLE" && "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
            report.valuationStage === "FULLY VALUED" && "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
            (report.valuationStage === "EXPENSIVE" || report.valuationStage === "EXTREMELY EXPENSIVE") && "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
          )}>
            Stage: {report.valuationStage}
          </Badge>
        )}
        <Badge className={cn(
          report.valuationVerdict === "Cheap" && "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
          report.valuationVerdict === "Fair" && "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
          report.valuationVerdict === "Expensive" && "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
        )}>
          Valuation: {report.valuationVerdict}
        </Badge>
        <Badge>Margin of safety: {report.marginOfSafetyPct !== null ? fmtPct(report.marginOfSafetyPct, 0, true) : "—"}</Badge>
        {report.longTermInvestmentScore != null && (
          <Badge
            className={cn(

              "max-w-full whitespace-normal font-mono",
              report.hardGates?.anyTriggered && "line-through opacity-70",
            )}
          >
            Long-Term Investment Score: {report.longTermInvestmentScore}/100{report.hardGates?.anyTriggered ? " (GATED — hard gates override it)" : ""}
          </Badge>
        )}
      </div>

      {report.strictModesPassed && report.strictModesPassed.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {report.strictModesPassed.map((m) => (
            <span key={m} className="rounded-md border border-teal-500/40 bg-teal-500/10 dark:bg-teal-500/15 px-2 py-1 font-mono text-13 font-semibold tracking-wider text-teal-700 dark:text-teal-300" title="Strict discipline satisfied (PART 2 §2)">
              {m}
            </span>
          ))}
        </div>
      )}

      {report.ruleSummary && (
        <div className="mt-3 rounded-md border border-term-border bg-term-bg/50 p-3">
          <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Rule summary — PASS / FAIL by category</p>
          <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {report.ruleSummary.map((l) => (
              <div key={l.label} className="flex items-center justify-between gap-2 rounded-md border border-term-border/60 bg-term-surface px-2 py-2" title={l.detail}>
                <span className="text-13 font-medium text-term-muted">{l.label}</span>
                <span className={cn("rounded-md border px-2 py-1 font-mono text-13 font-bold tracking-wide", RULE_SUMMARY_TONES[l.kind])}>
                  {l.verdict}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {report.hardGates && (
        <div className={cn("mt-3 rounded-md border p-3", report.hardGates.anyTriggered ? "border-rose-500/40 bg-rose-500/10 dark:bg-rose-500/15" : "border-term-border bg-term-bg/40")}>
          <p className={cn("text-12 font-semibold uppercase tracking-wider", report.hardGates.anyTriggered ? "text-rose-700 dark:text-rose-300" : "text-term-faint")}>
            Hard gates — {report.hardGates.anyTriggered ? `${report.hardGates.triggeredCount} TRIGGERED (score cannot compensate)` : "all clear"}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {report.hardGates.gates.map((g) => (
              <span key={g.key} title={`${g.formula}\n\n${g.evidence.join(" · ")}\n\n${g.why}`} className={cn("cursor-help rounded-md border px-2 py-1 font-mono text-13 font-semibold tracking-wide", g.triggered ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300")}>
                {g.triggered ? "⚠ " : "✓ "}{g.name}
              </span>
            ))}
          </div>
          <p className="mt-2 text-12 leading-relaxed text-term-faint">{report.hardGates.effect}</p>
        </div>
      )}

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {scoreRows.map((s) => (
          <Stat key={s.label} label={s.label} value={s.v !== null ? <span className={scoreTone(s.v)}>{Math.round(s.v)}</span> : "—"} sub="/100" />
        ))}
      </div>

      <div className="mt-3 rounded-md border border-term-border bg-term-bg/50 p-3">
        <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Why this classification</p>
        <p className="mt-1 text-13 leading-relaxed text-term-muted">{report.classificationWhy}</p>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <div className="rounded-md border border-teal-500/30 bg-teal-500/10 dark:bg-teal-500/5 p-3">
          <p className="text-12 font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-300">Thesis — why this business may compound</p>
          <p className="mt-2 text-13 leading-relaxed text-term-muted">{report.thesis}</p>
        </div>
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 dark:bg-rose-500/5 p-3">
          <p className="text-12 font-semibold uppercase tracking-wider text-rose-700 dark:text-rose-300">Thesis breakers — what would invalidate it</p>
          <ul className="mt-2 space-y-2 text-13 leading-relaxed text-term-muted">
            {report.thesisBreakers.map((b, i) => (
              <li key={i} className="flex gap-2">
                <Ban className="mt-1 h-4 w-4 shrink-0 text-rose-600/70 dark:text-rose-400/70" />
                {b}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-3">
        <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Major risks (top {report.majorRisks.length})</p>
        <ul className="mt-2 space-y-2 text-13 leading-relaxed text-term-muted">
          {report.majorRisks.map((r, i) => (
            <li key={i} className="flex gap-2">
              <AlertTriangle className={cn("mt-1 h-4 w-4 shrink-0", i < 1 ? "text-rose-700 dark:text-rose-300" : "text-amber-700 dark:text-amber-300")} />
              {r}
            </li>
          ))}
        </ul>
      </div>

      <p className="mt-3 rounded-md border border-term-border bg-term-bg/40 p-3 text-12 leading-relaxed text-term-faint">
        {report.disclaimer}
      </p>
    </SectionCard>
  );
}

export function DcfResultTable({ result, financial }: { result: DcfResult; financial: boolean }) {
  if (result.rows.length === 0) {
    return (
      <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-13 leading-relaxed text-amber-800/90 dark:text-amber-200/90">
        {result.notes[0] ?? "The model refused this input combination."}
      </div>
    );
  }
  return (
    <div className="max-h-72 overflow-auto scrollbar rounded-md border border-term-border">
      <table className="w-full min-w-160 text-xs">
        <thead className="sticky top-0 bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
          <tr>
            <th className="px-3 py-3 font-medium">Yr</th>
            {!financial && <th className="px-3 py-3 text-right font-medium">Revenue (₹cr)</th>}
            {!financial && <th className="px-3 py-3 text-right font-medium">EBIT</th>}
            <th className="px-3 py-3 text-right font-medium">{financial ? "Earnings" : "NOPAT"}</th>
            <th className="px-3 py-3 text-right font-medium">{financial ? "Retained" : "Reinvest"}</th>
            <th className="px-3 py-3 text-right font-medium">{financial ? "Dividend" : "FCF"}</th>
            <th className="px-3 py-3 text-right font-medium">PV</th>
          </tr>
        </thead>
        <tbody>
          {result.rows.map((r) => (
            <tr key={r.year} className="border-t border-term-border/60">
              <td className="px-3 py-3 font-mono text-term-subtle">{r.year}</td>
              {!financial && <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{r.revenue !== null ? fmtNum(r.revenue, 0) : "—"}</td>}
              {!financial && <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{r.ebit !== null ? fmtNum(r.ebit, 0) : "—"}</td>}
              <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{fmtNum(r.nopat, 0)}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-term-subtle">{fmtNum(r.reinvestment, 0)}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-teal-700 dark:text-teal-300">{fmtNum(r.fcf, 0)}</td>
              <td className="px-3 py-3 text-right font-mono tabular-nums text-term-faint">{fmtNum(r.pvFcf, 0)}</td>
            </tr>
          ))}
          <tr className="border-t border-term-border-strong bg-term-surface font-medium">
            <td className="px-3 py-3 text-term-subtle" colSpan={financial ? 1 : 3}>
              Value build-up
            </td>
            <td className="px-3 py-3 text-right font-mono text-12 text-term-subtle" colSpan={financial ? 3 : 3}>
              <div className="space-y-1">
                <div>PV explicit ₹{fmtNum(result.pvExplicit, 0)} cr</div>
                <div>PV terminal ₹{fmtNum(result.pvTerminal, 0)} cr</div>
                {result.netDebt === null ? (
                  <div>Net debt adj. —</div>
                ) : result.netDebt < 0 ? (
                  <div>Net cash add. +₹{fmtNum(Math.abs(result.netDebt), 0)} cr</div>
                ) : (
                  <div>Net debt adj. −₹{fmtNum(result.netDebt, 0)} cr</div>
                )}
                <div className="text-teal-700 dark:text-teal-300">Equity ₹{fmtNum(result.equityValue, 0)} cr</div>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function DcfScenarioStrip({ dcf }: { dcf: DcfBundle }) {
  const names: DcfScenarioName[] = ["bear", "base", "bull"];
  return (
    <div className="grid grid-cols-3 gap-3">
      {names.map((n) => {
        const r = dcf.results[n];

        const spec = dcf.scenarios.find((s) => s.name === n);
        return (
          <div key={n} className={cn("rounded-md border p-3", n === "base" ? "border-teal-500/40 bg-teal-500/10 dark:bg-teal-500/5" : "border-term-border bg-term-inset")}>
            <p className="text-12 font-semibold uppercase tracking-wider text-term-subtle">{spec?.label ?? n}</p>
            <div className="mt-1 flex items-baseline gap-2">
              <span className={cn("font-mono text-15 font-bold tabular-nums", r.perShare !== null ? ((r.upsidePct ?? 0) > 0 ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300") : "text-term-faint")}>
                {r.perShare !== null ? `₹${r.perShare.toFixed(0)}` : "—"}
              </span>
              <span className="text-12 text-term-faint">/share</span>
            </div>
            <p className="mt-1 font-mono text-12 text-term-faint">
              {r.upsidePct !== null ? `${r.upsidePct >= 0 ? "+" : ""}${r.upsidePct.toFixed(0)}% vs price` : "model refused"}
            </p>
            <p className="mt-1 font-mono text-13 leading-relaxed text-term-faint">
              g {r.inputs.growthPct}% · m {r.inputs.ebitMarginPct}% · rein {r.inputs.reinvestmentPct}% · gT {r.inputs.terminalGrowthPct}%
            </p>
          </div>
        );
      })}
    </div>
  );
}
