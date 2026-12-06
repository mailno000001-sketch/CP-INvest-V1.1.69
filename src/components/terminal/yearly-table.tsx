"use client";

import * as React from "react";
import type { ComputedYearMetrics, YearlyFinancials } from "@/lib/engine/types";
import { fmtCr, fmtPct, fmtX, fmtNum } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Info } from "lucide-react";

type Col = {
  key: string;
  label: string;
  get: (r: ComputedYearMetrics & YearlyFinancials) => number | null | undefined;
  fmt: (v: number) => string;
  tone?: (v: number) => string;
};

const cols: Col[] = [
  { key: "revenue", label: "Revenue", get: (r) => r.revenue, fmt: (v) => fmtCr(v) },
  {
    key: "rg",
    label: "Rev gr%",
    get: (r) => r.revenueGrowthPct,
    fmt: (v) => fmtPct(v),
    tone: (v) => (v >= 10 ? "text-emerald-700 dark:text-emerald-300" : v >= 0 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300"),
  },
  { key: "pat", label: "PAT", get: (r) => r.pat, fmt: (v) => fmtCr(v) },
  { key: "eps", label: "EPS ₹", get: (r) => r.eps, fmt: (v) => fmtNum(v, 1) },
  {
    key: "ebitdaM",
    label: "EBITDA m%",
    get: (r) => r.ebitdaMarginPct,
    fmt: (v) => fmtPct(v),
  },
  { key: "gm", label: "Gross m%", get: (r) => r.grossMarginPct, fmt: (v) => fmtPct(v) },
  { key: "roce", label: "ROCE%", get: (r) => r.rocePct, fmt: (v) => fmtPct(v), tone: (v) => (v >= 15 ? "text-emerald-700 dark:text-emerald-300" : v >= 8 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300") },
  { key: "roe", label: "ROE%", get: (r) => r.roePct, fmt: (v) => fmtPct(v) },
  { key: "roa", label: "ROA%", get: (r) => r.roaPct, fmt: (v) => fmtPct(v) },
  { key: "cr", label: "Cur r", get: (r) => r.currentRatio, fmt: (v) => fmtX(v, 1), tone: (v) => (v >= 1.5 ? "text-emerald-700 dark:text-emerald-300" : v >= 1 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300") },
  { key: "qr", label: "Qck r", get: (r) => r.quickRatio, fmt: (v) => fmtX(v, 1) },
  { key: "cfoPat", label: "CFO/PAT", get: (r) => r.cfoToPat, fmt: (v) => fmtX(v, 2), tone: (v) => (v >= 0.8 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300") },
  { key: "fcf", label: "FCF", get: (r) => r.fcf, fmt: (v) => fmtCr(v), tone: (v) => (v >= 0 ? "text-term-muted" : "text-rose-700 dark:text-rose-300") },
  { key: "de", label: "D/E", get: (r) => r.debtToEquity, fmt: (v) => fmtX(v, 2) },
  { key: "ic", label: "Int cov", get: (r) => r.interestCoverage, fmt: (v) => fmtX(v) },
  { key: "ph", label: "Prom%", get: (r) => r.promoterHolding, fmt: (v) => fmtPct(v) },
  { key: "pledge", label: "Pledge%", get: (r) => r.promoterPledge, fmt: (v) => fmtPct(v), tone: (v) => (v > 25 ? "text-rose-700 dark:text-rose-300" : v > 0 ? "text-amber-700 dark:text-amber-300" : "text-term-subtle") },
  { key: "wc", label: "WC days", get: (r) => r.workingCapitalDays, fmt: (v) => fmtNum(v, 0) },
];

export function YearlyTable({
  computed,
  financials,
}: {
  computed: ComputedYearMetrics[];
  financials: YearlyFinancials[];
}) {
  const rows = computed.map((c, i) => ({ ...c, ...financials[i] }));
  return (
    <div className="overflow-x-auto rounded-md border border-term-border bg-term-inset">
      <table className="w-full min-w-245 text-13">
        <thead className="sticky top-0 bg-term-surface backdrop-blur">
          <tr className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
            <th scope="col" className="px-3 py-3 font-medium">FY</th>
            {cols.map((c) => (
              <th key={c.key} scope="col" className="px-2 py-3 text-right font-medium whitespace-nowrap">
                {c.label}
              </th>
            ))}
            <th scope="col" className="px-2 py-3 font-medium">Notes</th>
          </tr>
        </thead>
        <tbody className="font-mono tabular-nums">
          {rows.map((r) => (
            <tr key={r.fiscalYear} className="border-t border-term-border/60 hover:bg-term-surface/40">
              <td className="px-3 py-3 whitespace-nowrap text-term-muted">{r.fiscalYear}</td>
              {cols.map((c) => {
                const v = c.get(r);
                return (
                  <td key={c.key} className={cn("px-2 py-3 text-right whitespace-nowrap", v == null ? "text-term-faint" : c.tone ? c.tone(v) : "text-term-muted")}>
                    {v == null ? "—" : c.fmt(v)}
                  </td>
                );
              })}
              <td className="px-2 py-3 text-12 text-term-faint">
                {r.notes && r.notes.length > 0 ? (
                  <span className="inline-flex items-center gap-1">
                    <Info className="h-3 w-3 text-term-faint" />
                    <span className="max-w-45 truncate" title={r.notes.join("; ")}>
                      {r.notes.join("; ")}
                    </span>
                  </span>
                ) : (
                  ""
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
