"use client";

import * as React from "react";
import { SkeletonRows } from "./ui-bits";
import { cn } from "@/lib/utils";
import { Scale } from "lucide-react";

interface LegalRow {
  body: string;
  stage: string;
  caseNumber: string | null;
  dateKey: string;
  summary: string;
  partyName: string;
  sourceUrl: string | null;
  sourceName: string;
}

interface LegalResponse {
  ticker: string;
  count: number;
  rows: LegalRow[];
  note: string;
  error?: string;
}

export function LegalProceedingsCard({ ticker, className }: { ticker: string; className?: string }) {
  const [data, setData] = React.useState<LegalResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setData(null);
    setError(null);
    fetch(`/api/legal-proceedings?ticker=${encodeURIComponent(ticker)}`)
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as LegalResponse;
      })
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [ticker]);

  const bodyBadge = (body: string) =>
    body === "NCLT"
      ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
      : body === "NCLAT"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
        : "border-violet-500/40 bg-violet-500/10 text-violet-700 dark:text-violet-300";

  return (
    <div className={cn("rounded-lg border border-term-border bg-term-surface p-3", className)}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-13 font-semibold text-term-fg">
          <Scale className="h-4 w-4 text-rose-700 dark:text-rose-300" aria-hidden />
          Legal proceedings — NCLT/NCLAT/SAT
        </h3>
        <span className="font-mono text-11 text-term-faint">weekly ibbi.gov.in + sat.gov.in sweep</span>
      </div>
      {error != null ? (
        <p className="text-13 leading-relaxed text-term-faint">The legal-proceedings read failed ({error}) — nothing guessed.</p>
      ) : data == null ? (
        <SkeletonRows rows={3} />
      ) : data.count === 0 ? (
        <p className="text-13 leading-relaxed text-term-faint">
          No stored insolvency or enforcement order names this company among the parties — for a leveraged name that is
          itself the good news. Rows arrive from the weekly Monday 21:50 sweep (ibbi.gov.in&apos;s NCLT/NCLAT repository
          + SEBI SAT orders); run FETCH ALL to check now.
        </p>
      ) : (
        <div>
          <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {data.rows.map((r, i) => (
              <li key={`${r.body}-${r.dateKey}-${i}`} className="text-13 leading-snug text-term-subtle">
                <span className={cn("rounded-md border px-1.5 py-0.5 font-mono text-11", bodyBadge(r.body))}>{r.body}</span>{" "}
                <span className="font-mono font-semibold text-term-fg">{r.dateKey}</span> — {r.stage}
                {r.caseNumber ? <span className="text-term-faint"> · {r.caseNumber}</span> : null} · party: {r.partyName}
                {r.sourceUrl ? (
                  <>
                    {" "}
                    <a
                      href={r.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-sm underline decoration-dotted underline-offset-2 hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      order ({r.sourceName})
                    </a>
                  </>
                ) : null}
                <span className="block whitespace-normal text-11 text-term-faint">{r.summary}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-11 leading-relaxed text-term-faint">{data.note}</p>
        </div>
      )}
    </div>
  );
}
