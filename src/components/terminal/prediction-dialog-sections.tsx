"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Activity, AlertTriangle, BarChart3, CalendarClock, CalendarRange, Coins, History, Layers, Loader2, PieChart, ReceiptText, RotateCcw, Save, Scale, ShieldCheck, Sigma, SlidersHorizontal, Tornado, Users, Clock } from "lucide-react";
import { Badge, Stat } from "./ui-bits";
import type { ForwardPrediction, FactorContribution, MonthPoint } from "@/lib/engine/forward-prediction";
import type { SuggestedBand } from "@/lib/engine/position-sizing";
import type { PredictionDiff } from "@/lib/engine/prediction-diff";
import type { AnalogueResult, AnalogueTarget, ShortHorizonBaseRates } from "@/lib/engine/analogue-engine";
import type { DrawdownExpectationResult } from "@/lib/engine/drawdown-expectation";
import type { ThesisBreakerReport } from "@/lib/engine/types";
import type { TornadoResult } from "@/lib/engine/sensitivity";
import type { GrowthPathPoint } from "@/lib/engine/long-horizon-projection";
import type { HorizonPoint, FundLongProjection, HoldingReadiness } from "@/lib/engine/fund-projection";
import { fmt, fmtSigned, toneOf, fmtInr, CONF_TONE, DIR_TONE, BREAKER_TONE } from "./prediction-dialog-helpers";
import type { PredictionResponse, PersistedDistribution, StockLongResponse } from "./prediction-dialog-types";

