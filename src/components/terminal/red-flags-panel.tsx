"use client";

import * as React from "react";
import type { RedFlagReport } from "@/lib/engine/types";
import { severityTone } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AlertTriangle, ShieldCheck } from "lucide-react";

export function RedFlagsPanel({ report }: { report: RedFlagReport }) {
  const order = { high: 0, medium: 1, low: 2 } as const;
  const flags = [...report.flags].sort((a, b) => order[a.severity] - order[b.severity]);

  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wider text-term-fg">Red Flag Engine</h3>
          <p className="mt-1 text-13 text-term-subtle">
            {report.checkedRules} accounting & governance patterns checked — these are questions to
            investigate, never accusations
          </p>
        </div>
        <div className="flex gap-2">
          <span className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-1 font-mono text-xs font-semibold text-rose-700 dark:text-rose-300">
            {report.highCount} high
          </span>
          <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 font-mono text-xs font-semibold text-amber-700 dark:text-amber-300">
            {report.mediumCount} medium
          </span>
          <span className="rounded-md border border-term-wash/40 bg-term-wash/15 px-2 py-1 font-mono text-xs font-semibold text-term-muted">
            {report.lowCount} low
          </span>
        </div>
      </div>

      {flags.length === 0 ? (
        <div className="mt-4 flex items-start gap-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 dark:bg-emerald-500/5 p-3">
          <ShieldCheck className="mt-1 h-4 w-4 shrink-0 text-emerald-700 dark:text-emerald-300" />
          <p className="text-xs leading-relaxed text-term-muted">
            No flagged patterns in the available record ({report.cleanCount} of {report.checkedRules} rules
            explicitly passed, the rest not applicable). Absence of flags is not proof of safety — it only
            means none of these {report.checkedRules} patterns showed up in the data.
          </p>
        </div>
      ) : (
        <ul className="mt-4 space-y-3">
          {flags.map((f) => (
            <li
              key={f.key}
              className={cn(
                "rounded-md border p-3",
                f.severity === "high"
                  ? "border-rose-500/30 bg-rose-500/10 dark:bg-rose-500/5"
                  : f.severity === "medium"
                    ? "border-amber-500/30 bg-amber-500/10 dark:bg-amber-500/5"
                    : "border-term-border-strong bg-term-bg/40"
              )}
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className={cn(
                    "mt-1 h-4 w-4 shrink-0",
                    f.severity === "high" ? "text-rose-700 dark:text-rose-300" : "text-amber-700 dark:text-amber-300"
                  )}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn("rounded-md border px-2 py-1 text-12 font-bold uppercase tracking-wider", severityTone(f.severity))}>
                      {f.severity}
                    </span>
                    <span className="font-mono text-12 text-term-faint">{f.rule}</span>
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-term-fg">{f.message}</p>
                  {f.evidence.length > 0 && (
                    <ul className="mt-2 space-y-1 font-mono text-12 text-term-subtle">
                      {f.evidence.map((e, i) => (
                        <li key={i}>· {e}</li>
                      ))}
                    </ul>
                  )}
                  {f.yearsAffected.length > 0 && (
                    <p className="mt-2 text-12 text-term-faint">
                      Years affected: {f.yearsAffected.join(", ")}
                    </p>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-3 text-12 leading-relaxed text-term-faint">
        Language policy: every finding is phrased as a potential risk that requires investigation from
        primary sources (annual reports, auditor&apos;s reports, exchange filings). The engine does not —
        and cannot — allege fraud.
      </p>
    </div>
  );
}
