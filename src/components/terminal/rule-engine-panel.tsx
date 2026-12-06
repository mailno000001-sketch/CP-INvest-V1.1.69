"use client";

import * as React from "react";
import type { RuleReport, RuleGroup, RuleResult, RuleStatus } from "@/lib/engine/types";
import { cn } from "@/lib/utils";
import { rfCiteTooltip } from "./ui-bits";
import { ChevronDown, ShieldCheck, Cog, FileSearch } from "lucide-react";

const PILL_TONE = {
  good: "border-emerald-500/40 bg-emerald-500/10 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  warn: "border-amber-500/40 bg-amber-500/10 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300",
  bad: "border-rose-500/40 bg-rose-500/10 dark:bg-rose-500/15 text-rose-700 dark:text-rose-300",
  neutral: "border-term-border-strong bg-term-wash/10 text-term-subtle",
  neutralMuted: "border-term-border-strong bg-term-wash/10 text-term-muted",
} as const;

function statusPill(status: RuleStatus): string {
  switch (status) {
    case "PASS":
      return PILL_TONE.good;
    case "FAIL":
      return PILL_TONE.bad;
    case "NOT APPLICABLE":
      return PILL_TONE.neutral;
    default:
      return PILL_TONE.warn;
  }
}

function verdictPill(kind: RuleGroup["verdictKind"]): string {
  switch (kind) {
    case "good":
      return PILL_TONE.good;
    case "warn":
      return PILL_TONE.warn;
    case "bad":
      return PILL_TONE.bad;
    default:
      return PILL_TONE.neutralMuted;
  }
}

