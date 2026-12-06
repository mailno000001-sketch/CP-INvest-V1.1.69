"use client";

import * as React from "react";
import type { CoffeeCanResult } from "@/lib/engine/types";
import { saurabhMukherjeaTone, fmtPct, fmtCr } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CheckCircle2, XCircle, HelpCircle } from "lucide-react";
import { WhyExpander } from "./ui-bits";

function PassIcon({ ok }: { ok: boolean | null }) {
  if (ok === null) return <HelpCircle className="h-4 w-4 text-term-faint" aria-label="not testable" />;
  if (ok) return <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-300" aria-label="pass" />;
  return <XCircle className="h-4 w-4 text-rose-700 dark:text-rose-300" aria-label="fail" />;
}

export function SaurabhMukherjeaPanel({ cc }: { cc: CoffeeCanResult }) {
  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-term-fg">Saurabh Mukherjea — Consistent Compounders Test</h3>
          <p className="mt-1 text-13 text-term-subtle">
            The twin filter from his book Coffee Can Investing — one investor, one engine; each of the last 10 years tested independently, 10-year averages never used
          </p>
        </div>
        <span className={cn("rounded-md border px-3 py-1 font-mono text-xs font-bold", saurabhMukherjeaTone(cc.status))}>
          {cc.status}
        </span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
          <div className="text-12 uppercase tracking-wider text-term-faint">Years passed</div>
          <div className="font-mono text-base font-semibold text-emerald-700 dark:text-emerald-300">
            {cc.yearsPassed}
            <span className="text-xs text-term-faint"> / {cc.yearsTested}</span>
          </div>
        </div>
        <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
          <div className="text-12 uppercase tracking-wider text-term-faint">Years failed</div>
          <div className="font-mono text-base font-semibold text-rose-700 dark:text-rose-300">{cc.yearsFailed}</div>
        </div>
        <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
          <div className="text-12 uppercase tracking-wider text-term-faint">Not testable</div>
          <div className="font-mono text-base font-semibold text-term-subtle">{cc.yearsMissing}</div>
        </div>
        <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
          <div className="text-12 uppercase tracking-wider text-term-faint">Thresholds</div>
          <div className="font-mono text-base font-semibold text-amber-700 dark:text-amber-300">
            ≥{cc.revenueGrowthThresholdPct}% · ≥{cc.roceThresholdPct}%
          </div>
        </div>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-term-muted">{cc.summary}</p>

      {cc.stats && (
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
            <div className="text-12 uppercase tracking-wider text-term-faint">Revenue CAGR</div>
            <div className="font-mono text-sm font-semibold text-term-fg">{cc.stats.revenueCagr10y != null ? fmtPct(cc.stats.revenueCagr10y) : "—"}</div>
          </div>
          <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
            <div className="text-12 uppercase tracking-wider text-term-faint">{cc.stats.returnMetricName} avg</div>
            <div className="font-mono text-sm font-semibold text-term-fg">{cc.stats.averageRoce != null ? fmtPct(cc.stats.averageRoce) : "—"}</div>
          </div>
          <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
            <div className="text-12 uppercase tracking-wider text-term-faint">{cc.stats.returnMetricName} median</div>
            <div className="font-mono text-sm font-semibold text-term-fg">{cc.stats.medianRoce != null ? fmtPct(cc.stats.medianRoce) : "—"}</div>
          </div>
          <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
            <div className="text-12 uppercase tracking-wider text-term-faint">{cc.stats.returnMetricName} min</div>
            <div className="font-mono text-sm font-semibold text-term-fg">{cc.stats.minimumRoce != null ? fmtPct(cc.stats.minimumRoce) : "—"}</div>
          </div>
          <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
            <div className="text-12 uppercase tracking-wider text-term-faint">Min growth</div>
            <div className="font-mono text-sm font-semibold text-term-fg">{cc.stats.minimumRevenueGrowthPct != null ? fmtPct(cc.stats.minimumRevenueGrowthPct) : "—"}</div>
          </div>
          <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
            <div className="text-12 uppercase tracking-wider text-term-faint">Max {cc.stats.returnMetricName}</div>
            <div className="font-mono text-sm font-semibold text-term-fg">{cc.stats.maximumRoce != null ? fmtPct(cc.stats.maximumRoce) : "—"}</div>
          </div>
        </div>
      )}

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-140 text-xs">
          <thead>
            <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
              <th className="py-3 pr-3 font-medium">Year</th>
              <th className="py-3 pr-3 text-right font-medium">Revenue (₹ cr)</th>
              <th className="py-3 pr-3 text-right font-medium">Growth</th>
              <th className="py-3 pr-3 text-center font-medium">G ≥ 10%</th>
              <th className="py-3 pr-3 text-right font-medium">ROCE/ROE</th>
              <th className="py-3 pr-3 text-center font-medium">R ≥ 15%</th>
              <th className="py-3 text-center font-medium">Year verdict</th>
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums">
            {cc.years.map((y) => (
              <tr key={y.fiscalYear} className="border-b border-term-border/60 last:border-0">
                <td className="py-3 pr-3 text-term-muted">{y.fiscalYear}</td>
                <td className="py-3 pr-3 text-right text-term-subtle">
                  {y.revenue === null || y.revenue === undefined ? "—" : fmtCr(y.revenue)}
                </td>
                <td
                  className={cn(
                    "py-3 pr-3 text-right",
                    y.revenueGrowthPct == null
                      ? "text-term-faint"
                      : y.revenueGrowthPct >= 10
                        ? "text-emerald-700 dark:text-emerald-300"
                        : "text-rose-700 dark:text-rose-300"
                  )}
                >
                  {y.revenueGrowthPct == null ? "—" : fmtPct(y.revenueGrowthPct)}
                </td>
                <td className="py-3 pr-3 text-center">
                  <div className="flex justify-center">
                    <PassIcon ok={y.growthPass} />
                  </div>
                </td>
                <td
                  className={cn(
                    "py-3 pr-3 text-right",
                    y.rocePct == null
                      ? "text-term-faint"
                      : y.rocePct >= 15
                        ? "text-emerald-700 dark:text-emerald-300"
                        : "text-rose-700 dark:text-rose-300"
                  )}
                >
                  {y.rocePct == null ? "—" : fmtPct(y.rocePct)}
                </td>
                <td className="py-3 pr-3 text-center">
                  <div className="flex justify-center">
                    <PassIcon ok={y.rocePass} />
                  </div>
                </td>
                <td className="py-3 text-center">
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-2 py-1 text-12 font-semibold",
                      y.overallPass === null
                        ? "bg-term-inset text-term-subtle"
                        : y.overallPass
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
                    )}
                  >
                    {y.overallPass === null ? "N/A" : y.overallPass ? "PASS" : "FAIL"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cc.years.some((y) => y.note) && (
        <ul className="mt-2 space-y-1 text-12 text-term-faint">
          {cc.years
            .filter((y) => y.note)
            .map((y) => (
              <li key={y.fiscalYear}>
                · {y.fiscalYear}: {y.note}
              </li>
            ))}
        </ul>
      )}

      <WhyExpander label="Methodology" why={cc.methodology} defaultOpen={false} />
    </div>
  );
}
