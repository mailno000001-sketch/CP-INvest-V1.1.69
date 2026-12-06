"use client";

import type { StockCard, StockCardScenarioStrip } from "@/lib/engine/types";
import { SectionCard, Stat } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtCr, fmtPct, fmtPrice, scoreTone } from "@/lib/format";
import { AlertTriangle } from "lucide-react";

const II_TONES: Record<string, string> = {
  PASS: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "NEAR PASS": "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  FAIL: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  "DATA GAP": "border-term-border-strong bg-term-inset text-term-muted",
};

const STAGE_TONES: Record<string, string> = {
  CHEAP: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  REASONABLE: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "FULLY VALUED": "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  EXPENSIVE: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  "EXTREMELY EXPENSIVE": "border-rose-500/40 bg-rose-500/25 text-rose-700 dark:text-rose-200",
  "CANNOT ASSESS": "border-term-border-strong bg-term-inset text-term-muted",
};

const II_LABEL: Record<string, string> = {
  PASS: "Pass",
  "NEAR PASS": "Near pass",
  FAIL: "Fail",
  "DATA GAP": "Data gap",
};

const CC_LABEL: Record<string, string> = {
  "SAURABH MUKHERJEA PASS": "Saurabh Mukherjea pass",
  "NEAR PASS": "Near pass",
  FAIL: "Fail",
  "INSUFFICIENT DATA": "Insufficient data",
};

const STAGE_LABEL: Record<string, string> = {
  CHEAP: "Cheap",
  REASONABLE: "Reasonable",
  "FULLY VALUED": "Fully valued",
  EXPENSIVE: "Expensive",
  "EXTREMELY EXPENSIVE": "Extremely expensive",
  "CANNOT ASSESS": "Cannot assess",
};

const STRICT_MODE_LABEL: Record<string, string> = {
  "STRICT DEFENSIVE": "Strict Defensive",
  "STRICT SAURABH MUKHERJEA": "Strict Saurabh Mukherjea",
  "QUALITY COMPOUNDER": "Quality Compounder",
  "VALUE + QUALITY": "Value + Quality",
};

function mosTone(v: number | null): string | undefined {
  if (v === null) return undefined;
  return v >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300";
}

function ScenarioStripRow({ s, horizonLabel }: { s: StockCardScenarioStrip | null; horizonLabel: string }) {
  return (
    <div className="rounded-md border border-term-border bg-term-inset px-3 py-2">
      {s ? (
        <>
          <p className="text-12 font-semibold text-term-faint">
            {s.horizon} <span className="font-medium text-term-faint">· model scenarios</span>
          </p>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 font-mono text-13 tabular-nums">
            <span>
              <span className="text-term-faint">Bear </span>
              <span className="font-semibold text-rose-700 dark:text-rose-300">{fmtPrice(s.bear)}</span>
            </span>
            <span>
              <span className="text-term-faint">Base </span>
              <span className="font-semibold text-term-fg">{fmtPrice(s.base)}</span>
            </span>
            <span>
              <span className="text-term-faint">Bull </span>
              <span className="font-semibold text-emerald-700 dark:text-emerald-300">{fmtPrice(s.bull)}</span>
            </span>
          </div>
        </>
      ) : (
        <>
          <p className="text-12 font-semibold text-term-faint">
            {horizonLabel} <span className="font-medium text-term-faint">· model scenarios</span>
          </p>
          <p className="mt-1 text-13 text-term-faint">
            {horizonLabel} scenarios unavailable — the model refused or the data is missing (nothing fabricated).
          </p>
        </>
      )}
    </div>
  );
}