function RuleRow({ r }: { r: RuleResult }) {
  const [open, setOpen] = React.useState(false);
  return (
    <>
      <tr
        className={cn(
          "cursor-pointer border-t border-term-border/60 transition-colors hover:bg-term-inset/40 focus-visible:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          r.status === "FAIL" && "bg-rose-500/[0.04] dark:bg-rose-500/[0.06]"
        )}
        tabIndex={0}
        aria-expanded={open}
        aria-label={`${r.ruleName} — ${r.status}. ${r.reason}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((o) => !o);
          }
        }}
      >
        <td className="px-2 py-3 align-top">
          <div className="flex items-center gap-1">
            <ChevronDown className={cn("h-3 w-3 shrink-0 text-term-faint transition-transform", open && "rotate-180")} />
            <div>
              <div className="font-medium text-term-fg">{r.ruleName}</div>
              <div className="font-mono text-12 text-term-faint">
                {r.ruleId}
                {r.cite ? <span title={rfCiteTooltip(r.cite)}> · {r.cite}</span> : null}
              </div>
            </div>
          </div>
        </td>
        <td className="px-2 py-3 align-top font-mono text-13 tabular-nums text-term-muted">{r.actual}</td>
        <td className="hidden px-2 py-3 align-top font-mono text-13 tabular-nums text-term-subtle sm:table-cell">{r.threshold}</td>
        <td className="px-2 py-3 align-top">
          <span className={cn("inline-block rounded-md border px-2 py-1 font-mono text-12 font-semibold tracking-wider", statusPill(r.status))}>
            {r.status}
          </span>
        </td>
        <td className="hidden px-2 py-3 align-top text-13 leading-relaxed text-term-subtle lg:table-cell">{r.reason}</td>
      </tr>
      {open && (
        <tr className="border-t border-term-border/60 bg-term-bg/50">
          <td colSpan={5} className="px-3 py-3">
            <div className="grid gap-x-6 gap-y-2 text-13 leading-relaxed md:grid-cols-2">
              <div>
                <div className="mb-1 font-mono text-12 uppercase tracking-wider text-teal-700 dark:text-teal-300">Formula</div>
                <p className="text-term-muted">{r.formula}</p>
              </div>
              <div>
                <div className="mb-1 font-mono text-12 uppercase tracking-wider text-teal-700 dark:text-teal-300">Required inputs (used)</div>
                <ul className="space-y-1 font-mono text-12 text-term-subtle">
                  {r.inputs.map((i, k) => (
                    <li key={k}>· {i}</li>
                  ))}
                </ul>
              </div>
              <div className="md:col-span-2 lg:col-span-1">
                <div className="mb-1 font-mono text-12 uppercase tracking-wider text-teal-700 dark:text-teal-300">Explanation</div>
                <p className="text-term-muted">{r.reason}</p>
              </div>
              <div>
                <div className="mb-1 font-mono text-12 uppercase tracking-wider text-teal-700 dark:text-teal-300">Data period · source</div>
                <p className="font-mono text-12 text-term-subtle">
                  {r.dataPeriod} · {r.dataSource}
                </p>
              </div>
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function RuleGroupSection({ g, defaultOpen }: { g: RuleGroup; defaultOpen: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [showMethod, setShowMethod] = React.useState(false);
  return (
    <div className="rounded-lg border border-term-border bg-term-surface">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center justify-between gap-2 px-3 py-3 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <ChevronDown className={cn("h-4 w-4 shrink-0 text-term-faint transition-transform", open && "rotate-180")} />
          <span className="text-sm font-semibold tracking-wider text-term-fg uppercase">{g.title}</span>
          <span className={cn("rounded-md border px-2 py-1 font-mono text-12 font-semibold tracking-wider", verdictPill(g.verdictKind))}>
            {g.verdict}
          </span>
          <span className="font-mono text-12 text-term-faint">
            {g.counts.passed} pass · {g.counts.failed} fail
            {g.counts.notApplicable > 0 && ` · ${g.counts.notApplicable} n/a`}
            {g.counts.dataUnavailable > 0 && ` · ${g.counts.dataUnavailable} gaps`}
          </span>
        </div>
      </button>
      <div className="px-3 pb-2 text-13 leading-relaxed text-term-subtle">{g.verdictWhy}</div>
      {open && (
        <div className="border-t border-term-border/60 px-1 pb-2 pt-1">
          <div className="mb-1 px-2">
            <button
              type="button"
              onClick={() => setShowMethod((s) => !s)}
              className="inline-flex items-center gap-1 rounded-md text-13 font-medium text-teal-700 dark:text-teal-400 hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Cog className="h-3 w-3" />
              {showMethod ? "Hide methodology" : "How this engine works"}
            </button>
            {showMethod && (
              <p className="mt-2 rounded-md border border-term-border bg-term-inset/50 p-3 text-13 leading-relaxed text-term-muted">
                {g.methodology}
              </p>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-140 border-collapse text-xs">
              <thead>
                <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                  <th className="px-2 py-3 font-medium">Rule</th>
                  <th className="px-2 py-3 font-medium">Actual</th>
                  <th className="hidden px-2 py-3 font-medium sm:table-cell">Threshold</th>
                  <th className="px-2 py-3 font-medium">Result</th>
                  <th className="hidden px-2 py-3 font-medium lg:table-cell">Explanation</th>
                </tr>
              </thead>
              <tbody>
                {g.rules.map((r) => (
                  <RuleRow key={r.ruleId} r={r} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function RuleEnginePanel({ report }: { report: RuleReport }) {
  const s = report.summary;
  return (
    <section id="rule-engine" className="space-y-3">
      <div className="rounded-lg border border-teal-500/30 bg-teal-500/5 dark:bg-teal-500/10 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSearch className="h-4 w-4 text-teal-700 dark:text-teal-300" />
            <h3 className="text-sm font-semibold tracking-wider text-term-fg uppercase">Rule Engine Report</h3>
            <span className="rounded-md border border-teal-500/40 bg-teal-500/10 dark:bg-teal-500/15 px-2 py-1 font-mono text-12 font-semibold text-teal-700 dark:text-teal-300">
              v{report.version}
            </span>
          </div>
          <div className="flex items-center gap-2 font-mono text-12 text-term-subtle">
            <ShieldCheck className="h-3 w-3 text-teal-700 dark:text-teal-300" />
            {s.passed} pass · {s.failed} fail · {s.notApplicable} n/a · {s.dataUnavailable} data gaps
          </div>
        </div>
        <p className="mt-2 text-13 leading-relaxed text-term-muted">
          {report.determinismNote} Thresholds are version-controlled and listed in the methodology panel.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {[
            { label: "Saurabh Mukherjea", value: s.coffeeCan },
            { label: "Compounder", value: s.compounderProfile },
            { label: "Financial Strength", value: s.financialStrength },
            { label: "Earnings Quality", value: s.earningsQuality },
            { label: "Cash Flow", value: s.cashFlow },
            { label: "Management", value: s.management },
            { label: "Moat", value: s.competitiveAdvantage },
            { label: "Margin of Safety", value: s.marginOfSafety },
            { label: "Risk", value: s.risk },
            ...(s.sectorEngine ? [{ label: `Sector: ${s.sectorEngine.title}`, value: s.sectorEngine.verdict }] : []),
          ].map((v) => (
            <span key={v.label} className="inline-flex items-center gap-2 rounded-md border border-term-border bg-term-surface px-2 py-1 text-12">
              <span className="text-term-faint">{v.label}</span>
              <span className="font-mono font-semibold text-term-fg">{v.value}</span>
            </span>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        {report.groups.map((g, i) => (
          <RuleGroupSection key={g.key} g={g} defaultOpen={i < 3} />
        ))}
      </div>
    </section>
  );
}
