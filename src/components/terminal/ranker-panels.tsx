"use client";

import * as React from "react";
import type {
  ValuationStageAssessment,
  RankerResult,
  ThesisBreakerReport,
  CompoundingTest,
  CompoundingTestCell,
} from "@/lib/engine/types";
import { SectionCard, Stat, WhyExpander } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtCr, fmtPct, fmtX, fmtPrice, scoreTone } from "@/lib/format";

const STAGE_TONES: Record<string, string> = {
  CHEAP: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  REASONABLE: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "FULLY VALUED": "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  EXPENSIVE: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  "EXTREMELY EXPENSIVE": "border-rose-500/40 bg-rose-500/25 text-rose-700 dark:text-rose-200",
  "CANNOT ASSESS": "border-term-border-strong bg-term-inset text-term-subtle",
};

function VoteBar({ vote }: { vote: number | null }) {
  if (vote === null) return <span className="font-mono text-12 text-term-faint">abstains</span>;
  const w = (Math.abs(vote) / 2) * 50;
  return (
    <div className="relative h-4 w-28 rounded-md bg-term-inset">
      <div className="absolute inset-y-0 left-1/2 w-px bg-term-border-strong" />
      <div
        className={cn("absolute inset-y-0.5 rounded-md", vote >= 0 ? "left-1/2 bg-emerald-500" : "bg-rose-500")}
        style={vote >= 0 ? { width: `${w}%` } : { right: "50%", width: `${w}%` }}
        role="img"
        aria-label={`vote ${vote >= 0 ? "+" : ""}${vote} of ±2`}
      />
      <span className={cn("absolute inset-y-0 flex items-center px-1 font-mono text-12 font-bold", vote >= 0 ? "left-1.5 text-emerald-700 dark:text-emerald-300" : "right-1.5 text-rose-700 dark:text-rose-300")}>
        {vote >= 0 ? "+" : ""}{vote}
      </span>
    </div>
  );
}

