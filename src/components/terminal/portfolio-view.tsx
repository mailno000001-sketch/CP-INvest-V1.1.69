"use client";

import * as React from "react";
import { Badge, MetricCell, SignalChip, useExitSignals, MetricTile } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtPct, fmtPrice, scoreTone, saurabhMukherjeaTone } from "@/lib/format";
import { Briefcase, Plus, Loader2, ClipboardCheck, Trash2, ShieldCheck, RefreshCw, HandCoins, PenLine } from "lucide-react";
import { ImportZerodhaButton } from "./csv-import-dialog";
import { ViewHeader } from "./view-header";
import { DailyBriefingPanel } from "./daily-briefing-panel";
import { PortfolioValueStrip } from "./portfolio-value-strip";
import { PositionSizerCard } from "./position-sizer-card";
import type { CompanyLite, HydratedHolding, HydratedPortfolio, PfSortKey, PfSortDir, SaleLedgerRow } from "./portfolio-view-types";
import { PF_SORTS, sortHoldings, statusShort } from "./portfolio-view-helpers";
import {
  ThesisText,
  PositionSizingCard,
  DecisionJournalCard,
  CreatePortfolioModal,
  AddHoldingModal,
  ThesisReviewModal,
  SellDialog,
  EditHoldingModal,
  SalesLedgerSection,
  SleeveSummaryCard,
} from "./portfolio-view-sections";