export function StockCardView({ card }: { card: StockCard }) {
  const mos = card.marginOfSafetyPct;
  return (
    <SectionCard
      num="§17"
      id="final-card"
      title="Final Stock Card"
      subtitle="The one-screen dossier verdict — deterministic engine outputs, both sides always shown"
      className="border-teal-500/30"
    >
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <h4 className="text-16 font-bold tracking-tight text-term-fg">{card.name}</h4>
          <p className="mt-1 font-mono text-12 text-term-subtle">
            {card.ticker} · {card.sector} — {card.industry}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <Stat label="Price" value={fmtPrice(card.price)} />
            <Stat label="Market cap" value={fmtCr(card.marketCapCr, { compact: true })} />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {card.strictModes.map((m) => (
              <span
                key={m}
                title={`Satisfies the "${STRICT_MODE_LABEL[m] ?? m}" discipline — deterministic rule set ("${m}")`}
                className="rounded-md border border-teal-500/40 bg-teal-500/10 dark:bg-teal-500/15 px-2 py-1 text-12 font-semibold text-teal-700 dark:text-teal-300"
              >
                {STRICT_MODE_LABEL[m] ?? m}
              </span>
            ))}
          </div>
        </div>

        <div>
          <div className="flex flex-wrap gap-2">
            <span
              className={cn("rounded-md border px-2 py-1 font-mono text-13 font-semibold", II_TONES[card.defensive] ?? II_TONES["DATA GAP"])}
              title={`${card.defensiveWhy} (Defensive Strength rule verdict: ${card.defensive} — the rules gate, distinct from the 0–100 II score in §11)`}
            >
              II rules {II_LABEL[card.defensive] ?? card.defensive}
            </span>
            <span
              className={cn(
                "rounded-md border px-2 py-1 font-mono text-13 font-semibold",
                card.coffeeCan === "SAURABH MUKHERJEA PASS"
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : card.coffeeCan === "NEAR PASS"
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : card.coffeeCan === "INSUFFICIENT DATA"
                      ? "border-term-border-strong bg-term-inset text-term-muted"
                      : "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
              )}
              title={`${card.coffeeCanWhy} (verdict: ${card.coffeeCan})`}
            >
              SM {CC_LABEL[card.coffeeCan] ?? card.coffeeCan}
            </span>
            <span
              className={cn("rounded-md border px-2 py-1 font-mono text-13 font-semibold", STAGE_TONES[card.valuation] ?? STAGE_TONES["CANNOT ASSESS"])}
              title={`${card.valuationWhy} (verdict: ${card.valuation})`}
            >
              {STAGE_LABEL[card.valuation] ?? card.valuation}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-3">
            <Stat label="Financial quality" value={<span className={scoreTone(card.financialQuality)}>{card.financialQuality !== null ? card.financialQuality : "—"}</span>} sub="/100 · balance sheet, earnings and cash-flow checks" />
            <Stat label="Business quality" value={<span className={scoreTone(card.businessQuality)}>{card.businessQuality !== null ? card.businessQuality : "—"}</span>} sub="/100" />
            <Stat label="Growth potential" value={<span className={scoreTone(card.growthPotential)}>{card.growthPotential !== null ? card.growthPotential : "—"}</span>} sub="/100" />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div
              title={
                mos !== null && Math.abs(mos) >= 80
                  ? "The engine caps the displayed margin of safety at ±80% — the raw gap is far larger than shown"
                  : "Margin of safety vs the base DCF value — assumption-dependent"
              }
            >
              <Stat
                label="Margin of safety"
                value={fmtPct(mos, 0, true)}
                tone={mosTone(mos)}

                sub={mos !== null && Math.abs(mos) >= 80 ? "vs base DCF — capped at ±80%" : "vs base DCF value — assumption-dependent"}
              />
            </div>
            <Stat
              label="Order book"
              value={card.orderBookCr !== null ? fmtCr(card.orderBookCr) : "no order data"}
              sub={card.orderBookCr !== null && card.obToRevenuePct !== null ? `${card.obToRevenuePct.toFixed(0)}% of annual revenue · estimate` : "nothing fabricated"}
            />
          </div>
        </div>
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <ScenarioStripRow s={card.threeMonth} horizonLabel="3-month" />
        <ScenarioStripRow s={card.sixMonth} horizonLabel="6-month" />
      </div>

      <div className="mt-3">
        <p className="text-13 font-semibold text-term-faint">Major risks</p>
        {card.majorRisks.length > 0 ? (
          <ul className="mt-2 space-y-1 text-13 leading-relaxed text-term-muted">
            {card.majorRisks.map((r, i) => (
              <li key={i} className="flex gap-2">
                <AlertTriangle className={cn("mt-1 h-4 w-4 shrink-0", i < 1 ? "text-rose-700 dark:text-rose-300" : "text-amber-700 dark:text-amber-300")} aria-hidden="true" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-13 text-term-faint">
            No high-severity risks flagged in the current dataset — absence of flags is not evidence of safety.
          </p>
        )}
      </div>

      <div className="mt-3 rounded-md border border-teal-500/30 bg-teal-500/10 dark:bg-teal-500/5 p-3">
        <p className="text-13 font-semibold text-teal-700 dark:text-teal-300">The reason it qualifies</p>
        <p className="mt-1 text-13 leading-relaxed text-term-muted">{card.thesis}</p>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-2">
        <div className="rounded-md border border-teal-500/30 bg-teal-500/10 dark:bg-teal-500/5 p-3">
          <p className="text-13 font-semibold text-teal-700 dark:text-teal-300">
            Why this company qualifies
          </p>
          {card.whyQualifies.length > 0 ? (
            <ul className="mt-2 space-y-1 text-13 leading-relaxed text-term-muted">
              {card.whyQualifies.map((r, i) => (
                <li key={i} className="flex gap-2">
                  <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-teal-500" aria-hidden="true" />
                  <span>{r}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-13 text-term-faint">
              Nothing on this side cleared the evidence bar — read the rule engine panel for the full audit trail.
            </p>
          )}
        </div>
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 dark:bg-rose-500/5 p-3">
          <p className="text-13 font-semibold text-rose-700 dark:text-rose-300">
            Why it may fail
          </p>
          {card.whyItMayFail.length > 0 ? (
            <ul className="mt-2 space-y-1 text-13 leading-relaxed text-term-muted">
              {card.whyItMayFail.map((r, i) => (
                <li key={i} className="flex gap-2">
                  <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-rose-500" aria-hidden="true" />
                  <span>{r}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-13 text-term-faint">
              No disqualifying evidence recorded in this dataset — the annual thesis review still applies.
            </p>
          )}
        </div>
      </div>

      <p className="mt-3 rounded-md border border-term-border bg-term-bg/40 p-3 text-13 leading-relaxed text-term-faint">
        {card.disclaimer}
      </p>
    </SectionCard>
  );
}
