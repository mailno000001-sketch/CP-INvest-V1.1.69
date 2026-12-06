"use client";

import * as React from "react";
import type { OrderAssessment, OrderBookAnalysis, OrderBookTrend } from "@/lib/engine/types";
import { SectionCard, Stat, Badge, MetricCell, WhyExpander } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtCr, fmtPct, pctTone } from "@/lib/format";
import { ChevronDown, Inbox } from "lucide-react";

const STATUS_TONES: Record<OrderBookAnalysis["status"], string> = {
  "ORDER-DRIVEN": "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "NO ORDER DATA": "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "NOT ORDER-DRIVEN BUSINESS": "border-term-border-strong bg-term-inset text-term-muted",
};

const SIGNIFICANCE_TONES: Record<string, string> = {
  "VERY SIGNIFICANT": "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  SIGNIFICANT: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  MODERATE: "border-teal-500/40 bg-teal-500/10 dark:bg-teal-500/15 text-teal-700 dark:text-teal-300",
  SMALL: "border-term-border-strong bg-term-inset text-term-muted",
  "DATA UNAVAILABLE": "border-term-border bg-term-inset text-term-faint italic",
};

const CUSTOMER_TYPE_TONES: Record<string, string> = {
  government: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  PSU: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
  export: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
  private: "border-term-border-strong bg-term-inset text-term-muted",
};

function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (!m) return iso;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const [, y, mo, d] = m;
  const mon = months[Number(mo) - 1] ?? mo;
  return `${Number(d)} ${mon} ${y}`;
}