export function PortfolioView({ companies, onSelect }: { companies: CompanyLite[]; onSelect: (id: string) => void }) {
  const [portfolios, setPortfolios] = React.useState<HydratedPortfolio[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [activeId, setActiveId] = React.useState<string | null>(null);

  const [pfSortKey, setPfSortKey] = React.useState<PfSortKey>("alloc");
  const [pfSortDir, setPfSortDir] = React.useState<PfSortDir>("desc");
  const [showCreate, setShowCreate] = React.useState(false);
  const [addFor, setAddFor] = React.useState<HydratedPortfolio | null>(null);
  const [reviewFor, setReviewFor] = React.useState<HydratedHolding | null>(null);

  const [sellFor, setSellFor] = React.useState<HydratedHolding | null>(null);
  const [editFor, setEditFor] = React.useState<HydratedHolding | null>(null);
  const [salesLedger, setSalesLedger] = React.useState<SaleLedgerRow[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);

  const toastTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  const signals = useExitSignals((it) => (it.kind === "HOLDING" && it.holdingId ? it.holdingId : null));
  const [researching, setResearching] = React.useState(false);

  const loadReqRef = React.useRef(0);

  const load = React.useCallback(async () => {
    const my = ++loadReqRef.current;
    setLoading(true);
    try {
      const res = await fetch("/api/portfolios");
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "failed");
      if (loadReqRef.current !== my) return;
      setPortfolios(data.portfolios ?? []);
      setSalesLedger(data.salesLedger ?? []);
      setActiveId((cur) => cur ?? data.portfolios?.[0]?.id ?? null);
      setError(null);
    } catch {
      if (loadReqRef.current !== my) return;
      setError("Could not load portfolios.");
    } finally {
      if (loadReqRef.current === my) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    return () => {
      if (toastTimerRef.current != null) clearTimeout(toastTimerRef.current);
    };
  }, []);

  const flash = (msg: string) => {
    if (toastTimerRef.current != null) clearTimeout(toastTimerRef.current);
    setToast(msg);
    toastTimerRef.current = setTimeout(() => setToast(null), 3200);
  };

  const refreshResearch = async () => {
    if (researching) return;
    setResearching(true);
    try {
      const res = await fetch("/api/exit-signals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "research" }),
      });
      const d = (await res.json()) as { note?: string; error?: string };
      flash(d.note ?? d.error ?? "Research pass finished.");
    } catch {
      flash("Could not start the research pass — try again in a moment.");
    } finally {
      setResearching(false);
    }
  };

  const active = portfolios.find((p) => p.id === activeId) ?? null;

  const deletePortfolio = async (id: string) => {
    if (!window.confirm("Delete this portfolio and its holdings? This is a manual decision — nothing is auto-removed by this tool, ever.")) return;

    try {
      const res = await fetch(`/api/portfolios/${id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      if (!res.ok) {
        flash(`Could not delete the portfolio (server said ${res.status}) — nothing was changed.`);
        return;
      }
    } catch {
      flash("Could not reach the server to delete — check the connection and try again.");
      return;
    }
    setActiveId(null);
    void load();
  };

  const removeHolding = async (h: HydratedHolding) => {
    if (!window.confirm(`Remove ${h.name} from the portfolio? You are making this decision yourself — the tool never removes a long-term holding because its price fell.`)) return;
    try {
      const res = await fetch(`/api/holdings/${h.id}`, { method: "DELETE" });
      if (!res.ok) {
        flash(`Could not remove ${h.name} (server said ${res.status}) — nothing was changed.`);
        return;
      }
    } catch {
      flash("Could not reach the server to remove the holding — check the connection and try again.");
      return;
    }
    void load();
    flash(`${h.name} removed (your decision, not the tool's).`);
  };

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Briefcase className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Your holdings with live profit/loss. The engine checks whether the reason you bought still holds — it never says sell."        title="Portfolio"
        subtitle="Saurabh Mukherjea · Quality · Value · Custom — with a written reason for every holding and an annual fundamentals review."
        help={"Every holding needs a written thesis (the reason you bought) — the review measures fundamentals, never price; price is shown for information only. Nothing auto-sells. Import your Zerodha Console holdings CSV to build an 'Imported (Zerodha)' portfolio — that is a broker statement, not a research thesis."}
        actions={
          <>
            <ImportZerodhaButton onImported={() => void load()} />
            <button
              type="button"
              onClick={() => void refreshResearch()}
              disabled={researching}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-term-border-strong bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:hover:text-term-fg"
              title="Run one deep-research pass over every portfolio holding and watched stock (max 3 dossiers per pass — the rest queue for the 2-hourly sweep; fresh dossiers cost nothing)."
            >
              {researching ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RefreshCw className="h-4 w-4" aria-hidden />} Refresh research
            </button>
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/15 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
            >
              <Plus className="h-4 w-4" /> New portfolio
            </button>
          </>
        }
      />

      {toast && (
        <p className="rounded-md border border-teal-500/40 bg-teal-500/10 px-3 py-2 text-xs text-teal-700 dark:text-teal-300" role="status">
          {toast}
        </p>
      )}
      {error && (
        <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300" role="alert">
          {error}
        </p>
      )}

      <DailyBriefingPanel />

      <PortfolioValueStrip />

      {loading ? (
        <div className="flex items-center justify-center gap-2 rounded-lg border border-term-border bg-term-surface py-12 text-13 text-term-faint">
          <Loader2 className="h-4 w-4 animate-spin text-teal-700 dark:text-teal-300" /> Loading portfolios…
        </div>
      ) : portfolios.length === 0 ? (
        <div className="rounded-lg border border-dashed border-term-border bg-term-surface/40 px-6 py-12 text-center">
          <p className="text-14 font-medium text-term-muted">Start your first portfolio — track what you own and why you bought it.</p>
          <p className="mx-auto mt-1 max-w-lg text-13 leading-relaxed text-term-faint">
            Saurabh Mukherjea, Quality, Value or Custom — every holding asks for its written reason up front, and the engine
            re-checks that reason every year.
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="mt-4 inline-flex h-10 items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/15 px-4 text-14 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
          >
            <Plus className="h-4 w-4" /> Create portfolio
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {portfolios.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setActiveId(p.id)}
                aria-pressed={activeId === p.id}
                className={cn(
                  "inline-flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  activeId === p.id ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" : "border-term-border-strong text-term-subtle hover:text-term-fg"
                )}
              >
                {p.name}
                <span className="text-13 text-term-faint">{p.holdings.length}</span>
              </button>
            ))}
          </div>

          {active && (
            <div className="space-y-4">
              <div className="rounded-lg border border-term-border bg-term-surface p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-term-fg">
                      {active.name} <span className="ml-2 text-13 font-normal text-term-faint">{active.typeLabel}</span>
                    </h2>
                    {active.note && <p className="mt-1 max-w-2xl text-13 leading-relaxed text-term-subtle">{active.note}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setAddFor(active)}
                      className="inline-flex items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/10 px-3 py-2 text-13 font-medium text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                    >
                      <Plus className="h-3 w-3" /> Add holding
                    </button>
                    <button
                      type="button"
                      onClick={() => void deletePortfolio(active.id)}
                      aria-label={`Delete ${active.name}`}
                      className="rounded-md border border-term-border-strong p-2 text-term-faint transition-colors hover:border-rose-500/50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-rose-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <MetricTile compact label="Holdings" value={String(active.totals.holdingsCount)} />
                  <MetricTile compact label="Allocation sum" value={`${active.totals.allocationSum}%`} sub={active.totals.allocationSum > 100 ? "over-allocated" : active.totals.allocationSum < 100 ? "cash/remainder" : undefined} />
                  <MetricTile compact label="Avg compounder" value={active.totals.avgCompounder !== null ? String(active.totals.avgCompounder) : "—"} tone={scoreTone(active.totals.avgCompounder)} />
                  <MetricTile compact label="Avg business quality" value={active.totals.avgQuality !== null ? String(active.totals.avgQuality) : "—"} tone={scoreTone(active.totals.avgQuality)} />
                  <MetricTile compact label="High-risk holdings" value={String(active.totals.highRiskCount)} tone={active.totals.highRiskCount > 0 ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300"} />
                </div>
                <p className="mt-3 flex items-start gap-2 text-13 leading-relaxed text-term-faint">
                  <ShieldCheck className="mt-1 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-500" aria-hidden />
                  {active.noteOnPrice}
                </p>
              </div>

              {active.holdings.length === 0 ? (
                <div className="rounded-lg border border-dashed border-term-border bg-term-surface/40 py-10 text-center text-13 text-term-faint">
                  No holdings yet — add one with its written reason for buying.
                </div>
              ) : (
                <div className="space-y-2">
                  <div
                    className="flex flex-wrap items-center gap-1 rounded-md border border-term-border bg-term-surface p-1"
                    role="group"
                    aria-label="Sort holdings"
                  >
                    <span className="px-2 text-12 font-semibold text-term-faint">
                      Sort
                    </span>
                    {PF_SORTS.map((s) => (
                      <button
                        key={s.key}
                        type="button"
                        onClick={() => {
                          if (pfSortKey === s.key) setPfSortDir((d) => (d === "asc" ? "desc" : "asc"));
                          else {
                            setPfSortKey(s.key);
                            setPfSortDir(s.defDir);
                          }
                        }}
                        aria-pressed={pfSortKey === s.key}
                        title={s.hint}
                        className={cn(
                          "rounded-md px-2 py-1 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                          pfSortKey === s.key
                            ? "bg-teal-500/15 text-teal-700 dark:text-teal-300"
                            : "text-term-subtle hover:text-term-fg",
                        )}
                      >
                        {s.label}
                        {pfSortKey === s.key && (pfSortDir === "asc" ? " ↑" : " ↓")}
                      </button>
                    ))}
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-term-border bg-term-surface">
                  <table className="w-full min-w-295 text-13">
                    <thead className="bg-term-surface text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                      <tr>
                        <th className="px-3 py-3 font-medium">Holding</th>
                        <th className="px-3 py-3 text-right font-medium" title="Allocation % of the portfolio">Alloc</th>
                        <th className="px-3 py-3 text-right font-medium" title="Purchase price (₹)">Cost</th>
                        <th className="px-3 py-3 text-right font-medium" title="Current price (₹)">Now</th>
                        <th className="px-3 py-3 text-right font-medium" title="Price change since purchase — information only, never part of the review">Δ price*</th>
                        <th className="px-3 py-3 text-right font-medium" title="The engine's valuation verdict">Valuation</th>
                        <th className="px-3 py-3 text-right font-medium" title="Margin of safety %">MoS</th>
                        <th className="px-3 py-3 text-right font-medium" title="Business Quality score (BQ) 0–100">Quality</th>
                        <th className="px-3 py-3 text-right font-medium" title="Compounder score 0–100">Compounder</th>
                        <th className="px-3 py-3 text-right font-medium" title="Number of high-severity risk flags">Risk</th>
                        <th className="px-3 py-3 text-right font-medium" title="Saurabh Mukherjea's strict twin-filter checklist (from his book)">Saurabh Mukherjea</th>
                        <th className="px-3 py-3 text-right font-medium" title="Exit / hold signal — hover a chip for its reasons">Signal</th>
                        <th className="px-3 py-3 text-right font-medium">Thesis review</th>
                        <th className="px-3 py-3 font-medium"> </th>
                      </tr>
                    </thead>
                    <tbody>
                      {sortHoldings(active.holdings, pfSortKey, pfSortDir).map((h) => (
                        <tr key={h.id} className="border-t border-term-border/60 align-top">
                          <td className="px-3 py-3">
                            <button type="button" onClick={() => onSelect(h.companyId)} className="text-left transition-colors hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300">
                              <div className="font-semibold text-term-fg">{h.name}</div>
                              <div className="font-mono text-13 text-term-faint">{h.ticker} · {h.sector}</div>
                            </button>
                            <ThesisText thesis={h.thesis} />
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{h.allocationPct.toFixed(1)}%</td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{fmtPrice(h.purchasePrice)}</td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{fmtPrice(h.currentPrice)}</td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums">
                            <MetricCell v={h.priceChangePct}>
                              <span className={(h.priceChangePct ?? 0) >= 0 ? "text-term-subtle" : "text-term-faint"}>
                                {fmtPct(h.priceChangePct, 0, true)}
                              </span>
                            </MetricCell>
                          </td>
                          <td className="px-3 py-3 text-right">
                            <Badge className={cn(
                              h.valuationVerdict === "Cheap" && "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                              h.valuationVerdict === "Fair" && "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
                              h.valuationVerdict === "Expensive" && "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            )}>
                              {h.valuationVerdict ?? "—"}
                            </Badge>
                          </td>
                          <td className="px-3 py-3 text-right font-mono tabular-nums"><MetricCell v={h.marginOfSafetyPct}>{fmtPct(h.marginOfSafetyPct, 0, true)}</MetricCell></td>
                          <td className={cn("px-3 py-3 text-right font-mono font-semibold", scoreTone(h.qualityScore))}>{h.qualityScore ?? "—"}</td>
                          <td className={cn("px-3 py-3 text-right font-mono font-semibold", scoreTone(h.compounderScore))}>{h.compounderScore ?? "—"}</td>
                          <td className="px-3 py-3 text-right font-mono" title="Number of high-severity risk flags from the engine">
                            <span className={(h.riskLevel ?? 0) > 0 ? "text-rose-700 dark:text-rose-300" : "text-term-faint"}>{h.riskLevel ?? "—"}{h.riskLevel != null ? " flags" : ""}</span>
                          </td>
                          <td className="px-3 py-3 text-right">
                            <span className={cn("rounded-md border px-2 py-1 text-13 font-semibold whitespace-nowrap", saurabhMukherjeaTone(h.coffeeCanStatus ?? ""))} title="Saurabh Mukherjea's strict twin-filter checklist (from his book) — Pass needs every rule">
                              {h.coffeeCanStatus === "SAURABH MUKHERJEA PASS" ? "Pass" : h.coffeeCanStatus === "NEAR PASS" ? "Near pass" : h.coffeeCanStatus === "FAIL" ? "Fail" : h.coffeeCanStatus ?? "—"}
                            </span>
                          </td>
                          <td className="px-3 py-3 text-right">
                            <SignalChip
                              item={signals instanceof Map ? signals.get(h.id) ?? null : null}
                              loading={signals == null}
                            />
                          </td>
                          <td className="px-3 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => setReviewFor(h)}
                              className="inline-flex items-center gap-1 rounded-md border border-term-border-strong px-2 py-1 text-12 font-medium text-term-muted transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                            >
                              <ClipboardCheck className="h-3 w-3" /> {h.latestReview ? statusShort(h.latestReview.status) : "Run review"}
                            </button>
                            {h.latestReview && (
                              <div className="mt-1 text-12 text-term-faint">{h.latestReview.date.slice(0, 10)}</div>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => setSellFor(h)}
                                aria-label={`Record a sale of ${h.name}`}
                                className="rounded-md border border-term-border-strong p-1 text-term-faint transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                                title="Record a sale in the FIFO trade ledger (your manual record — the tool never sells)"
                              >
                                <HandCoins className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditFor(h)}
                                aria-label={`Edit ${h.name}`}
                                className="rounded-md border border-term-border-strong p-1 text-term-faint transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                                title="Edit allocation, cost, quantity, date or thesis"
                              >
                                <PenLine className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void removeHolding(h)}
                                aria-label={`Remove ${h.name}`}
                                className="rounded-md border border-term-border-strong p-1 text-term-faint transition-colors hover:border-rose-500/50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-rose-300"
                                title="Manual removal — the tool never auto-sells; prefer Record sale to keep the ledger exact"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="border-t border-term-border px-3 py-2 text-13 leading-relaxed text-term-faint">
                    *Δ price is information only — it is never part of the thesis review, and signals suggest review
                    points, never auto-sell.
                    <details className="mt-1">
                      <summary className="cursor-pointer select-none">Why price is excluded</summary>
                      <p className="mt-1 leading-relaxed">
                        A fallen price with intact fundamentals is the classic long-term opportunity; a risen price with
                        broken fundamentals is the classic trap. The review measures the fundamentals, so price moves
                        cannot bias it.
                      </p>
                    </details>
                  </div>
                </div>
                </div>
              )}

              {active.holdings.length >= 2 && <PositionSizingCard portfolioId={active.id} />}

              <PositionSizerCard />

              <SleeveSummaryCard />

              <SalesLedgerSection rows={salesLedger} />
            </div>
          )}
        </>
      )}

      <DecisionJournalCard companies={companies} onSelect={onSelect} />

      {showCreate && (
        <CreatePortfolioModal
          onClose={() => setShowCreate(false)}
          onCreated={() => {
            setShowCreate(false);
            void load();
          }}
        />
      )}

      {addFor && (
        <AddHoldingModal
          portfolio={addFor}
          companies={companies}
          onClose={() => setAddFor(null)}
          onAdded={() => {
            setAddFor(null);
            void load();
            flash("Holding added — with its written thesis.");
          }}
        />
      )}

      {reviewFor && (
        <ThesisReviewModal
          holding={reviewFor}
          onClose={() => setReviewFor(null)}
          onSaved={() => {
            setReviewFor(null);
            void load();
            flash("Thesis review saved.");
          }}
        />
      )}

      {sellFor && (
        <SellDialog
          holding={sellFor}
          onClose={() => setSellFor(null)}
          onSold={(msg) => {
            setSellFor(null);
            void load();
            flash(msg);
          }}
        />
      )}

      {editFor && (
        <EditHoldingModal
          holding={editFor}
          onClose={() => setEditFor(null)}
          onSaved={() => {
            setEditFor(null);
            void load();
            flash("Holding updated.");
          }}
        />
      )}
    </div>
  );
}
