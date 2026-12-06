"use client";

import * as React from "react";
import type { ValuationAssessment } from "@/lib/engine/types";
import { fmtX, fmtPct, fmtPrice } from "@/lib/format";
import { cn } from "@/lib/utils";
import { WhyExpander } from "./ui-bits";

function verdictTone(v: string): string {
  if (v === "Potentially undervalued") return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40";
  if (v === "Reasonably valued") return "bg-teal-500/15 text-teal-700 dark:text-teal-300 border-teal-500/40";
  if (v === "Richly valued") return "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40";
  return "bg-term-wash/15 text-term-muted border-term-wash/40";
}

export function ValuationPanel({
  valuation,
  price,
}: {
  valuation: ValuationAssessment;
  price: number | null | undefined;
}) {
  const iv = valuation.intrinsicValuePerShare;
  const range = valuation.intrinsicValuePerShareRange;
  const mos = valuation.marginOfSafetyPct;

  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-term-fg">Valuation & Margin of Safety</h3>
          <p className="mt-1 text-13 text-term-subtle">Industry-adjusted — the same metric is not applied blindly to every business</p>
        </div>
        <span className={cn("rounded-md border px-3 py-1 text-xs font-semibold", verdictTone(valuation.verdict))}>
          {valuation.verdict}
        </span>
      </div>

      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-105 text-xs">
          <thead>
            <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
              <th className="py-3 pr-3 font-medium">Multiple</th>
              <th className="py-3 pr-3 text-right font-medium">Value</th>
              <th className="py-3 pr-3 text-right font-medium">Sector median</th>
              <th className="py-3 font-medium">Interpretation</th>
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums">
            {valuation.multiples.map((m) => (
              <tr key={m.name} className="border-b border-term-border/60 last:border-0">
                <td className="py-3 pr-3 text-term-muted">{m.name}</td>
                <td className="py-3 pr-3 text-right text-term-fg">
                  {m.value === null || m.value === undefined ? (
                    <span title={m.unavailableReason ?? "Not available"} className="text-term-faint">
                      —{m.unavailableReason ? " (n/a)" : ""}
                    </span>
                  ) : m.name === "FCF yield" || m.name === "ROE" ? (
                    fmtPct(m.value)
                  ) : (
                    fmtX(m.value, 1)
                  )}
                </td>
                <td className="py-3 pr-3 text-right text-term-subtle">
                  {m.sectorMedian === null || m.sectorMedian === undefined ? "—" : fmtX(m.sectorMedian, 1)}
                </td>
                <td className="py-3 font-sans text-12 leading-snug text-term-subtle">
                  {m.interpretation}
                  {m.unavailableReason ? ` ${m.unavailableReason}` : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 grid gap-2 sm:grid-cols-3">
        <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
          <div className="text-12 uppercase tracking-wider text-term-faint">Market price</div>
          <div className="font-mono text-lg font-semibold text-term-fg">{fmtPrice(price)}</div>
        </div>
        <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
          <div className="text-12 uppercase tracking-wider text-term-faint">Intrinsic value est. (₹/sh)</div>
          <div className="font-mono text-lg font-semibold text-teal-700 dark:text-teal-300">
            {iv === null || iv === undefined ? "—" : fmtPrice(iv)}
            {range && (
              <span className="ml-1 text-12 text-term-faint">
                ({fmtPrice(range[0])}–{fmtPrice(range[1])})
              </span>
            )}
          </div>
        </div>
        <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
          <div className="text-12 uppercase tracking-wider text-term-faint">Margin of safety</div>
          <div
            className={cn(
              "font-mono text-lg font-semibold",
              mos === null || mos === undefined ? "text-term-subtle" : mos >= 25 ? "text-emerald-700 dark:text-emerald-300" : mos >= -10 ? "text-teal-700 dark:text-teal-300" : "text-rose-700 dark:text-rose-300"
            )}
          >
            {mos === null || mos === undefined ? "—" : fmtPct(mos, 0, true)}
          </div>
        </div>
      </div>

      <p className="mt-3 text-xs leading-relaxed text-term-muted">{valuation.why}</p>

      <div className="mt-3 rounded-md border border-term-border bg-term-bg/50 p-3">
        <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Method</p>
        <p className="mt-1 text-xs text-term-muted">{valuation.method}</p>
        <p className="mt-2 text-12 font-semibold uppercase tracking-wider text-term-faint">Assumptions (stress-test them)</p>
        <ul className="mt-1 space-y-1 text-13 text-term-subtle">
          {valuation.assumptions.map((a, i) => (
            <li key={i}>· {a}</li>
          ))}
        </ul>
      </div>

      <WhyExpander label="Industry treatment" why={valuation.industryNotes} defaultOpen={false} />
    </div>
  );
}