export function ValuationStagePanel({ stage }: { stage: ValuationStageAssessment }) {
  return (
    <SectionCard
      num={25}
      id="valuation-stage"
      title="Valuation Decision Engine — Five Stages"
      subtitle="CHEAP · REASONABLE · FULLY VALUED · EXPENSIVE · EXTREMELY EXPENSIVE — decided by multiple methods, never P/E alone"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-md border px-3 py-1 font-mono text-xs font-bold tracking-wider", STAGE_TONES[stage.stage])}>
          {stage.stage}
        </span>
        <span className="font-mono text-13 text-term-subtle">
          net vote <span className="font-bold text-term-fg">{stage.netVote !== null ? (stage.netVote >= 0 ? "+" : "") + stage.netVote : "—"}</span>
          {" "}of ±{stage.maxVote} · {stage.methodsAvailable}/{stage.methodsTotal} methods voted
        </span>
        {stage.disagreement && (
          <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 font-mono text-12 font-semibold tracking-wide text-amber-700 dark:text-amber-300" title={stage.disagreementWhy}>
            METHODS DISAGREE — treat as fragile
          </span>
        )}
      </div>

      <div className="mt-3 overflow-x-auto rounded-md border border-term-border">
        <table className="w-full min-w-130 text-xs">
          <thead className="bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
            <tr>
              <th className="px-3 py-3 font-medium">Method</th>
              <th className="px-3 py-3 font-medium">Reading</th>
              <th className="px-3 py-3 font-medium">Vote (−2…+2)</th>
              <th className="hidden px-3 py-3 font-medium sm:table-cell">Note</th>
            </tr>
          </thead>
          <tbody>
            {stage.evidence.map((e) => (
              <tr key={e.method} className="border-t border-term-border/60">
                <td className="px-3 py-3 font-medium text-term-fg">{e.method}</td>
                <td className="px-3 py-3 font-mono text-13 text-term-muted">{e.verdict}</td>
                <td className="px-3 py-3"><VoteBar vote={e.vote} /></td>
                <td className="hidden px-3 py-3 text-13 text-term-subtle sm:table-cell">{e.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-2 text-13 leading-relaxed text-term-muted">{stage.why}</p>
      <p className="mt-1 font-mono text-12 leading-relaxed text-term-faint">{stage.ladder}</p>

      <WhyExpander
        why={`${stage.disagreementWhy} A method that does not apply to the business (e.g. EV/EBITDA for lenders) or whose inputs are missing ABSTAINS — shown as an abstention, never counted as a zero. The stage is refused (CANNOT ASSESS) when fewer than 2 methods can vote, rather than leaning on a single number.`}
      />
    </SectionCard>
  );
}

export function RankerPanel({ ranker }: { ranker: RankerResult }) {
  return (
    <SectionCard
      num={16}
      id="ranker"
      title="Stock Ranker — Long-Term Investment Score"
      subtitle="Rule results in, disciplined score out — hard gates outrank arithmetic"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-md border px-3 py-1 font-mono text-xs font-bold", scoreTone(ranker.longTermInvestmentScore))}>
          {ranker.longTermInvestmentScore !== null ? `${ranker.longTermInvestmentScore}/100` : "not computable"}
        </span>
        <span className="font-mono text-13 text-term-subtle">
          {ranker.mode} · rule-mode pass {ranker.ruleModeScorePct !== null ? `${ranker.ruleModeScorePct}%` : "n/a"}
        </span>
        {ranker.gated && (
          <span className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-1 font-mono text-12 font-bold tracking-wide text-rose-700 dark:text-rose-300">
            GATED — {ranker.gates.triggeredCount} hard gate{ranker.gates.triggeredCount === 1 ? "" : "s"} override the score
          </span>
        )}
        {ranker.strictModesPassed.map((m) => (
          <span key={m} className="rounded-md border border-teal-500/40 bg-teal-500/10 dark:bg-teal-500/15 px-2 py-1 font-mono text-12 font-semibold tracking-wider text-teal-700 dark:text-teal-300">
            {m}
          </span>
        ))}
      </div>

      <div className="mt-3 overflow-x-auto rounded-md border border-term-border">
        <table className="w-full min-w-140 text-xs">
          <thead className="bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
            <tr>
              <th className="px-3 py-3 font-medium">Pillar</th>
              <th className="px-3 py-3 text-right font-medium">Weight</th>
              <th className="px-3 py-3 text-right font-medium">Score</th>
              <th className="px-3 py-3 text-right font-medium">Contribution</th>
              <th className="hidden px-3 py-3 font-medium sm:table-cell">Derivation (auditable)</th>
            </tr>
          </thead>
          <tbody>
            {ranker.pillars.map((p) => (
              <tr key={p.key} className="border-t border-term-border/60">
                <td className="px-3 py-3 font-medium text-term-fg">{p.label}</td>
                <td className="px-3 py-3 text-right font-mono text-13 text-term-muted">{p.weightPct.toFixed(0)}%</td>
                <td className={cn("px-3 py-3 text-right font-mono text-13 font-semibold", scoreTone(p.pillarScore))}>
                  {p.pillarScore ?? "n/a"}
                </td>
                <td className="px-3 py-3 text-right font-mono text-13 text-term-muted">
                  {p.contribution !== null ? p.contribution.toFixed(1) : "—"}
                </td>
                <td className="hidden px-3 py-3 text-13 text-term-subtle sm:table-cell">{p.how}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {ranker.categoryPasses.map((c) => (
          <span
            key={c.key}
            title={`${c.title}: ${c.passed}/${c.testable} rules pass${c.passPct !== null ? ` (${c.passPct}%)` : ""} — verdict ${c.verdict}`}
            className={cn(
              "rounded-md border px-2 py-1 font-mono text-12 font-semibold tracking-wide",
              c.passPct === null
                ? "border-term-border-strong bg-term-inset text-term-subtle"
                : c.passPct >= 70
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : c.passPct >= 45
                    ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                    : c.passPct >= 20
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
            )}
          >
            {c.letter} {c.passPct !== null ? `${c.passPct}%` : "n/a"}
          </span>
        ))}
      </div>

      <p className="mt-2 text-13 leading-relaxed text-term-muted">{ranker.summary}</p>

      <WhyExpander
        why="The score ranks, it never hides: every category pass% stays visible beside it, and HARD GATES (severe accounting warning, unsustainable debt, persistent negative cash flow, major governance warning, severe earnings deterioration) mark the stock GATED — excluded from LOW/MODERATE-risk best lists regardless of the number. Weights shown are the version-controlled defaults; the Best Stocks finder lets you edit them (they are re-normalized server-side). A pillar that cannot be measured (lender cash-flow rules abstain) is n/a and its weight redistributes automatically — never counted as zero."
      />
    </SectionCard>
  );
}

const BREAKER_TONES: Record<string, string> = {
  TRIGGERED: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  WATCH: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "NOT TRIGGERED": "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  "DATA UNAVAILABLE": "border-term-border-strong bg-term-inset text-term-subtle",
};

export function ThesisBreakersPanel({ report }: { report: ThesisBreakerReport }) {
  return (
    <SectionCard
      num={23}
      id="thesis-breakers"
      title="Thesis Breaker Engine — Measurable Invalidation Conditions"
      subtitle="Tripwires with thresholds and the current reading — re-checked every data refresh and annual review"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-md border px-3 py-1 font-mono text-xs font-bold", report.triggered > 0 ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300" : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300")}>
          {report.triggered > 0 ? `${report.triggered} TRIGGERED` : "NO BREAKER LIVE"}
        </span>
        {report.watch > 0 && (
          <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 font-mono text-12 font-semibold text-amber-700 dark:text-amber-300">
            {report.watch} on watch
          </span>
        )}
        <span className="font-mono text-12 text-term-faint">{report.breakers.length} tripwires armed</span>
      </div>

      <div className="mt-3 overflow-x-auto rounded-md border border-term-border">
        <table className="w-full min-w-155 text-xs">
          <thead className="bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
            <tr>
              <th className="px-3 py-3 font-medium">Breaker</th>
              <th className="px-3 py-3 font-medium">Condition (formula)</th>
              <th className="px-3 py-3 font-medium">Threshold</th>
              <th className="px-3 py-3 font-medium">Current</th>
              <th className="px-3 py-3 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {report.breakers.map((b) => (
              <tr key={b.ruleId} className={cn("border-t border-term-border/60", b.status === "TRIGGERED" && "bg-rose-500/[0.04] dark:bg-rose-500/[0.06]")}>
                <td className="px-3 py-3">
                  <div className="font-medium text-term-fg">{b.name}</div>
                  <div className="font-mono text-12 text-term-faint">{b.ruleId}</div>
                </td>
                <td className="px-3 py-3 text-13 leading-relaxed text-term-subtle" title={b.why}>{b.formula}</td>
                <td className="px-3 py-3 font-mono text-12 text-term-muted">{b.threshold}</td>
                <td className="px-3 py-3 font-mono text-13 font-semibold text-term-fg">{b.current}</td>
                <td className="px-3 py-3">
                  <span className={cn("inline-block rounded-md border px-2 py-1 font-mono text-12 font-bold tracking-wider", BREAKER_TONES[b.status])}>
                    {b.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-2 text-13 leading-relaxed text-term-muted">{report.summary}</p>

      <WhyExpander
        why="Each breaker is a measurable condition with an explicit threshold and the CURRENT reading — a thesis that cannot be invalidated is not a thesis, it is a belief. TRIGGERED means the investment case, as written, no longer holds: re-underwrite from primary sources or accept the evidence. The tool never tells you to sell; it tells you when your own written thesis has died. That is the annual thesis review's job, automated into tripwires."
      />
    </SectionCard>
  );
}

const EPS_CAGRS = [10, 15, 20];
const TERMINAL_PES = [15, 20, 25, 30];

export function CompoundingTestPanel({ test }: { test: CompoundingTest }) {
  const cells = React.useMemo(() => {
    const m = new Map<string, CompoundingTestCell>();
    for (const c of test.grid) m.set(`${c.epsCagrPct}-${c.terminalPe}`, c);
    return m;
  }, [test.grid]);

  const cagrTone = (v: number | null) =>
    v === null ? "text-term-faint" : v >= 15 ? "text-emerald-700 dark:text-emerald-300" : v >= 8 ? "text-teal-700 dark:text-teal-300" : v >= 0 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300";

  return (
    <SectionCard
      num={24}
      id="compounding-test"
      title="10-Year Compounding Test — Scenario Grid"
      subtitle="EPS CAGR (10/15/20%) × terminal P/E (15/20/25/30×) → future EPS, future price, CAGR, total return"
    >
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Current price" value={fmtPrice(test.price)} />
        <Stat label="Current EPS" value={test.eps !== null ? `₹${test.eps.toFixed(1)}` : "—"} />
        <Stat label="Dividend yield" value={fmtPct(test.dividendYieldPct)} sub="dividends counted as cash, not reinvested" />
        <Stat label="Grid" value="3 × 4" sub="12 scenarios + 3 revenue paths" />
      </div>

      <div className="mt-3 overflow-x-auto rounded-md border border-term-border">
        <table className="w-full min-w-160 text-xs">
          <thead className="bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
            <tr>
              <th className="px-3 py-3 font-medium">EPS CAGR ↓ · Exit P/E →</th>
              {TERMINAL_PES.map((pe) => (
                <th key={pe} className="px-3 py-3 text-right font-medium">{fmtX(pe, 0)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {EPS_CAGRS.map((g) => (
              <tr key={g} className="border-t border-term-border/60">
                <td className="px-3 py-3 font-mono text-13 font-semibold text-term-fg">{g}%/yr</td>
                {TERMINAL_PES.map((pe) => {
                  const c = cells.get(`${g}-${pe}`);
                  return (
                    <td key={pe} className="px-3 py-3 text-right">
                      {c && c.futurePrice !== null ? (
                        <div>
                          <div className="font-mono text-13 font-semibold text-term-fg">₹{Math.round(c.futurePrice).toLocaleString("en-IN")}</div>
                          <div className={cn("font-mono text-12", cagrTone(c.priceCagrPct))}>
                            {c.priceCagrPct !== null ? `${c.priceCagrPct >= 0 ? "+" : ""}${c.priceCagrPct.toFixed(1)}%/yr` : "—"} · {c.totalReturnX !== null ? `${c.totalReturnX.toFixed(1)}×` : "—"}
                          </div>
                          <div className="font-mono text-12 text-term-faint">EPS ₹{c.futureEps !== null ? c.futureEps.toFixed(0) : "—"}</div>
                        </div>
                      ) : (
                        <span className="font-mono text-12 text-term-faint">n/a</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 overflow-x-auto rounded-md border border-term-border">
        <table className="w-full min-w-140 text-xs">
          <thead className="bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
            <tr>
              <th className="px-3 py-3 font-medium">Revenue CAGR scenario</th>
              <th className="px-3 py-3 text-right font-medium">Revenue in 10Y</th>
              <th className="px-3 py-3 text-right font-medium">Net margin implied @ EPS 10%</th>
              <th className="px-3 py-3 text-right font-medium">@ 15%</th>
              <th className="px-3 py-3 text-right font-medium">@ 20%</th>
            </tr>
          </thead>
          <tbody>
            {test.revenueScenarios.map((s) => (
              <tr key={s.cagrPct} className="border-t border-term-border/60">
                <td className="px-3 py-3 font-mono text-13 font-semibold text-term-fg">{s.cagrPct}%/yr</td>
                <td className="px-3 py-3 text-right font-mono text-13 text-term-muted">{s.futureRevenue !== null ? fmtCr(s.futureRevenue, { compact: true }) : "—"}</td>
                {["10", "15", "20"].map((k) => (
                  <td key={k} className="px-3 py-3 text-right font-mono text-13 text-term-subtle">
                    {s.impliedNetMarginAtEps[k] !== null && s.impliedNetMarginAtEps[k] !== undefined ? `${s.impliedNetMarginAtEps[k]}%` : "—"}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-2 rounded-md border border-amber-500/30 bg-amber-500/10 dark:bg-amber-500/5 px-3 py-2 text-12 font-semibold tracking-wider text-amber-700 dark:text-amber-300">
        SCENARIO ANALYSIS — NOT A PREDICTION
      </p>
      <p className="mt-2 text-13 leading-relaxed text-term-muted">{test.note}</p>
    </SectionCard>
  );
}