export function BandChart({
  months,
  drawdownLine,
}: {
  months: MonthPoint[];

  drawdownLine?: ForwardPrediction["drawdownLine"];
}) {
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(560);

  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setWidth(Math.max(260, e.contentRect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (months.length < 2) return null;
  const W = width;
  const H = 190;
  const padL = 8;
  const padR = 56;
  const padT = 10;
  const padB = 20;

  const vals = months.flatMap((m) => [m.bearPct, m.basePct, m.bullPct]);

  if (drawdownLine) vals.push(...drawdownLine.linePcts);
  const min = Math.min(...vals, 0);
  const max = Math.max(...vals, 0);
  const span = max - min || 1;

  const x = (i: number) => padL + (i / (months.length - 1)) * (W - padL - padR);
  const y = (v: number) => padT + (1 - (v - min) / span) * (H - padT - padB);

  const line = (key: "bearPct" | "basePct" | "bullPct") =>
    months.map((m, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(m[key]).toFixed(1)}`).join(" ");

  const ddLine = drawdownLine
    ? drawdownLine.linePcts
        .map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
        .join(" ")
    : null;
  const band = `${line("bullPct")} L${x(months.length - 1).toFixed(1)},${y(months[months.length - 1].bearPct).toFixed(1)} ${months
    .slice()
    .reverse()
    .map((m, i) => `L${x(months.length - 1 - i).toFixed(1)},${y(m.bearPct).toFixed(1)}`)
    .join(" ")} Z`;

  const zeroY = y(0);
  const last = months[months.length - 1];

  return (
    <div ref={wrapRef} className="relative w-full">
      <div className="pointer-events-none absolute right-14 top-1 z-10 font-mono text-12 tabular-nums">
        <span className={toneOf(last.basePct)}>
          12m base {fmtSigned(last.basePct)} · {fmtSigned(last.bearPct)} / {fmtSigned(last.bullPct)}
        </span>
      </div>
      <svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`12-month forward return path: bear, base and bull lines${drawdownLine ? " and the expected drawdown (p90) model line" : ""}`}>
        <line x1={padL} y1={zeroY} x2={W - padR} y2={zeroY} stroke="currentColor" className="text-term-border" strokeWidth={1} strokeDasharray="3 3" />
        <path d={band} className="fill-chart-3/10" />
        <path d={line("bearPct")} fill="none" className="stroke-chart-4" strokeWidth={1.5} strokeDasharray="4 3" />
        <path d={line("bullPct")} fill="none" className="stroke-chart-2" strokeWidth={1.5} strokeDasharray="4 3" />
        <path d={line("basePct")} fill="none" className="stroke-chart-1" strokeWidth={2.25} />
        {ddLine && <path d={ddLine} fill="none" className="stroke-chart-3" strokeWidth={1.5} strokeDasharray="2 3" />}
        {[1, 3, 6, 9, 12].map((m) => {
          const i = m - 1;
          return (
            <g key={m}>
              <circle cx={x(i)} cy={y(months[i].basePct)} r={2.6} className="fill-chart-1" />
              <text x={x(i)} y={H - 6} textAnchor="middle" className="fill-current text-term-faint" fontSize={12} fontFamily="ui-monospace, monospace">
                {m}m
              </text>
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap gap-3 px-1 pt-1 text-12 text-term-subtle">
        <span className="flex items-center gap-1">
          <span className="inline-block h-0.5 w-4 bg-teal-500" aria-hidden /> base (model)
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-emerald-500" aria-hidden /> bull
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-rose-500" aria-hidden /> bear
        </span>
        {drawdownLine && (
          <span
            className="flex items-center gap-1"
            title={drawdownLine.note}
          >
            <span className="inline-block h-0.5 w-4 border-t-2 border-dotted border-amber-500" aria-hidden />{" "}
            expected drawdown (p90) — a MODEL line, not a floor
          </span>
        )}
      </div>
      {drawdownLine && (
        <p className="mt-1 px-1 text-12 leading-relaxed text-term-faint" title={drawdownLine.note}>
          <span className="font-semibold text-amber-700 dark:text-amber-300">
            Expected drawdown (p90): −{fmt(drawdownLine.p90DrawdownPct)}%
          </span>{" "}
          —{" "}
          {drawdownLine.source === "monte-carlo-p10"
            ? "the Monte Carlo left tail (the worst simulated decile of 12-month outcomes; an intra-path fall can be deeper)"
            : drawdownLine.source === "analogue-cohort-p90"
              ? "the analogue cohort's own worst-decile fall (the historical companies most like this one — the same source the 3–20 year view's drawdown card shows)"
              : "the vol-anchored fallback (1.28 × the resolved forward volatility — the honest floor when neither a simulation nor a cohort exists)"}{" "}
          — a MODEL line, not a floor, never a stop-loss.
        </p>
      )}
    </div>
  );
}

export function MonthTable({ months }: { months: MonthPoint[] }) {
  return (
    <div className="max-h-72 overflow-y-auto rounded-md border border-term-border">
      <table className="w-full border-collapse text-12">
        <thead className="sticky top-0 z-10 bg-term-faint">
          <tr className="text-left text-12 text-term-subtle">
            <th className="px-3 py-3 font-semibold">Month</th>
            <th className="px-3 py-3 text-right font-semibold">Bear</th>
            <th className="px-3 py-3 text-right font-semibold">Base</th>
            <th className="px-3 py-3 text-right font-semibold">Bull</th>
            <th className="px-3 py-3 text-right font-semibold">Base ₹</th>
          </tr>
        </thead>
        <tbody className="font-mono tabular-nums">
          {months.map((m) => (
            <tr key={m.month} className="border-t border-term-border/60">
              <td className="px-3 py-3 text-term-muted">M{m.month}</td>
              <td className={cn("px-3 py-3 text-right", toneOf(m.bearPct))}>{fmtSigned(m.bearPct)}</td>
              <td className={cn("px-3 py-3 text-right font-semibold", toneOf(m.basePct))}>{fmtSigned(m.basePct)}</td>
              <td className={cn("px-3 py-3 text-right", toneOf(m.bullPct))}>{fmtSigned(m.bullPct)}</td>
              <td className="px-3 py-3 text-right text-term-muted">{m.priceBase === null ? "—" : fmt(m.priceBase, 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SwingCard({ p }: { p: NonNullable<ForwardPrediction["swing"]> }) {
  const rr = p.riskRewardRatio;
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Activity className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Swing signal</span>
        <Badge className={DIR_TONE[p.direction]} title="Model direction over the swing horizon">
          {p.direction.toUpperCase()}
        </Badge>
        <Badge className={CONF_TONE[p.confidence]}>{p.confidence} confidence</Badge>
        <span className="font-mono text-12 text-term-subtle">horizon {p.horizonMonths}m</span>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <p className="text-12 text-term-faint">Expected move</p>
          <p className={cn("font-mono text-13 font-semibold tabular-nums", toneOf(p.expectedMovePct))}>{fmtSigned(p.expectedMovePct)}</p>
        </div>
        <div>
          <p className="text-12 text-term-faint">Entry zone ₹</p>
          <p className="font-mono text-13 tabular-nums text-term-fg">
            {p.entryZone ? `${fmt(p.entryZone[0], 0)}–${fmt(p.entryZone[1], 0)}` : "—"}
          </p>
        </div>
        <div>
          <p className="text-12 text-term-faint">Target / Stop ₹</p>
          <p className="font-mono text-13 tabular-nums text-term-fg">
            {p.targetPrice === null ? "—" : fmt(p.targetPrice, 0)} <span className="text-term-faint">/</span> {p.stopPrice === null ? "—" : fmt(p.stopPrice, 0)}
          </p>
        </div>
        <div>
          <p className="text-12 text-term-faint">Risk : Reward</p>
          <p className={cn("font-mono text-13 font-semibold tabular-nums", rr == null ? "text-term-subtle" : rr >= 1.5 ? "text-emerald-700 dark:text-emerald-300" : rr >= 1 ? "text-amber-700 dark:text-amber-300" : "text-rose-700 dark:text-rose-300")}>
            {rr == null ? "—" : `1 : ${fmt(rr, 2)}`}
          </p>
        </div>
      </div>
      {p.rationale.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-term-border/60 pt-2">
          {p.rationale.map((r, i) => (
            <li key={i} className="flex gap-2 text-12 leading-relaxed text-term-muted">
              <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-amber-600/60 dark:bg-amber-500/60" aria-hidden />
              {r}
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        Swing levels are model outputs from the band widths — levels to monitor, not orders to place.
      </p>
    </div>
  );
}

export function AmountInput({
  label,
  value,
  onChange,
  chips,
  suffix,
  min = 100,
}: {
  label: string;
  value: number;
  onChange: (n: number) => void;
  chips: number[];
  suffix?: string;
  min?: number;
}) {
  const [text, setText] = React.useState(String(value));
  const [focused, setFocused] = React.useState(false);

  React.useEffect(() => {
    if (!focused) setText(value.toLocaleString("en-IN"));
  }, [value, focused]);
  const commit = (raw: string) => {
    const n = Number(raw.replace(/[^0-9.]/g, ""));
    if (Number.isFinite(n) && n >= min) onChange(Math.round(n));
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="text-12 font-semibold text-term-subtle" htmlFor={undefined}>
        {label}
      </label>
      <span className="inline-flex items-center rounded-md border border-input bg-term-surface transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
        <span className="pl-2 pr-1 font-mono text-12 text-term-faint" aria-hidden>₹</span>
        <input
          type="text"
          inputMode="decimal"
          value={text}
          aria-label={label}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setText(e.target.value);
            commit(e.target.value);
          }}
          onBlur={() => {
            setFocused(false);
            setText(value.toLocaleString("en-IN"));
          }}
          className="h-8 w-32 bg-transparent px-1 font-mono text-12 font-semibold tabular-nums text-term-fg focus-visible:outline-none"
        />
        {suffix && <span className="pr-2 font-mono text-12 text-term-faint">{suffix}</span>}
      </span>
      <div className="flex items-center gap-1" role="group" aria-label={`${label} quick picks`}>
        {chips.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onChange(c)}
            className={cn(
              "rounded-md border px-2 py-1 font-mono text-12 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              value === c
                ? "border-amber-500/40 bg-amber-500/20 text-amber-700 dark:text-amber-300"
                : "border-term-border bg-term-surface text-term-faint hover:text-term-subtle hover:border-term-border-strong",
            )}
          >
            {c >= 1e5 ? `₹${(c / 1e5).toFixed(0)}L` : c >= 1e3 ? `₹${(c / 1e3).toFixed(0)}k` : `₹${c}`}
          </button>
        ))}
      </div>
    </div>
  );
}

export function WhatYouGetCard({ p, price }: { p: ForwardPrediction; price: number | null }) {
  const [amount, setAmount] = React.useState(100000);
  if (!p.usable) return null;
  const m12 = p.months[11];
  if (!m12) return null;
  const shares = price !== null && price > 0 ? amount / price : null;
  const val = (pct: number) => Math.round(amount * (1 + pct / 100));
  return (
    <div className="rounded-md border border-teal-500/30 bg-teal-500/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Coins className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">What will I get? — invest a lumpsum today</span>
      </div>
      <AmountInput label="You invest" value={amount} onChange={setAmount} chips={[25000, 50000, 100000, 500000, 1000000]} />
      <div className="mt-3 grid grid-cols-3 gap-3 font-mono text-12 tabular-nums">
        <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-2">
          <p className="text-12 text-term-faint">Bear in 12m</p>
          <p className="font-semibold text-rose-700 dark:text-rose-300">{fmtInr(val(m12.bearPct))}</p>
          <p className={cn("text-12", toneOf(m12.bearPct))}>{fmtSigned(m12.bearPct)} · {fmtInr(val(m12.bearPct) - amount)}</p>
        </div>
        <div className="rounded-md border border-teal-500/40 bg-teal-500/10 p-2">
          <p className="text-12 text-term-faint">Base in 12m</p>
          <p className="font-semibold text-teal-700 dark:text-teal-300">{fmtInr(val(m12.basePct))}</p>
          <p className={cn("text-12", toneOf(m12.basePct))}>{fmtSigned(m12.basePct)} · {fmtInr(val(m12.basePct) - amount)}</p>
        </div>
        <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 p-2">
          <p className="text-12 text-term-faint">Bull in 12m</p>
          <p className="font-semibold text-emerald-700 dark:text-emerald-300">{fmtInr(val(m12.bullPct))}</p>
          <p className={cn("text-12", toneOf(m12.bullPct))}>{fmtSigned(m12.bullPct)} · {fmtInr(val(m12.bullPct) - amount)}</p>
        </div>
      </div>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        {shares !== null
          ? `At the current price ₹${fmt(price, 2)} this buys ≈ ${shares.toFixed(1)} shares; values apply the model's 12-month band to your amount. Second figure = gain/loss vs what you put in.`
          : "Current price unavailable — the % band still applies to your amount; share count is not shown."}{" "}
        Bear/bull are the model's honest uncertainty band, not floors/ceilings.
      </p>
    </div>
  );
}

export function HowItWorksCard({ factors }: { factors: FactorContribution[] }) {
  if (factors.length === 0) return null;
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40">
      <div className="flex items-center gap-2 border-b border-term-border/60 px-3 py-2">
        <CalendarClock className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">How this prediction works — every factor and its exact weight</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-12">
          <caption className="sr-only">Prediction factors, their data source, measured values and exact contribution to the yearly drift</caption>
          <thead>
            <tr className="border-b border-term-border/60 text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
              <th scope="col" className="px-2 py-1 font-semibold">Factor</th>
              <th scope="col" className="px-2 py-1 text-right font-semibold">Weight</th>
              <th scope="col" className="px-2 py-1 font-semibold">Measured</th>
            </tr>
          </thead>
          <tbody>
            {factors.map((f) => (
              <tr key={f.factor} className="border-b border-term-border/40 last:border-0 align-top">
                <td className="px-2 py-3">
                  <p className="font-medium text-term-fg">{f.factor}</p>
                  <p className="text-12 leading-snug text-term-faint">{f.source}</p>
                </td>
                <td className={cn("px-2 py-3 text-right font-mono tabular-nums font-semibold", f.contributionPct === null ? "text-term-faint" : toneOf(f.contributionPct))}>
                  {f.contributionPct === null ? "not scored" : `${f.contributionPct >= 0 ? "+" : ""}${f.contributionPct.toFixed(1)}%/yr`}
                </td>
                <td className="px-2 py-3 leading-snug text-term-muted">{f.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="border-t border-term-border/60 px-3 py-2 text-12 leading-relaxed text-term-faint">
        The model's yearly drift is the SUM of the Weight column (plus the fundamentals growth rate). Factors with missing data honestly say "not scored" — they never count as zero and never get guessed.
      </p>
    </div>
  );
}

export function TripwiresCard({ report }: { report: ThesisBreakerReport | null | undefined }) {
  if (!report || report.breakers.length === 0) return null;
  const anyTriggered = report.breakers.some((b) => b.status === "TRIGGERED");
  return (
    <div className={cn("rounded-md border p-3", anyTriggered ? "border-rose-500/30 bg-rose-500/5" : "border-term-border bg-term-faint/40")}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <AlertTriangle className={cn("h-4 w-4", anyTriggered ? "text-rose-600 dark:text-rose-400" : "text-amber-600 dark:text-amber-400")} aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Tripwires — this prediction is dead if:</span>
        <span className="font-mono text-12 text-term-faint">
          {report.triggered} triggered · {report.watch} watch
        </span>
      </div>
      {anyTriggered && (
        <p className="mb-2 rounded-md border border-rose-600/50 bg-rose-500/10 px-3 py-2 text-xs font-semibold leading-relaxed text-rose-700 dark:text-rose-300" role="alert">
          A tripwire has already fired — treat the prediction above as dead until the breaker clears.
        </p>
      )}
      <div className="max-h-72 overflow-y-auto scrollbar rounded-md border border-term-border/60">
        <table className="w-full text-12">
          <caption className="sr-only">The ten thesis-breaker tripwires: threshold, current reading and status</caption>
          <thead className="sticky top-0">
            <tr className="bg-term-inset/50 text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
              <th scope="col" className="px-2 py-3 font-semibold">Breaker</th>
              <th scope="col" className="px-2 py-3 font-semibold">Threshold</th>
              <th scope="col" className="px-2 py-3 font-semibold">Current</th>
              <th scope="col" className="px-2 py-3 text-right font-semibold">Status</th>
            </tr>
          </thead>
          <tbody>
            {report.breakers.map((b) => (
              <tr key={b.ruleId} className="border-t border-term-border/40 align-top">
                <td className="px-2 py-3">
                  <p className="font-medium text-term-fg">
                    <span className="mr-1 font-mono text-12 text-term-faint">{b.ruleId}</span>
                    {b.name}
                  </p>
                  <p className="text-12 leading-snug text-term-faint" title={b.why}>{b.why}</p>
                </td>
                <td className="px-2 py-3 font-mono text-12 leading-snug text-term-muted">{b.threshold}</td>
                <td className="px-2 py-3 font-mono text-12 leading-snug text-term-fg">{b.current}</td>
                <td className="px-2 py-3 text-right">
                  <span className={cn("inline-block rounded-md border px-2 py-1 text-12 font-semibold", BREAKER_TONE[b.status] ?? BREAKER_TONE["DATA UNAVAILABLE"])}>{b.status}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">{report.summary}</p>
    </div>
  );
}

export function TripwireLockBanner({ lock }: { lock: NonNullable<ForwardPrediction["tripwireLock"]> }) {
  if (!lock.locked) return null;
  return (
    <div
      className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-3"
      role="alert"
    >
      <div className="flex flex-wrap items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden />
        <span className="text-13 font-semibold text-rose-700 dark:text-rose-300">
          TRIPWIRE LOCK — the engine capped this prediction&apos;s upside at 0%
        </span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-rose-700 dark:text-rose-300">{lock.reason}</p>
      <p className="mt-1 text-xs leading-relaxed text-term-muted">
        The thesis, as written, no longer holds — treat this as capital-protection mode, not a return
        forecast. Check the tripwire table below for which breakers fired and re-underwrite (or exit
        the reasoning) before adding any money here.
      </p>
    </div>
  );
}

export function BandCompositionNote({ comp }: { comp: NonNullable<ForwardPrediction["bandComposition"]> }) {
  const multList = comp.multipliers.map((m) => `${m.reason} ×${m.factor.toFixed(2)}`).join(" · ");
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-12 leading-relaxed">
        <Scale className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="font-semibold text-term-subtle">Band width composition:</span>
        <span className="font-mono text-term-muted">
          base ±{fmt(comp.baseHalfWidthPct)}%/yr ({comp.effectiveConfidence} tier)
          {multList ? ` · ${multList}` : " · no widening multipliers"} →{" "}
          <span className="font-semibold text-term-fg">±{fmt(comp.finalHalfWidthPct)}%/yr</span>
        </span>
      </div>
      <p className="mt-1 text-12 leading-relaxed text-term-faint">
        Every widening above is a measured uncertainty (data quality, disagreement, earnings
        dispersion, market regime, liquidity, an upcoming results print) — the range around the path
        is honest about all of them.
      </p>
    </div>
  );
}

export function ExpectationsGapStrip({ gap }: { gap: NonNullable<ForwardPrediction["expectationsGap"]> }) {
  const headwind = gap.tiltPct < 0;
  const tailwind = gap.tiltPct > 0;
  return (
    <div
      className={cn(
        "rounded-md border px-3 py-2",
        headwind
          ? "border-rose-500/30 bg-rose-500/5"
          : tailwind
            ? "border-teal-500/30 bg-teal-500/5"
            : "border-term-border bg-term-faint/40",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Scale
          className={cn(
            "h-4 w-4 shrink-0",
            headwind ? "text-rose-600 dark:text-rose-400" : tailwind ? "text-teal-600 dark:text-teal-400" : "text-term-faint",
          )}
          aria-hidden
        />
        <span className="text-12 font-semibold text-term-subtle">Expectations gap:</span>
        <span
          className={cn(
            "font-mono text-12 font-semibold",
            headwind ? "text-rose-700 dark:text-rose-300" : tailwind ? "text-teal-700 dark:text-teal-300" : "text-term-muted",
          )}
        >
          {gap.label}
        </span>
        <span className="font-mono text-12 text-term-muted">
          gap {fmtSigned(gap.gapPct)}pp · drift {fmtSigned(gap.tiltPct)}%/yr
        </span>
      </div>
      <p className="mt-1 text-12 leading-relaxed text-term-muted">
        {headwind
          ? "Today's price already assumes MORE growth than the analyst consensus supports — if the analysts are right, the excess has to come out of the price (a capped headwind on this prediction, never the whole story)."
          : tailwind
            ? "Today's price assumes LESS growth than the analyst consensus — if the analysts are right, the stock re-rates toward its own expectations (a capped tailwind on this prediction)."
            : "The price's built-in growth and the analyst consensus broadly agree — expectations are not the main risk here; execution is."}
      </p>
    </div>
  );
}

export function PeadEventNote({ effect }: { effect: NonNullable<ForwardPrediction["peadEffect"]> }) {
  return (
    <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <CalendarClock className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Post-earnings window:</span>
        {effect.notes.map((n, i) => (
          <span key={i} className="font-mono text-12 text-term-muted">
            {n}
          </span>
        ))}
      </div>
      <p className="mt-1 text-12 leading-relaxed text-term-faint">
        The results print is a step-change, not a smooth drift — the honest band around this path is wider until
        it is out, and prices under-react to earnings surprises: the last one drifts in its own direction for
        weeks after.
      </p>
    </div>
  );
}

export function EventEvidenceChips({ rows }: { rows: NonNullable<ForwardPrediction["eventTiltCalibration"]> }) {
  const anyThin = rows.some((r) => r.n < 40);
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <Activity className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">
          Event evidence — tilts calibrated by this company&apos;s own measured history
        </span>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {rows.map((r) => (
          <span
            key={r.kind}
            className="inline-flex items-center rounded-md border border-term-border-strong bg-term-surface px-2 py-1 font-mono text-12 text-term-muted"
            title={r.note}
          >
            {r.note}
          </span>
        ))}
      </div>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        {anyThin
          ? "Small samples never rewrite the rule — below 40 measured events the history can only shrink a constant toward zero, never flip its direction; the constants move as this company's event history accumulates."
          : "Every calibrated constant above carries 40+ measured events — the terminal's own record, not a hand-set guess."}
      </p>
    </div>
  );
}

export function NetOfCostCard({ n, db }: { n: NonNullable<ForwardPrediction["netOfCost"]>; db: NonNullable<ForwardPrediction["dividendBasis"]> }) {
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <ReceiptText className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">The cost line — what the call clears after trading it</span>
        <span className="font-mono text-12 text-term-faint">round trip ≈ {n.roundTripCostPct.toFixed(3)}%</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {n.net12mBasePct !== null && (
          <div className="flex items-baseline justify-between gap-2 rounded-md border border-term-border/60 bg-term-surface/60 px-2 py-2">
            <span className="text-12 text-term-muted">12-month base, net of one round trip</span>
            <span className={cn("font-mono text-12 font-semibold", toneOf(n.net12mBasePct))}>{fmtSigned(n.net12mBasePct)}%</span>
          </div>
        )}
        {n.netSwingMovePct !== null && (
          <div className={cn("flex items-baseline justify-between gap-2 rounded-md border px-2 py-2", n.swingEdgeBelowCost ? "border-amber-500/40 bg-amber-500/10" : "border-term-border/60 bg-term-surface/60")}>
            <span className="text-12 text-term-muted">Swing edge, net of one round trip{n.netSwingRiskReward !== null ? ` · net R/R ${n.netSwingRiskReward.toFixed(2)}` : ""}</span>
            <span className={cn("font-mono text-12 font-semibold", toneOf(n.netSwingMovePct))}>{fmtSigned(n.netSwingMovePct)}%</span>
          </div>
        )}
        {db.expectedTotalReturn12mBasePct !== null && (
          <div className="flex items-baseline justify-between gap-2 rounded-md border border-term-border/60 bg-term-surface/60 px-2 py-2" title={db.note}>
            <span className="text-12 text-term-muted">Total-return counterpart (price + {(db.dividendYieldPct ?? 0).toFixed(2)}% dividends)</span>
            <span className={cn("font-mono text-12 font-semibold", toneOf(db.expectedTotalReturn12mBasePct))}>{fmtSigned(db.expectedTotalReturn12mBasePct)}%</span>
          </div>
        )}
        <div className="flex items-baseline justify-between gap-2 rounded-md border border-term-border/60 bg-term-surface/60 px-2 py-2 sm:col-span-2" title="The ONE D14 cost model: brokerage, STT, stamp, exchange, SEBI, GST, 0.10% slippage a side — the same model every backtest and suggestion quotes">
          <span className="text-11 leading-snug text-term-faint">{n.note}</span>
        </div>
      </div>
      {n.swingEdgeBelowCost && (
        <p className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-12 font-semibold leading-relaxed text-amber-700 dark:text-amber-300">
          The swing&apos;s gross edge is SMALLER THAN THE ROUND TRIP ITSELF — after costs this swing does not clear its own price tag. Read it as a hold, not a trade.
        </p>
      )}
      {db.expectedTotalReturn12mBasePct === null && (
        <p className="mt-2 rounded-md border border-term-border/60 bg-term-surface/60 px-2 py-1 text-11 leading-snug text-term-faint">{db.note}</p>
      )}
    </div>
  );
}

export function WhatDrivesThisCallCard({ d }: { d: NonNullable<ForwardPrediction["decomposition"]> }) {
  const legs = [
    { key: "earnings", label: "Earnings growth", value: d.earningsPct, tone: "bg-teal-500/70 dark:bg-teal-400/70" },
    { key: "multiple", label: "Multiple change", value: d.multiplePct, tone: "bg-sky-500/70 dark:bg-sky-400/70" },
    { key: "dividend", label: "Dividend yield", value: d.dividendPct, tone: "bg-violet-500/70 dark:bg-violet-400/70" },
  ];
  const maxAbs = Math.max(1, ...legs.map((l) => Math.abs(l.value)), Math.abs(d.interactionPct));
  const widthPct = (v: number): number => Math.max(0.75, (Math.abs(v) / maxAbs) * 50);

  const ranked = [...legs].sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
  const top = ranked[0];
  const meaning =
    Math.abs(top.value) < 0.05
      ? "No single leg dominates — this call rests on the other drift terms (see the factor table below)."
      : top.key === "earnings"
        ? "This call is carried by EARNINGS, not re-rating — if the business compounds as expected, the stock follows; the multiple can do what it likes."
        : top.key === "multiple"
          ? "This call is carried by RE-RATING (multiple change), not the business's own compounding — it needs the market to pay more for the same earnings; that is the riskier leg to lean on."
          : "This call is carried by the DIVIDEND, not growth — a yield play; the business's own compounding is not the story here.";
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <PieChart className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">What drives this call — the three-leg split</span>
        <span className="font-mono text-12 text-term-faint">over the {d.horizonMonths}-month horizon</span>
      </div>
      <div className="space-y-2">
        {legs.map((l) => (
          <div key={l.key} className="flex items-center gap-2">
            <span className="w-32 shrink-0 text-12 text-term-muted">{l.label}</span>
            <div className="relative h-3 flex-1 rounded-md bg-term-inset/60" aria-hidden>
              <div className="absolute inset-y-0 left-1/2 w-px bg-term-border-strong" />
              <div
                className={cn("absolute inset-y-0.5 rounded-md", l.tone)}
                style={l.value >= 0
                  ? { left: "50%", width: `${widthPct(l.value)}%` }
                  : { right: "50%", width: `${widthPct(l.value)}%` }}
              />
            </div>
            <span className={cn("w-16 shrink-0 text-right font-mono text-12 font-semibold", toneOf(l.value))}>
              {fmtSigned(l.value)}
            </span>
          </div>
        ))}
        <div className="flex items-center gap-2 border-t border-term-border/40 pt-2">
          <span className="w-32 shrink-0 text-12 text-term-faint">Other terms</span>
          <span className="flex-1 text-12 leading-snug text-term-faint">
            {d.interactionPct >= 0 ? "+" : ""}{fmt(d.interactionPct)}% — the remainder vs the engine&apos;s total: the other
            drift terms (quality, orders, momentum, insider, expectations gap, PEAD, the learned bias, the tripwire cap)
            plus the compounding cross-terms.
          </span>
        </div>
      </div>
      <p className="mt-2 rounded-md border border-term-border/60 bg-term-surface/60 px-2 py-1 text-12 font-semibold leading-relaxed text-term-fg">
        {meaning}
      </p>
    </div>
  );
}

export function ConditionalScenariosCard({ cs }: { cs: NonNullable<ForwardPrediction["conditionalScenarios"]> }) {
  const story = (edge: "bear" | "bull"): string => {
    const s = edge === "bear" ? cs.bear : cs.bull;
    if (!s) return "—";
    const growth =
      s.earningsDrivenGrowthPct === null
        ? "no earnings view stored — the earnings story is absent (never guessed)"
        : `the growth base would have to run at ${fmtSigned(s.earningsDrivenGrowthPct)}%/yr CAGR with the SAME multiple`;
    const multiple =
      s.multipleDrivenExitPe === null
        ? "no current P/E stored — the multiple story is absent (never guessed)"
        : `the exit P/E would have to ${edge === "bear" ? "compress to" : "re-rate to"} ${fmt(s.multipleDrivenExitPe, 1)}× with the SAME earnings`;
    return `${growth} — OR ${multiple}`;
  };
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Scale className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">The two ways each edge can happen — conditional scenarios</span>
        <span className="font-mono text-12 text-term-faint">exactly solved, never a forecast of either</span>
      </div>
      <div className="space-y-2">
        <p className="text-12 leading-relaxed text-term-muted">
          <span className="font-semibold text-rose-700 dark:text-rose-300">BEAR case</span>{" "}
          (the model's bear edge, {fmtSigned(cs.bear?.edgeTotalPct)}% at month 12): {story("bear")}.
        </p>
        <p className="text-12 leading-relaxed text-term-muted">
          <span className="font-semibold text-emerald-700 dark:text-emerald-300">BULL case</span>{" "}
          (the model's bull edge, {fmtSigned(cs.bull?.edgeTotalPct)}% at month 12): {story("bull")}.
        </p>
      </div>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        Each story holds the other legs at the base call&apos;s own values and solves the one leg exactly —
        two independent routes to the same edge, so you can ask WHICH one you actually believe before the
        market answers for you.
      </p>
    </div>
  );
}

export function CrossHorizonWarning({
  cross,
}: {
  cross: {
    disagree: boolean;
    note: string;
    base12mPct: number;
    longHorizonCagrPct: number;
    source: string;
    dateKey: string;
  };
}) {
  if (!cross.disagree) return null;
  return (
    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-3" role="alert">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        <span className="text-13 font-semibold text-amber-700 dark:text-amber-300">
          12-MONTH vs 5-YEAR DISAGREEMENT
        </span>
        <span className="font-mono text-12 text-amber-700/90 dark:text-amber-300/90">
          12m base {fmtSigned(cross.base12mPct)} · 5y view {fmtSigned(cross.longHorizonCagrPct)}/yr
        </span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
        This company&apos;s own two views {cross.note} — the 5-year view is the stored projection of{" "}
        {cross.dateKey} (recomputed every time the 3–20 year tab is opened).
      </p>
      <p className="mt-1 text-xs leading-relaxed text-term-muted">
        One of them is wrong. A stock can be a fine 5-year hold and a poor 12-month bet (or the reverse) —
        but read BOTH before acting on either.
      </p>
    </div>
  );
}

export function SuggestedPositionCard({ band }: { band: SuggestedBand | null }) {
  if (band === null) return null;
  return (
    <div className="rounded-md border border-teal-500/30 bg-teal-500/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Coins className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Suggested position — conviction × uncertainty</span>
        <span className="font-mono text-15 font-semibold text-teal-700 dark:text-teal-300">
          {fmt(band.minPct, 1)}–{fmt(band.maxPct, 1)}%
        </span>
        <span className="text-12 text-term-faint">of the portfolio</span>
      </div>
      <ul className="space-y-1">
        {band.factors.map((f, i) => (
          <li key={i} className="flex gap-2 text-12 leading-relaxed text-term-muted">
            <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-teal-600/60 dark:bg-teal-500/60" aria-hidden />
            {f}
          </li>
        ))}
      </ul>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        The mathematical second opinion beside your conviction — not advice: a wider honest band earns a
        smaller position, a thinner conviction earns a smaller one too, and the final size stays yours.
      </p>
    </div>
  );
}

export function PersistedDistributionCard({ d }: { d: PersistedDistribution | null }) {
  if (d === null) {
    return (
      <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-3">
        <div className="flex items-center gap-2">
          <BarChart3 className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
          <span className="text-12 font-semibold text-term-subtle">Persisted daily distribution</span>
        </div>
        <p className="mt-1 text-12 leading-relaxed text-term-faint">
          Distribution not computed yet — it appears after the daily pass (every evening 21:30 IST) computes
          and stores it for the companies you follow.
        </p>
      </div>
    );
  }
  return (
    <div className="rounded-md border border-teal-500/30 bg-teal-500/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <BarChart3 className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Persisted daily distribution — {d.asOfKey}</span>
        <Badge className="border-term-border/60 bg-term-inset font-mono text-11 text-term-faint" title="The simulation method stored with the row and the number of seeded paths behind every number below">
          {d.method} · {d.paths.toLocaleString("en-IN")} paths
        </Badge>
      </div>
      <div className="grid gap-2 sm:grid-cols-3">
        <Stat label="p10 (annualised)" value={fmtSigned(d.p10AnnualPct)} tone={toneOf(d.p10AnnualPct)} />
        <Stat label="p50 (annualised)" value={fmtSigned(d.p50AnnualPct)} tone={toneOf(d.p50AnnualPct)} />
        <Stat label="p90 (annualised)" value={fmtSigned(d.p90AnnualPct)} tone={toneOf(d.p90AnnualPct)} />
      </div>
      <p className="mt-2 font-mono text-12 tabular-nums leading-relaxed text-term-muted">
        P(loss) {fmt(d.lossProbPct, 1)}% · P(≥15%/yr) {fmt(d.prob15Pct, 1)}% · P(≥25%/yr) {fmt(d.prob25Pct, 1)}% ·
        P(≥ required pace) {fmt(d.prob43Pct, 1)}%
      </p>
      <p className="mt-1 text-12 leading-relaxed text-term-faint">
        P(≥ required pace) is the probability of compounding at or above the Sankalp goal's own required
        pace (derived from the goal profile — the column keeps its historical prob43Pct name). Deterministic
        drift base {fmtSigned(d.baseAnnualPct)}/yr over the {d.horizonMonths}-month horizon.
      </p>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        Stored once per day by the terminal's own local pass ({d.method} simulation — the live assumption
        lines above add the input-uncertainty layer on top, a wider honest range); a model estimate, not
        a promise.
      </p>
    </div>
  );
}

export function PeakMarginsWarning({ cycle }: { cycle: NonNullable<ForwardPrediction["cycleWarning"]> }) {
  if (!cycle.peakAssumption) return null;
  return (
    <div className="rounded-md border border-amber-600/50 bg-amber-500/10 px-3 py-3" role="alert">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        <span className="text-13 font-semibold text-amber-700 dark:text-amber-300">
          PEAK-MARGINS WARNING — growth base pulled toward through-cycle
        </span>
        <span className="font-mono text-12 text-amber-700/90 dark:text-amber-300/90">
          margins at the {fmt(cycle.marginPercentile)}th percentile of their own history → growth base {fmt(cycle.adjustedGrowthBasePct)}%/yr
        </span>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
        {cycle.warning} — the recent earnings behind the growth base may be peak-cycle earnings; the engine no longer
        compounds them as if they were the new normal. Treat above-through-cycle growth with suspicion until margins
        prove the cycle is structural.
      </p>
    </div>
  );
}

export function BiasNoteLine({ bias }: { bias: number }) {
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Scale className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Learned bias correction</span>
        <span className={cn("font-mono text-12 font-semibold", toneOf(bias))}>{fmtSigned(bias)}/yr</span>
        <span className="text-12 leading-relaxed text-term-faint">
          (sector/size ledger — the terminal&apos;s own measured error for calls like this one, clamped ±5%/yr; a labelled
          adjustment, never a hidden row)
        </span>
      </div>
    </div>
  );
}

export function IsotonicRecalibrationNote({ echo }: { echo: NonNullable<ForwardPrediction["isotonicRecalibration"]> }) {
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Scale className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Isotonic recalibration applied</span>
        <span className={cn("font-mono text-12 font-semibold", toneOf(echo.adjustmentPct))}>
          {fmtSigned(echo.adjustmentPct)}pp
        </span>
        <span className="font-mono text-12 text-term-faint">
          base {fmtSigned(echo.rawPct)}% → {fmtSigned(echo.calibratedPct)}%/yr
        </span>
        <span className="text-12 leading-relaxed text-term-faint">
          — base corrected by the matured ledger ({echo.n} rows: the terminal&apos;s own monotone forecast→realized
          map, PAVA-fitted and shrunk toward unbiased; a LEVEL correction, the call&apos;s direction is untouched)
        </span>
      </div>
    </div>
  );
}

export function SensitivityTornadoCard({ t }: { t: TornadoResult }) {
  const widthPct = (share: number): number => Math.max(0.75, Math.min(100, share));
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Tornado className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Sensitivity — what carries this call</span>
        <span className="font-mono text-12 text-term-faint" title="The engine's own 12-month base case the bars below move away from">
          12m base {fmtSigned(t.baseResult)}% · Σ|Δ| {fmt(t.totalAbsDelta)}pp
        </span>
      </div>
      <div className="space-y-2">
        {t.rows.map((r) => (
          <div key={r.label} className="flex items-center gap-2">
            <span className="w-40 shrink-0 truncate text-12 text-term-muted" title={r.label}>
              {r.label}
            </span>
            <div className="relative h-3 flex-1 rounded-md bg-term-inset/60" aria-hidden>
              <div
                className="absolute inset-y-0.5 left-0 rounded-md bg-teal-500/60 dark:bg-teal-400/60"
                style={{ width: `${widthPct(r.shareOfTotalPct)}%` }}
              />
            </div>
            <span
              className="w-24 shrink-0 text-right font-mono text-12 text-term-subtle"
              title="the 12-month base % at the low / high perturbation vs the engine's own call (Δ)"
            >
              {fmtSigned(r.deltaLow)} / {fmtSigned(r.deltaHigh)}
            </span>
            <span
              className="w-28 shrink-0 text-right font-mono text-12 text-term-faint"
              title="share of the total tested movement · cumulative share in ranked order"
            >
              {fmt(r.shareOfTotalPct)}% · {fmt(r.cumulativeSharePct)}%
            </span>
          </div>
        ))}
      </div>
      <p className="mt-2 rounded-md border border-term-border/60 bg-term-surface/60 px-2 py-1 text-12 font-semibold leading-relaxed text-term-fg">
        {t.drivers80Pct.length > 0
          ? `The few assumptions that carry the call: ${t.drivers80Pct.join(" · ")} — together they explain ≥ 80% of the movement the tested drivers can move.`
          : "No tested driver moved this call — it is insensitive to the assumptions the route perturbed (a zero bar everywhere, honestly)."}
      </p>
      {t.elasticityNotes.length > 0 && (
        <ul className="mt-2 space-y-1 border-t border-term-border/40 pt-2">
          {t.elasticityNotes.map((n, i) => (
            <li key={i} className="flex gap-2 text-12 leading-relaxed text-term-muted">
              <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-teal-600/60 dark:bg-teal-500/60" aria-hidden />
              {n}
            </li>
          ))}
        </ul>
      )}
      {t.droppedRows.length > 0 && (
        <p className="mt-2 text-12 leading-relaxed text-term-faint" title="rankTornado's never-silent ledger — dropped rows, one-sided legs and every elasticity it could not compute">
          Ledger: {t.droppedRows.join(" · ")}
        </p>
      )}
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        One driver perturbed per re-run, everything else held at the engine&apos;s own measurement — the bar length is
        that assumption&apos;s share of the total movement, not its truth. Check the few that carry the call before
        trusting the rest.
      </p>
    </div>
  );
}

export function PrimaryBandCard({ b }: { b: NonNullable<PredictionResponse["primaryBand"]> }) {
  if (b.basis === "conformal" && b.lower != null && b.upper != null && b.halfWidth != null) {
    return (
      <div className="rounded-md border border-emerald-500/30 bg-emerald-500/5 px-3 py-3">
        <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
          <span className="text-12 font-semibold text-term-subtle">PRIMARY expected range — calibrated (conformal)</span>
          <span className="rounded-md border border-emerald-600/50 bg-emerald-500/10 px-2 py-1 font-mono text-11 font-semibold text-emerald-700 dark:text-emerald-300">
            PRIMARY
          </span>
          <span className="font-mono text-12 font-semibold text-term-fg">
            {fmtSigned(b.lower)}% … {fmtSigned(b.upper)}%
          </span>
          <span className="font-mono text-12 text-term-faint">
            ±{fmt(b.halfWidth, 1)}pp · {b.coverageTargetPct != null ? `${b.coverageTargetPct.toFixed(0)}% coverage` : "80% coverage"} · n={b.nCalibration}
          </span>
        </div>
        <p className="text-12 leading-relaxed text-term-muted">
          This is the band to hold the terminal to: around the 12-month base, the engine&apos;s own matured track record says the honest error is typically within ±{fmt(b.halfWidth, 1)}pp — a distribution-free, finite-sample guarantee
          {b.nCalibration != null ? ` from ${b.nCalibration} matured calls` : ""}. The bear/bull chart beside it is the model&apos;s scenario decomposition (diagnostic); this band carries the coverage guarantee.
        </p>
        {b.calibrationNote && (
          <p className="mt-2 text-12 leading-relaxed text-term-faint">{b.calibrationNote}</p>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-3">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">PRIMARY expected range — model scenario (not yet calibrated)</span>
        {b.lower != null && b.upper != null && (
          <span className="font-mono text-12 font-semibold text-term-fg">
            {fmtSigned(b.lower)}% … {fmtSigned(b.upper)}%
          </span>
        )}
      </div>
      <p className="text-12 leading-relaxed text-term-muted">
        {b.reason ??
          "No calibrated band stands on this name's track record yet — the range above is the model's own scenario band (bear/bull decomposition), which carries NO coverage guarantee."}
      </p>
    </div>
  );
}

export function ConformalBandCard({ b }: { b: NonNullable<PredictionResponse["conformalBand"]> }) {
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-3">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <History className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Conformal band — the ledger&apos;s own error record</span>
        <span className="font-mono text-12 font-semibold text-term-fg">
          {fmtSigned(b.lower)}% … {fmtSigned(b.upper)}%
        </span>
        <span className="font-mono text-12 text-term-faint">
          ±{fmt(b.halfWidth, 1)}pp · {(100 * (1 - b.epsilon)).toFixed(0)}% coverage
        </span>
      </div>
      <p className="text-12 leading-relaxed text-term-muted">
        Around this call&apos;s 12-month base, the terminal&apos;s own matured predictions say the honest error is
        typically within ±{fmt(b.halfWidth, 1)}pp — a distribution-free, finite-sample guarantee from {b.nCalibration} of
        this stock&apos;s own matured calls (the rank-{b.quantileRank} absolute error of the sorted track record, never
        interpolated). The Monte Carlo band above assumes its model; this band assumes only that the next error
        exchanges with the past ones — the guarantee expires if the regime shifts.
      </p>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        Two independent band families, one stated coverage — where they disagree, the wider story is the honest one.
      </p>
    </div>
  );
}

export function DisagreementCard({ d }: { d: NonNullable<PredictionResponse["disagreement"]> }) {
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-3">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Users className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Method disagreement — {d.methodCount} opinions on this name</span>
        <span className="font-mono text-12 text-term-faint">
          spread {fmt(d.spread, 1)}pp · cross-σ {fmt(d.crossSigma, 1)}pp · mean {fmtSigned(d.meanPoint)}%
        </span>
        {d.uncertaintyMultiplier !== null && (
          <span className="rounded-md border border-amber-600/50 bg-amber-500/10 px-2 py-1 font-mono text-11 font-semibold text-amber-700 dark:text-amber-300">
            band ×{fmt(d.uncertaintyMultiplier, 2)}
          </span>
        )}
      </div>
      <p className="text-12 leading-relaxed text-term-muted">
        {d.disagreementIndex !== null
          ? `The methods this call rests on disagree by ${fmt(d.disagreementIndex, 2)}× their own typical error — dispersion of opinion is a documented predictor of lower forecast accuracy (Diether, Malloy & Scherbina 2002), so this call's band was widened by the multiplier above.`
          : `No method has a long-enough matured error history to scale the spread by (the index stays honestly unscaled) — the spread above is still the truth of how far the opinions sit apart.`}
      </p>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        The drift itself is NOT moved — uncertainty was widened, the call was not re-made. Save scenarios and the
        engine&apos;s own call each stay their own opinion.
      </p>
    </div>
  );
}

export function StackedEnsembleCard({ s }: { s: NonNullable<PredictionResponse["stackedEnsemble"]> }) {
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Layers className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Stacked ensemble — the crowd&apos;s learned blend</span>
        <span className="font-mono text-12 font-semibold text-term-fg">{fmtSigned(s.blendedPct)}%</span>
        <span className="font-mono text-12 text-term-faint">
          vs own {fmtSigned(s.ownCallPct)}% · gap {fmtSigned(s.gapPct)}pp · {s.nObservations} aligned rows
        </span>
        {Math.abs(s.correctionAppliedPct) > 0 && (
          <span className="rounded-md border border-teal-600/50 bg-teal-500/10 px-2 py-1 font-mono text-11 font-semibold text-teal-700 dark:text-teal-300">
            applied {fmtSigned(s.correctionAppliedPct)}pp
          </span>
        )}
      </div>
      <div className="mb-2 flex flex-wrap gap-2">
        {s.weights.map((w) => (
          <span
            key={w.method}
            className={cn(
              "rounded-md border px-2 py-1 font-mono text-11",
              w.weight > 0
                ? "border-term-border bg-term-faint text-term-fg"
                : "border-term-border/50 bg-transparent text-term-faint line-through",
            )}
            title={w.weight > 0 ? `${w.method}: the stack allocated ${(w.weight * 100).toFixed(1)}%` : `${w.method}: the stack allocated NOTHING (weight 0) — its forecasts never reduced squared error`}
          >
            {w.method} {(w.weight * 100).toFixed(0)}%
          </span>
        ))}
      </div>
      <p className="text-12 leading-relaxed text-term-muted">
        The proportions above are not opinions — they are what minimized this terminal&apos;s own squared error on its
        matured method record (non-negative least squares: a method can only contribute or abstain, never cancel). When
        the crowd&apos;s blended call differs from the engine&apos;s own, a quarter-weighted, ±5pp-capped correction was
        {Math.abs(s.correctionAppliedPct) > 0 ? " applied to the drift above as a labelled adjustment line" : " considered and skipped (below the 0.05pp action floor)"}.
      </p>
      {s.notes.length > 0 && (
        <p className="mt-2 text-11 leading-relaxed text-term-faint">{s.notes.join(" · ")}</p>
      )}
    </div>
  );
}

export function RecencyEnsembleCard({ r }: { r: NonNullable<PredictionResponse["recencyEnsemble"]> }) {
  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-3">
      <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <Clock className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Recency ensemble — who has been right lately</span>
        {r.weightedErrorPp != null && (
          <span className="font-mono text-12 font-semibold text-term-fg">expected miss ±{fmt(r.weightedErrorPp, 1)}pp</span>
        )}
      </div>
      {r.weights != null ? (
        <div className="mb-2 flex flex-wrap gap-2">
          {r.weights.map((w) => (
            <span
              key={w.method}
              className="rounded-md border border-term-border bg-term-faint px-2 py-1 font-mono text-11 text-term-fg"
              title={`${w.method}: ${(w.weight * 100).toFixed(1)}% of the recency-weighted trust (recent accuracy outweighs stale error)`}
            >
              {w.method} {(w.weight * 100).toFixed(0)}%
            </span>
          ))}
        </div>
      ) : null}
      <p className="text-12 leading-relaxed text-term-muted">{r.note}</p>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        A reading, never an input — the stacked ensemble above is the mechanism that moves the call; this panel
        explains how much to trust each method&apos;s recent record.
      </p>
    </div>
  );
}

export function RegimeShrinkNoteLine({ shrinkPct }: { shrinkPct: number }) {
  return (
    <div className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Regime-conditional shrink</span>
        <span className="font-mono text-12 font-semibold text-amber-700 dark:text-amber-300">
          −{(shrinkPct * 100).toFixed(1)}% conviction
        </span>
        <span className="text-12 leading-relaxed text-term-faint">
          (the ledger&apos;s measured hit-rate for predictions made in the CURRENT regime ran below coin-flip at the
          sample floor — the drift is haircut toward zero, penalty-only, capped ≤ 25%, the direction untouched)
        </span>
      </div>
    </div>
  );
}

export function TooLateStrip({
  tooLate,
  gap,
  cycle,
}: {
  tooLate: { mosPct: number | null; week52PositionPct: number | null; frothLabel: string | null } | null | undefined;
  gap: NonNullable<ForwardPrediction["expectationsGap"]> | null | undefined;
  cycle: NonNullable<ForwardPrediction["cycleWarning"]> | null | undefined;
}) {
  const mos = tooLate?.mosPct ?? null;
  const w52 = tooLate?.week52PositionPct ?? null;
  const froth = tooLate?.frothLabel ?? null;
  const expectationsHeadwind = gap != null && gap.tiltPct < 0;
  const expectationsTailwind = gap != null && gap.tiltPct > 0;

  const chips: Array<{ key: string; label: string; value: string; tone: string; hasData: boolean; title: string }> = [
    {
      key: "mos",
      label: "MoS vs IV",
      value: mos != null ? `${mos >= 0 ? "+" : ""}${fmt(mos, 0)}%` : "—",
      tone: mos == null ? "" : mos >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300",
      hasData: mos != null,
      title: "Margin of safety vs intrinsic value (the dossier's own valuation stack): how much cheaper than the machine's intrinsic-value estimate the price is — negative means paying above it.",
    },
    {
      key: "expectations",
      label: "Expectations",
      value: gap == null ? "—" : expectationsHeadwind ? "Priced for more" : expectationsTailwind ? "Priced for less" : "Balanced",
      tone: gap == null ? "" : expectationsHeadwind ? "text-rose-700 dark:text-rose-300" : expectationsTailwind ? "text-teal-700 dark:text-teal-300" : "",
      hasData: gap != null,
      title: "What today's price already assumes (reverse-DCF) vs what analysts expect — priced for more is a headwind, priced for less a tailwind.",
    },
    {
      key: "cycle",
      label: "Cycle",
      value: cycle?.peakAssumption ? "Top quartile margins" : cycle?.marginPercentile != null ? `${fmt(cycle.marginPercentile, 0)}th pct` : "—",
      tone: cycle?.peakAssumption ? "text-amber-700 dark:text-amber-300" : "",
      hasData: cycle?.peakAssumption === true || cycle?.marginPercentile != null,
      title: "Where the company's own margins sit in their own history (the cycle engine) — top-quartile margins carrying the growth base is the classic late-cycle tell.",
    },
    {
      key: "w52",
      label: "52W position",
      value: w52 != null ? `${fmt(w52, 0)}% of range` : "—",
      tone: w52 != null && w52 >= 90 ? "text-amber-700 dark:text-amber-300" : "",
      hasData: w52 != null,
      title: "Where the price sits in its 52-week range (0 = at the low, 100 = at the high) — near the top is where late-buying hurts most.",
    },
    {
      key: "crowding",
      label: "Crowding",
      value: froth ?? "—",
      tone: froth === "FROTHY" ? "text-rose-700 dark:text-rose-300" : froth === "WARM" ? "text-amber-700 dark:text-amber-300" : "",
      hasData: froth != null,
      title: "The market's froth gauge (52-week breadth + sector concentration + the smallcap−Nifty divergence) — a frothy market cools every prediction's drift.",
    },
  ];
  const withData = chips.filter((c) => c.hasData);
  if (withData.length < 2) return null;

  const flags: string[] = [];
  if (mos != null && mos < 0) flags.push("price above intrinsic value");
  if (expectationsHeadwind) flags.push("the market already priced for more");
  if (cycle?.peakAssumption) flags.push("margins at a cycle peak");
  if (w52 != null && w52 >= 90) flags.push("top 10% of the 52-week range");
  if (froth === "FROTHY") flags.push("a frothy market");

  return (
    <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Clock className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">AM I TOO LATE?</span>
        <span className="text-12 text-term-faint">— the five honest answers, each from this terminal&apos;s own data</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {chips.map((c) => (
          <span
            key={c.key}
            title={c.title}
            className={cn(
              "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-12",
              c.hasData ? "border-term-border-strong bg-term-surface" : "border-term-border bg-term-surface/50 opacity-70",
            )}
          >
            <span className="font-semibold text-term-faint">{c.label}</span>
            <span className={cn("font-mono font-semibold text-term-muted", c.tone)}>{c.value}</span>
          </span>
        ))}
      </div>
      <p className="mt-2 text-12 leading-relaxed text-term-muted">
        {flags.length === 0
          ? "Nothing here screams late — size the position for the band width, not for the fear of missing out."
          : `Late signals: ${flags.join(" · ")} — the honest answer may still be yes, but pay for the risk, not the story.`}
      </p>
    </div>
  );
}

function OverrideInput({
  label,
  value,
  onChange,
  placeholder,
  suffix,
  min,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  suffix: string;
  min?: number;
}) {
  return (
    <label className="block">
      <span className="block text-13 font-medium text-term-faint">{label}</span>
      <div className="mt-1 flex items-center rounded-md border border-input bg-term-bg transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
        <input
          type="text"
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          aria-label={label}
          onChange={(e) => {
            const raw = e.target.value;
            if (raw.trim() === "") {
              onChange("");
              return;
            }
            const n = Number(raw.replace(/[^0-9.+-]/g, ""));
            if (Number.isFinite(n) && (min === undefined || n >= min)) onChange(raw);
          }}
          className="h-9 w-full bg-transparent px-2 font-mono text-13 tabular-nums text-term-fg placeholder:text-term-faint focus-visible:outline-none"
        />
        <span className="pr-2 font-mono text-12 text-term-faint">{suffix}</span>
      </div>
    </label>
  );
}

export function WhatIfCard({
  engineGrowth,
  enginePe,
  engineBasePct,
  growthText,
  exitPeText,
  onGrowth,
  onExitPe,
  onReset,
  overridesActive,
  effective,
  onSave,
  saving,
}: {
  engineGrowth: number | null;
  enginePe: number | null;
  engineBasePct: number | null;
  growthText: string;
  exitPeText: string;
  onGrowth: (v: string) => void;
  onExitPe: (v: string) => void;
  onReset: () => void;
  overridesActive: boolean;
  effective: ForwardPrediction | null;
  onSave: () => void;
  saving: boolean;
}) {
  return (
    <div className={cn("rounded-md border p-3", overridesActive ? "border-amber-600/50 bg-amber-500/10" : "border-amber-500/30 bg-amber-500/5")}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <SlidersHorizontal className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">What-if — set your own assumptions</span>
        {overridesActive && (
          <Badge className="border-amber-500/40 bg-amber-500/20 text-amber-700 dark:text-amber-300">
            WHAT-IF SCENARIO — not the engine&apos;s call, not stored
          </Badge>
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <OverrideInput
          label="Expected growth %/yr"
          value={growthText}
          onChange={onGrowth}
          placeholder={engineGrowth != null ? `engine: ${fmt(engineGrowth, 1)}` : "engine: —"}
          suffix="%/yr"
        />
        <OverrideInput
          label="Exit P/E"
          value={exitPeText}
          onChange={onExitPe}
          placeholder={enginePe != null ? `engine: ${fmt(enginePe, 1)}` : "engine: —"}
          suffix="×"
          min={0.01}
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onReset}
          disabled={!overridesActive}
          className="inline-flex h-8 items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 text-12 font-semibold text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
        >
          <RotateCcw className="h-3 w-3" aria-hidden />
          Reset to engine
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={!overridesActive || saving || !effective?.usable}
          title="Saves this scenario to the prediction ledger under its own label — the accuracy league will judge it"
          className="inline-flex h-8 items-center gap-2 rounded-md border border-amber-600/50 bg-amber-500/10 px-3 text-12 font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-amber-300"
        >
          {saving ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Save className="h-3 w-3" aria-hidden />}
          {saving ? "Saving…" : "Save scenario"}
        </button>
        {overridesActive && effective?.usable && (
          <span className="font-mono text-12 text-term-subtle">
            scenario 12m base {fmtSigned(effective.months[11]?.basePct)} vs engine {fmtSigned(engineBasePct)}
          </span>
        )}
      </div>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        Every card above recomputes instantly with your numbers using the same pure engine (clamped to the engine&apos;s own defensibility bands). The engine&apos;s
        call is never overwritten — a saved scenario joins the ledger under its own label and the league table judges it.
      </p>
    </div>
  );
}

export function WhatChangedStrip({ diff }: { diff: PredictionDiff }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="rounded-md border border-teal-500/30 bg-teal-500/5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-start gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <History className="mt-1 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
        <span className="text-xs leading-relaxed text-teal-800 dark:text-teal-200">{diff.summary}</span>
        <span className="ml-auto shrink-0 font-mono text-12 text-term-faint">{open ? "hide" : "show"}</span>
      </button>
      {open && (
        <ul className="space-y-1 border-t border-teal-500/20 px-3 py-2">
          {diff.lines.length === 0 ? (
            <li className="text-xs leading-relaxed text-term-muted">No driver moved by a meaningful margin (the 0.5 noise bar).</li>
          ) : (
            diff.lines.map((l, i) => (
              <li key={i} className="flex gap-2 font-mono text-xs leading-relaxed text-term-muted">
                <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-teal-600/60 dark:bg-teal-500/60" aria-hidden />
                {l}
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

function AnalogueSection({
  analogue,
}: {
  analogue: {
    name: string;
    target: AnalogueTarget;
    result: AnalogueResult;
    shortHorizon?: ShortHorizonBaseRates | null;
    shortHorizonNote?: string;
  } | null;
}) {
  if (!analogue) {
    return (
      <div className="rounded-md border border-term-border bg-term-faint/40 p-3">
        <div className="mb-2 flex items-center gap-2">
          <Users className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
          <span className="text-12 font-semibold text-term-subtle">Analogue study — companies like this one</span>
        </div>
        <p className="text-xs leading-relaxed text-term-muted">
          No analogue study could be assembled for this company yet (it needs the company&apos;s own fundamentals plus other
          companies&apos; 10+ year histories in local storage). The projection below runs on the engine&apos;s own growth blend.
        </p>
      </div>
    );
  }
  const r = analogue.result;
  return (
    <div className="rounded-md border border-teal-500/30 bg-teal-500/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Users className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Analogue study — companies like this one</span>
        {r.n > 0 && (
          <span className="font-mono text-12 text-term-faint" title="Median realized 5y EPS growth of the matches">
            median {fmt(r.medianForwardEpsCagrPct)}%/yr · quartiles {fmt(r.q1ForwardEpsCagrPct)}–{fmt(r.q3ForwardEpsCagrPct)}%
          </span>
        )}
      </div>
      <p className="text-xs leading-relaxed text-teal-800 dark:text-teal-200">{r.summary}</p>
      {analogue.shortHorizon ? (
        <p className="mt-2 rounded-md border border-teal-500/30 bg-teal-500/10 px-2 py-2 text-xs leading-relaxed text-teal-900 dark:text-teal-100">
          <span className="font-semibold">Next 12 months, the base rate:</span>{" "}
          {analogue.shortHorizon.pctBeatingMarket}% of the matched companies beat the market over their own next 12 months
          ({analogue.shortHorizon.medianExcessPct >= 0 ? "+" : "−"}
          {Math.abs(analogue.shortHorizon.medianExcessPct)}%/yr median excess, {analogue.shortHorizon.n} of {r.n} with stored prices) —
          beating the market is the EXCEPTION, not the default.
        </p>
      ) : (
        r.n > 0 && (
          <p className="mt-2 text-12 leading-relaxed text-term-faint">
            12-month base rate: {analogue.shortHorizonNote ?? "not enough matched companies with stored prices yet"}.
          </p>
        )
      )}
      {r.matches.length > 0 && (
        <div className="mt-2 max-h-64 overflow-y-auto scrollbar rounded-md border border-term-border/60">
          <table className="w-full text-12">
            <caption className="sr-only">The closest historical matches and what they actually compounded</caption>
            <thead className="sticky top-0">
              <tr className="bg-term-inset/50 text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                <th scope="col" className="px-2 py-3 font-semibold">Ticker</th>
                <th scope="col" className="px-2 py-3 font-semibold">Sector</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold">Entry ROCE</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold">Entry growth</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold">5y EPS CAGR</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold">10y EPS CAGR</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {r.matches.map((m, i) => (
                <tr key={`${m.ticker}-${m.entryYear}-${i}`} className="border-t border-term-border/40">
                  <td className="px-2 py-3 font-semibold text-term-fg" title={m.distanceNote}>{m.ticker}</td>
                  <td className="px-2 py-3 text-term-muted">{m.sector}</td>
                  <td className="px-2 py-3 text-right text-term-muted">{fmt(m.rocePct)}%</td>
                  <td className="px-2 py-3 text-right text-term-muted">{fmt(m.revenueCagrPct)}%</td>
                  <td className={cn("px-2 py-3 text-right font-semibold", toneOf(m.forwardEpsCagrPct))}>{fmtSigned(m.forwardEpsCagrPct)}%</td>
                  <td className="px-2 py-3 text-right text-term-subtle">{m.forwardEpsCagr10yPct == null ? "—" : `${fmtSigned(m.forwardEpsCagr10yPct)}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ul className="mt-2 space-y-1">
        {r.why.map((w, i) => (
          <li key={i} className="flex gap-2 text-12 leading-relaxed text-term-muted">
            <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-teal-600/60 dark:bg-teal-500/60" aria-hidden />
            {w}
          </li>
        ))}
        {r.relaxations.map((w, i) => (
          <li key={`relax-${i}`} className="flex gap-2 text-12 leading-relaxed text-amber-700 dark:text-amber-300">
            <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-amber-600/60 dark:bg-amber-500/60" aria-hidden />
            Relaxed: {w}
          </li>
        ))}
        <li className="flex gap-2 text-12 leading-relaxed text-term-faint">{r.coverageNote}</li>
      </ul>
    </div>
  );
}

function GrowthPathChart({ path }: { path: GrowthPathPoint[] }) {
  if (path.length === 0) return null;
  const W = 640;
  const H = 96;
  const padB = 16;
  const max = Math.max(...path.map((p) => p.growthPct), 1);
  const bw = (W - 8) / path.length;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="The growth assumption fading from the starting rate to the terminal rate over 20 years" className="max-w-full">
      {path.map((p, i) => {
        const h = Math.max(2, (p.growthPct / max) * (H - padB - 10));
        return (
          <g key={p.year}>
            <rect x={4 + i * bw} y={H - padB - h} width={Math.max(2, bw - 2)} height={h} rx={1.5} className="fill-chart-1" opacity={0.35 + 0.65 * (p.growthPct / max)} />
            {(p.year === 1 || p.year % 5 === 0) && (
              <text x={4 + i * bw + bw / 2} y={H - 4} textAnchor="middle" className="fill-current text-term-faint" fontSize={11} fontFamily="ui-monospace, monospace">
                {p.year}y
              </text>
            )}
            {p.year % 5 === 0 && (
              <text x={4 + i * bw + bw / 2} y={H - padB - h - 4} textAnchor="middle" className="fill-current text-term-subtle" fontSize={11} fontFamily="ui-monospace, monospace">
                {fmt(p.growthPct, 1)}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function WhatIfItGoesWrongCard({
  d,
  note,
}: {
  d: DrawdownExpectationResult | null | undefined;
  note: string | undefined;
}) {
  return (
    <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">What if it goes wrong? — the drawdown expectation</span>
      </div>
      {d ? (
        <>
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-md border border-term-border/60 bg-term-surface px-2 py-2">
              <div className="text-11 font-medium text-term-faint">Median max drawdown</div>
              <div className="font-mono text-15 font-semibold text-rose-700 dark:text-rose-300">−{d.medianMaxDrawdownPct.toFixed(1)}%</div>
            </div>
            <div className="rounded-md border border-term-border/60 bg-term-surface px-2 py-2">
              <div className="text-11 font-medium text-term-faint">Worst decile (p90)</div>
              <div className="font-mono text-15 font-semibold text-rose-700 dark:text-rose-300">−{d.p90MaxDrawdownPct.toFixed(1)}%</div>
            </div>
            <div className="rounded-md border border-term-border/60 bg-term-surface px-2 py-2">
              <div className="text-11 font-medium text-term-faint">Thesis-break price (MODEL floor)</div>
              <div className="font-mono text-15 font-semibold text-term-fg">
                {d.thesisBreakPrice != null ? `₹${d.thesisBreakPrice.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : "—"}
              </div>
            </div>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-term-muted">{d.note}</p>
          <p className="mt-1 text-12 leading-relaxed text-term-faint">{note}</p>
        </>
      ) : (
        <p className="text-xs leading-relaxed text-term-muted">
          {note ?? "The drawdown expectation needs ≥3 matched companies with stored prices over their own 5-year forward windows — it fills as the price history deepens."}
        </p>
      )}
    </div>
  );
}

export function LongModeContent({ data }: { data: StockLongResponse }) {
  const lp = data.longProjection;
  const [amount, setAmount] = React.useState(100000);
  if (!lp.usable) {
    return (
      <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-3 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
        {lp.insufficientReason ?? "Not enough base facts for a defensible multi-year path."}
        <span className="mt-1 block text-term-faint">
          A 20-year price path without earnings, a multiple, a price or a growth anchor is a story, not a projection —
          the terminal never fabricates one.
        </span>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <AnalogueSection analogue={data.analogue ?? null} />

      <WhatIfItGoesWrongCard d={data.analogue?.drawdownExpectation ?? null} note={data.analogue?.drawdownNote} />

      <div className="rounded-md border border-teal-500/30 bg-teal-500/5 p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <CalendarRange className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
          <span className="text-12 font-semibold text-term-subtle">The scenario — 3 to 20 years</span>
          <span className="font-mono text-12 text-term-faint" title="Starting growth g0 and terminal growth gT after the fade">
            growth {fmt(lp.baseGrowthPct, 1)}% → {fmt(lp.terminalGrowthPct, 1)}%/yr · exit P/E {fmt(lp.exitPe, 1)}
          </span>
        </div>
        <div className="overflow-x-auto scrollbar">
          <table className="w-full text-12">
            <caption className="sr-only">Base-case EPS, the exit multiple used and bear/base/bull prices per horizon, with total-return CAGRs</caption>
            <thead>
              <tr className="border-b border-term-border/60 text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                <th scope="col" className="px-2 py-3 font-semibold">Years</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold">EPS (base)</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold">Exit P/E</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold">Bear ₹</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold">Base ₹</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold">Bull ₹</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold">TR CAGR (base)</th>
                <th scope="col" className="px-2 py-3 text-right font-semibold" title="Growth multiple of today's price, base case">×base</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {lp.horizons.map((h) => (
                <tr key={h.years} className="border-b border-term-border/40 last:border-0">
                  <td className="px-2 py-3 font-semibold text-term-fg">{h.years}Y</td>
                  <td className="px-2 py-3 text-right text-term-muted">₹{fmt(h.epsBase, 1)}</td>
                  <td className="px-2 py-3 text-right text-term-muted">{fmt(h.exitPeUsed, 1)}</td>
                  <td className="px-2 py-3 text-right text-rose-700 dark:text-rose-300">₹{fmt(h.priceBear, 0)}</td>
                  <td className="px-2 py-3 text-right font-semibold text-term-fg">₹{fmt(h.priceBase, 0)}</td>
                  <td className="px-2 py-3 text-right text-emerald-700 dark:text-emerald-300">₹{fmt(h.priceBull, 0)}</td>
                  <td className={cn("px-2 py-3 text-right font-semibold", toneOf(h.totalReturnCagrBasePct))}>{fmtSigned(h.totalReturnCagrBasePct)}%</td>
                  <td className="px-2 py-3 text-right text-term-subtle">{fmt(h.multipleBase, 2)}×</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-12 leading-relaxed text-term-faint">
          TR CAGR includes dividends taken as cash (not reinvested). Bear/bull widen with √time floored at ±8%/yr — at 20
          years the band is ±160%, because pretending precision at 20 years would be dishonest.
        </p>
      </div>

      <div className="rounded-md border border-term-border bg-term-faint/40 p-3">
        <p className="mb-2 text-12 font-semibold text-term-subtle">The growth assumption, year by year — fading on purpose</p>
        <GrowthPathChart path={lp.growthPath} />
        <p className="text-12 leading-relaxed text-term-faint">
          The starting rate fades linearly to the terminal rate by year 10, then stays there — the excess over terminal
          (today&apos;s excellence) is never assumed to last forever.
        </p>
      </div>

      <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-12 font-semibold text-term-subtle">What could your amount become? (base case)</span>
          <span className="font-mono text-12 text-term-faint" title="value = amount × the base multiple of each horizon">
            amount × multiple
          </span>
        </div>
        <AmountInput label="You invest (once)" value={amount} onChange={setAmount} chips={[50000, 100000, 500000, 1000000, 10000000]} />
        <div className="mt-2 grid gap-2 font-mono text-12 tabular-nums sm:grid-cols-5">
          {lp.horizons.map((h) => (
            <div key={h.years} className="rounded-md border border-teal-500/30 bg-teal-500/5 p-2">
              <p className="text-12 text-term-faint">{h.years}Y</p>
              <p className="font-semibold text-teal-700 dark:text-teal-300">{fmtInr(amount * h.multipleBase)}</p>
              <p className="text-term-faint">{fmt(h.multipleBase, 2)}× base</p>
            </div>
          ))}
        </div>
        <p className="mt-2 text-12 leading-relaxed text-term-faint">
          Linear rescale of the base case (your amount × the model&apos;s multiple) — the bear/bull prices per horizon are
          in the scenario table above.
        </p>
      </div>

      {lp.fadeNotes.length > 0 && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
          <p className="mb-2 flex items-center gap-2 text-12 font-semibold text-amber-800 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4" aria-hidden /> Fade notes — where this scenario is generous
          </p>
          <ul className="space-y-1">
            {lp.fadeNotes.map((n, i) => (
              <li key={i} className="flex gap-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-amber-600/60 dark:bg-amber-500/60" aria-hidden />
                {n}
              </li>
            ))}
          </ul>
        </div>
      )}

      {lp.assumptions.length > 0 && (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold text-term-subtle">
            <Sigma className="h-4 w-4" aria-hidden /> Assumptions — every rule of the path
          </h3>
          <ul className="space-y-1">
            {lp.assumptions.map((a, i) => (
              <li key={i} className="flex gap-2 text-xs leading-relaxed text-term-muted">
                <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-amber-600/60 dark:bg-amber-500/60" aria-hidden />
                {a}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="text-12 leading-relaxed text-term-faint">{lp.disclaimer}</p>
    </div>
  );
}

export function LumpsumRow({ h }: { h: HorizonPoint }) {
  return (
    <tr className="border-b border-term-border/50 last:border-0">
      <td className="py-3 pr-2 font-mono text-12 font-semibold text-term-fg">{h.years}Y</td>
      <td className="px-2 py-3 text-right font-mono text-12 tabular-nums text-rose-700 dark:text-rose-300">{fmtInr(h.lumpsum1L.bear)}</td>
      <td className="px-2 py-3 text-right font-mono text-12 font-semibold tabular-nums text-term-fg">{fmtInr(h.lumpsum1L.base)}</td>
      <td className="px-2 py-3 text-right font-mono text-12 tabular-nums text-emerald-700 dark:text-emerald-300">{fmtInr(h.lumpsum1L.bull)}</td>
      <td className="py-3 pl-2 text-right font-mono text-12 tabular-nums text-term-subtle">{h.multipleBase.toFixed(1)}×</td>
    </tr>
  );
}

export function SipRow({ h }: { h: HorizonPoint }) {
  const invested = h.sipInvestedTotal;
  const growthBase = h.sip10kMonthly.base - invested;
  return (
    <tr className="border-b border-term-border/50 last:border-0">
      <td className="py-3 pr-2 font-mono text-12 font-semibold text-term-fg">{h.years}Y</td>
      <td className="px-2 py-3 text-right font-mono text-12 tabular-nums text-term-muted">{fmtInr(invested)}</td>
      <td className="px-2 py-3 text-right font-mono text-12 tabular-nums text-rose-700 dark:text-rose-300">{fmtInr(h.sip10kMonthly.bear)}</td>
      <td className="px-2 py-3 text-right font-mono text-12 font-semibold tabular-nums text-term-fg">{fmtInr(h.sip10kMonthly.base)}</td>
      <td className="px-2 py-3 text-right font-mono text-12 tabular-nums text-emerald-700 dark:text-emerald-300">{fmtInr(h.sip10kMonthly.bull)}</td>
      <td className="py-3 pl-2 text-right font-mono text-12 tabular-nums text-teal-700 dark:text-teal-300">+{fmtInr(Math.max(growthBase, 0))}</td>
    </tr>
  );
}

export function StartingValuationCard({
  sv,
  lumpsumAmt,
  sipMonthly,
}: {
  sv: NonNullable<FundLongProjection["startingValuation"]>;
  lumpsumAmt: number;
  sipMonthly: number;
}) {
  const lFactor = lumpsumAmt / 100_000;
  const sFactor = sipMonthly / 10_000;
  const regimeTone = (r: string) =>
    r === "CHEAP"
      ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
      : r === "EXPENSIVE"
        ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
        : "border-term-border-strong bg-term-inset text-term-muted";
  return (
    <div className="rounded-md border border-teal-500/30 bg-teal-500/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Coins className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">Starting valuation sensitivity — the price you start from</span>
        <span className={cn("rounded-md border px-2 py-1 text-12 font-semibold", regimeTone(sv.table.currentRegime))}>
          {sv.table.currentRegime} START
        </span>
        <span className="font-mono text-12 text-term-faint" title="First 3 years adjusted ±2pp/yr (mean reversion), years 4–10 at the scenario rate">
          ±2pp/yr × 3y · 10y horizon
        </span>
      </div>
      <p className="mb-2 text-xs leading-relaxed text-term-muted">{sv.table.why}</p>
      <div className="overflow-x-auto scrollbar">
        <table className="w-full text-12">
          <caption className="sr-only">What the same 10-year plan would end at under each starting-valuation regime (base case, your amounts)</caption>
          <thead>
            <tr className="border-b border-term-border/60 text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
              <th scope="col" className="px-2 py-3 font-semibold">Starting regime</th>
              <th scope="col" className="px-2 py-3 text-right font-semibold">First-3y adjustment</th>
              <th scope="col" className="px-2 py-3 text-right font-semibold">10y lumpsum (your amount)</th>
              <th scope="col" className="px-2 py-3 text-right font-semibold">10y SIP (your monthly)</th>
            </tr>
          </thead>
          <tbody className="font-mono tabular-nums">
            {sv.table.rows.map((r) => {
              const isCurrent = r.regime === sv.table.currentRegime;
              return (
                <tr key={r.regime} className={cn("border-b border-term-border/40 last:border-0", isCurrent && "bg-teal-500/10")}>
                  <td className="px-2 py-3">
                    <span className="font-semibold text-term-fg">{r.label}</span>
                    {isCurrent && <span className="ml-2 text-12 font-semibold text-teal-700 dark:text-teal-300">← today</span>}
                  </td>
                  <td className={cn("px-2 py-3 text-right", r.adjustmentPctPerYr === 0 ? "text-term-muted" : toneOf(r.adjustmentPctPerYr))}>
                    {r.adjustmentPctPerYr === 0 ? "—" : `${r.adjustmentPctPerYr > 0 ? "+" : "−"}${Math.abs(r.adjustmentPctPerYr)}pp/yr`}
                  </td>
                  <td
                    className="px-2 py-2 text-right text-term-fg"
                    title={`base case; bear ${fmtInr(r.lumpsum10y.bear * lFactor)} · bull ${fmtInr(r.lumpsum10y.bull * lFactor)}`}
                  >
                    {fmtInr(r.lumpsum10y.base * lFactor)}
                  </td>
                  <td
                    className="px-2 py-2 text-right text-term-fg"
                    title={`base case; invested ${fmtInr(r.sip10yInvested * sFactor)} · bear ${fmtInr(r.sip10yMonthly.bear * sFactor)} · bull ${fmtInr(r.sip10yMonthly.bull * sFactor)}`}
                  >
                    {fmtInr(r.sip10yMonthly.base * sFactor)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        Base-case values at YOUR amounts (exact linear rescale of the engine&apos;s ₹1,00,000 / ₹10,000 basis — hover a value for its bear/bull range).{" "}
        {sv.context.coverageNote ?? ""}
      </p>
    </div>
  );
}

export function HoldingReadinessRow({ h }: { h: HoldingReadiness }) {
  const tone =
    h.status === "READY"
      ? "border-emerald-600/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
      : h.status === "FLAGGED_INCOMPLETE"
        ? "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
        : "border-term-border-strong bg-term-inset text-term-faint";
  const label = h.status === "READY" ? "READY" : h.status === "FLAGGED_INCOMPLETE" ? "FLAGGED" : "UNRESOLVED";
  return (
    <li className="flex items-start justify-between gap-2 py-2">
      <div className="min-w-0">
        <p className="truncate text-12 font-medium text-term-fg">
          {h.name}
          <span className="ml-2 font-mono text-12 text-term-faint">{h.weightPct.toFixed(2)}%</span>
        </p>
        {h.flagReason && <p className="mt-1 text-12 leading-snug text-term-faint">{h.flagReason}</p>}
      </div>
      <span className={cn("shrink-0 rounded-md border px-2 py-1 text-12 font-semibold", tone)}>{label}</span>
    </li>
  );
}