function OrderRow({ o }: { o: OrderAssessment }) {
  const [open, setOpen] = React.useState(false);
  const sig = SIGNIFICANCE_TONES[o.significance] ?? SIGNIFICANCE_TONES.SMALL;
  return (
    <React.Fragment>
      <tr className={cn("border-t border-term-border/60", open && "bg-term-bg/40")}>
        <td className="px-2 py-1">
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={`order-why-${o.id}`}
            aria-label={`Audit details for the ${fmtCr(o.orderValueCr, { compact: true })} order from ${o.customer}`}
            className="flex h-11 w-11 items-center justify-center rounded-md text-term-faint hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <ChevronDown className={cn("h-4 w-4 transition-transform", open && "rotate-180")} />
          </button>
        </td>
        <td className="px-3 py-3 whitespace-nowrap font-mono text-13 text-term-muted">{fmtDate(o.announcedOn)}</td>
        <td className="px-3 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="max-w-45 truncate font-medium text-term-fg" title={o.customer}>{o.customer}</span>
            <Badge className={cn("px-1 py-1 font-mono text-13 font-semibold uppercase tracking-wider", o.customerType in CUSTOMER_TYPE_TONES ? CUSTOMER_TYPE_TONES[o.customerType] : undefined)}>
              {o.customerType}
            </Badge>
          </div>
        </td>
        <td className="hidden px-3 py-3 text-13 text-term-subtle md:table-cell">{o.orderType}</td>
        <td className="px-3 py-3 text-right font-mono text-13 font-semibold tabular-nums text-term-fg">{fmtCr(o.orderValueCr, { compact: true })}</td>
        <td className="px-3 py-3 text-right font-mono text-13 tabular-nums">
          <MetricCell v={o.orderToRevenuePct}>{fmtPct(o.orderToRevenuePct)}</MetricCell>
        </td>
        <td className="hidden px-3 py-3 text-right font-mono text-13 tabular-nums sm:table-cell">
          <MetricCell v={o.orderToMarketCapPct}>{fmtPct(o.orderToMarketCapPct)}</MetricCell>
        </td>
        <td className="px-3 py-3">
          <span className={cn("inline-block rounded-md border px-2 py-1 font-mono text-13 font-bold tracking-wider", sig)}>{o.significance}</span>
        </td>
        <td className="hidden px-3 py-3 text-right font-mono text-13 tabular-nums text-term-muted lg:table-cell">
          <MetricCell v={o.executionMonths}>{o.executionMonths !== null ? `${o.executionMonths} mo` : "—"}</MetricCell>
        </td>
        <td className="hidden px-3 py-3 text-13 text-term-faint xl:table-cell" title={o.sourceRef ?? o.source}>{o.source}</td>
      </tr>
      {open && (
        <tr id={`order-why-${o.id}`} className="border-t border-term-border/40 bg-term-bg/50">
          <td colSpan={10} className="px-4 py-3">
            <div className="space-y-2">
              <div>
                <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Significance — formula and thresholds</p>
                <p className="mt-1 font-mono text-12 leading-relaxed text-term-subtle">{o.significanceWhy}</p>
              </div>
              <div>
                <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">
                  Expected margin <span className="text-amber-700 dark:text-amber-300">ESTIMATE</span>
                </p>
                <p className="mt-1 text-13 leading-relaxed text-term-subtle">
                  {o.estimatedMarginPct !== null ? (
                    <>
                      <span className="font-mono font-semibold text-term-fg">{fmtPct(o.estimatedMarginPct)}</span>
                      {" "}{o.estimatedMarginNote}
                    </>
                  ) : (
                    o.estimatedMarginNote
                  )}
                </p>
              </div>
              {o.riskNotes.length > 0 && (
                <div>
                  <p className="text-12 font-semibold uppercase tracking-wider text-term-faint">Execution and working-capital notes</p>
                  <ul className="mt-1 space-y-1 text-13 leading-relaxed text-term-subtle">
                    {o.riskNotes.map((n, i) => (
                      <li key={i}>· {n}</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                {o.flaggedEstimate && (
                  <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 font-mono text-13 font-bold tracking-wider text-amber-700 dark:text-amber-300" title="The order value itself includes a company-stated estimate">
                    VALUE INCLUDES ESTIMATE
                  </span>
                )}
                {o.expectedCompletion && (
                  <Badge className="font-mono text-13">expected completion: {o.expectedCompletion}</Badge>
                )}
                {o.sourceRef && (
                  <Badge className="font-mono text-13" title="Row-level source reference">ref: {o.sourceRef}</Badge>
                )}
              </div>
              {o.note && <p className="text-13 leading-relaxed text-term-muted">{o.note}</p>}
            </div>
          </td>
        </tr>
      )}
    </React.Fragment>
  );
}

function TrendTable({ trend }: { trend: OrderBookTrend[] }) {
  const rows = [...trend].sort((a, b) => b.year - a.year);
  return (
    <div className="mt-3 overflow-x-auto rounded-md border border-term-border">
      <table className="w-full min-w-140 text-xs">
        <caption className="sr-only">Order book and intake by financial year, with growth and coverage ratios</caption>
        <thead className="bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
          <tr>
            <th className="px-3 py-3 font-medium">FY</th>
            <th className="px-3 py-3 text-right font-medium">Order book ₹</th>
            <th className="px-3 py-3 text-right font-medium">Intake ₹</th>
            <th className="px-3 py-3 text-right font-medium">OB growth %</th>
            <th className="px-3 py-3 text-right font-medium">OB ÷ revenue %</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.fiscalYear} className="border-t border-term-border/60">
              <td className="px-3 py-3 font-mono text-13 font-medium text-term-fg">{t.fiscalYear}</td>
              <td className="px-3 py-3 text-right font-mono text-13 tabular-nums text-term-fg">{fmtCr(t.orderBookCr)}</td>
              <td className="px-3 py-3 text-right font-mono text-13 tabular-nums">
                {t.orderIntakeCr !== null ? (
                  fmtCr(t.orderIntakeCr)
                ) : (
                  <span className="italic text-term-faint" title="Intake not disclosed for this year — never assumed zero">not disclosed</span>
                )}
              </td>
              <td className={cn("px-3 py-3 text-right font-mono text-13 tabular-nums font-semibold", pctTone(t.growthPct))}>
                <MetricCell v={t.growthPct}>{fmtPct(t.growthPct, 1, true)}</MetricCell>
              </td>
              <td className="px-3 py-3 text-right font-mono text-13 tabular-nums text-term-muted">
                <MetricCell v={t.bookToRevenuePct}>{fmtPct(t.bookToRevenuePct, 0)}</MetricCell>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function OrderBookPanel({ ob }: { ob: OrderBookAnalysis }) {

  if (ob.status !== "ORDER-DRIVEN") {
    return (
      <SectionCard
        num="§9–11"
        id="order-book"
        title="Order Book & Contract Analysis"
        subtitle="Order size vs company size — every ratio shown with its formula"
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className={cn("rounded-md border px-3 py-1 font-mono text-xs font-bold tracking-wider", STATUS_TONES[ob.status])}>
            {ob.status}
          </span>
        </div>
        <div className="mt-3 flex items-start gap-3 rounded-md border border-term-border bg-term-inset p-4">
          <Inbox className="mt-1 h-5 w-5 shrink-0 text-term-faint" aria-hidden="true" />
          <div>
            <p className="text-xs font-semibold text-term-muted">
              {ob.status === "NOT ORDER-DRIVEN BUSINESS" ? "Not an order-book business" : "No order data — nothing fabricated"}
            </p>
            <p className="mt-1 text-13 leading-relaxed text-term-subtle">{ob.statusWhy}</p>
          </div>
        </div>
        {ob.notes.length > 0 && (
          <ul className="mt-2 space-y-1 text-13 leading-relaxed text-amber-700/80 dark:text-amber-300/80">
            {ob.notes.map((n, i) => (
              <li key={i}>· {n}</li>
            ))}
          </ul>
        )}
      </SectionCard>
    );
  }

  return (
    <SectionCard
      num="§9–11"
      id="order-book"
      title="Order Book & Contract Analysis"
      subtitle="Order size vs company size — every ratio shown with its formula"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-md border px-3 py-1 font-mono text-xs font-bold tracking-wider", STATUS_TONES[ob.status])}>
          {ob.status}
        </span>
        {ob.orders.length > 0 && (
          <span className="font-mono text-13 text-term-subtle">
            {ob.orders.length} announcement{ob.orders.length === 1 ? "" : "s"} · {ob.trend.length} order-book disclosure{ob.trend.length === 1 ? "" : "s"}
          </span>
        )}
        {ob.customerConcentrationPct !== null && ob.customerConcentrationPct >= 40 && (
          <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 font-mono text-13 font-semibold tracking-wider text-amber-700 dark:text-amber-300" title="Largest named customer's share of total announced order value">
            CUSTOMER CONCENTRATION {ob.customerConcentrationPct.toFixed(0)}%
          </span>
        )}
      </div>
      <p className="mt-2 text-13 leading-relaxed text-term-muted">{ob.statusWhy}</p>

      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Order book" value={fmtCr(ob.orderBookCr)} sub={ob.latestFiscalYear ? `as of ${ob.latestFiscalYear}` : undefined} />
        <Stat label="OB growth YoY" value={fmtPct(ob.orderBookGrowthPct, 1, true)} tone={pctTone(ob.orderBookGrowthPct)} sub={ob.orderBookCagrPct !== null ? `CAGR ${fmtPct(ob.orderBookCagrPct, 1)} over disclosed window` : undefined} />
        <Stat label="OB ÷ revenue" value={fmtPct(ob.obToRevenuePct, 0)} sub="contracted work vs one year of revenue" />
        <Stat label="Order intake" value={fmtCr(ob.orderIntakeCr)} sub={ob.intakeToRevenuePct !== null ? `${fmtPct(ob.intakeToRevenuePct, 0)} of revenue` : "intake not disclosed"} />
        <Stat label="Revenue visibility" value={ob.revenueVisibilityYears !== null ? `${ob.revenueVisibilityYears.toFixed(1)} yr` : "—"} sub="ESTIMATE — execution pace applies" />
        <Stat label="Orders (last 12 mo)" value={ob.recent12mValueCr !== null ? fmtCr(ob.recent12mValueCr) : "—"} sub={`${ob.recent12mCount} announcement${ob.recent12mCount === 1 ? "" : "s"}${ob.recentWindowEndsAt ? ` to ${ob.recentWindowEndsAt}` : " — window end unknown"}`} />
      </div>

      {ob.trend.length > 0 && <TrendTable trend={ob.trend} />}

      {ob.orders.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-12 font-semibold uppercase tracking-wider text-term-faint">
            Announced orders — click a row for the full audit trail (significance formula, estimated margin, risk notes)
          </p>
          <div className="max-h-96 overflow-auto scrollbar rounded-md border border-term-border">
            <table className="w-full min-w-190 text-xs">
              <caption className="sr-only">Announced orders with size ratios and significance classification</caption>
              <thead className="sticky top-0 bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                <tr>
                  <th className="w-14 px-2 py-3 font-medium" aria-label="Expand audit details" />
                  <th className="px-3 py-3 font-medium">Date</th>
                  <th className="px-3 py-3 font-medium">Customer</th>
                  <th className="hidden px-3 py-3 font-medium md:table-cell">Type</th>
                  <th className="px-3 py-3 text-right font-medium">Value ₹</th>
                  <th className="px-3 py-3 text-right font-medium">÷ Rev %</th>
                  <th className="hidden px-3 py-3 text-right font-medium sm:table-cell">÷ Mcap %</th>
                  <th className="px-3 py-3 font-medium">Significance</th>
                  <th className="hidden px-3 py-3 text-right font-medium lg:table-cell">Period</th>
                  <th className="hidden px-3 py-3 font-medium xl:table-cell">Source</th>
                </tr>
              </thead>
              <tbody>
                {ob.orders.map((o) => (
                  <OrderRow key={o.id} o={o} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {ob.topCustomers.length > 0 && (
        <div className="mt-3">
          <p className="mb-2 text-12 font-semibold uppercase tracking-wider text-term-faint">
            Top customers by announced order value (share of total announced value)
          </p>
          <div className="space-y-2">
            {ob.topCustomers.map((c) => (
              <div key={c.name} className="flex items-center gap-2">
                <span className="w-36 shrink-0 truncate text-13 text-term-muted" title={c.name}>{c.name}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-term-inset" role="img" aria-label={`${c.name}: ${c.sharePct.toFixed(0)}% of announced order value`}>
                  <div className="h-full rounded-full bg-teal-500" style={{ width: `${Math.min(100, c.sharePct)}%` }} />
                </div>
                <span className="w-28 shrink-0 text-right font-mono text-12 tabular-nums text-term-subtle">
                  {c.sharePct.toFixed(0)}% · {fmtCr(c.valueCr, { compact: true })}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {ob.notes.length > 0 && (
        <ul className="mt-3 space-y-1 text-13 leading-relaxed text-amber-700/80 dark:text-amber-300/80">
          {ob.notes.map((n, i) => (
            <li key={i}>· {n}</li>
          ))}
        </ul>
      )}

      <WhyExpander
        label="Method — orders are revenue, not profit"
        why="An order is contracted revenue, not profit. Significance is classified from order ÷ annual revenue (a market-cap ratio can escalate a band, never demote one): the exact thresholds are printed inside every expanded row. Expected margins are ESTIMATES from the company's own 5-year EBITDA margin — a contract's actual margin is rarely disclosed. Order values flagged as company-stated estimates carry a warning chip, undisclosed intake stays blank (never zero), and revenue visibility (order book ÷ revenue) assumes steady execution — cancellations and re-negotiations are not modelled."
        evidence={[
          "Significance bands are version-controlled in the rule-engine config",
          "Top-customer shares are computed only from NAMED customers in announcements",
          `Recent-12m window ends at the dataset as-of date (${ob.recentWindowEndsAt ?? "unknown"})`,
        ]}
      />
    </SectionCard>
  );
}
