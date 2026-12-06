"use client";

import type { ShareholderYieldResult, ShareholderYieldVerdict } from "@/lib/engine/shareholder-yield";
import { SectionCard, Stat, Badge } from "./ui-bits";
import { cn } from "@/lib/utils";

const VERDICT_TONE: Record<ShareholderYieldVerdict, string> = {
  "STRONG RETURNER": "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  RETURNING: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  NEUTRAL: "border-term-border-strong bg-term-surface text-term-muted",
  DILUTING: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

function fmtPct(v: number | null): string {
  if (v == null) return "—";
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`;
}

export function ShareholderYieldCard({ result, ticker }: { result: ShareholderYieldResult; ticker?: string }) {
  const netTone =
    result.netShareholderYieldPct == null
      ? "text-term-faint"
      : result.netShareholderYieldPct >= 3
        ? "text-emerald-700 dark:text-emerald-300"
        : result.netShareholderYieldPct >= 1
          ? "text-teal-700 dark:text-teal-300"
          : result.netShareholderYieldPct >= -1
            ? "text-term-fg"
            : "text-rose-700 dark:text-rose-300";
  return (
    <SectionCard
      title="Shareholder Yield"
      subtitle={ticker ? `Dividends + buybacks − share dilution — ${ticker}` : "Dividends + buybacks − share dilution"}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("font-mono text-18 font-bold tabular-nums", netTone)}>
          {result.netShareholderYieldPct != null ? fmtPct(result.netShareholderYieldPct) : "—"}
        </span>
        {result.verdict != null ? (
          <span className={cn("rounded-md border px-2 py-1 text-13 font-semibold", VERDICT_TONE[result.verdict])}>
            {result.verdict}
          </span>
        ) : (
          <Badge className="border-term-border bg-term-inset text-term-faint italic">CANNOT GRADE — no measurable leg</Badge>
        )}
        {result.unknownBuybackCount > 0 && (
          <Badge className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" title="Rows without a disclosed buyback size are excluded from the sum — an unknown is not a zero.">
            {result.unknownBuybackCount} undisclosed buyback{result.unknownBuybackCount === 1 ? "" : "s"} excluded
          </Badge>
        )}
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat
          label="Dividend yield (12m)"
          value={fmtPct(result.dividendYieldPct)}
          sub={result.dividendYieldPct == null ? "not computable" : "dividends gone ex ÷ price"}
          tone={result.dividendYieldPct == null ? "text-term-faint" : undefined}
        />
        <Stat
          label="Buyback yield (12m)"
          value={fmtPct(result.buybackYieldPct)}
          sub={result.buybackYieldPct == null ? "not computable" : "disclosed buyback spend ÷ market cap"}
          tone={result.buybackYieldPct == null ? "text-term-faint" : undefined}
        />
        <Stat
          label="Share dilution (1y)"
          value={fmtPct(result.dilutionPct)}
          sub={
            result.dilutionPct == null
              ? "not computable"
              : result.dilutionPct < 0
                ? "shares retired — a return of cash"
                : result.dilutionPct > 0
                  ? "new shares issued"
                  : "share count unchanged"
          }
          tone={result.dilutionPct != null && result.dilutionPct > 0 ? "text-rose-700 dark:text-rose-300" : result.dilutionPct == null ? "text-term-faint" : undefined}
        />
      </div>

      <div className="mt-3 overflow-x-auto">
        <table className="w-full min-w-120 text-xs">
          <thead className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
            <tr>
              <th className="px-2 py-3 font-medium">Leg</th>
              <th className="px-2 py-3 text-right font-medium">Value</th>
              <th className="px-2 py-3 font-medium">Basis</th>
            </tr>
          </thead>
          <tbody>
            {result.components.map((c) => (
              <tr key={c.key} className="border-t border-term-border/60">
                <td className="px-2 py-3 text-term-muted">{c.label}</td>
                <td className={cn("px-2 py-3 text-right font-mono tabular-nums", c.value == null ? "text-term-faint italic" : "text-term-fg")}>
                  {c.value == null ? "n/a" : fmtPct(c.value)}
                </td>
                <td className="px-2 py-3 text-term-subtle">{c.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {result.notes.length > 0 && (
        <ul className="mt-3 space-y-1">
          {result.notes.map((n) => (
            <li key={n} className="text-12 leading-relaxed text-amber-700/90 dark:text-amber-300/90">
              — {n}
            </li>
          ))}
        </ul>
      )}

      <p className="mt-3 text-12 leading-relaxed text-term-faint">
        A yield is a measurement of cash returned over the last 12 months, not a promise of the next 12. Verdict bands:
        STRONG RETURNER ≥ 3% · RETURNING 1–3% · NEUTRAL −1–1% · DILUTING below −1% (net basis).
      </p>
    </SectionCard>
  );
}
