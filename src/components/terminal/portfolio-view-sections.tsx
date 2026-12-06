"use client";

import * as React from "react";
import type { ThesisReviewResult, ThesisFactor } from "@/lib/engine/types";
import { Badge } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtPct, fmtPrice } from "@/lib/format";
import { BookOpen, Loader2, X, ShieldCheck, Scale, PenLine, HandCoins, Layers } from "lucide-react";
import type {
  CompanyLite,
  HydratedHolding,
  HydratedPortfolio,
  PositionSizingResponse,
  SizingV2Row,
  SaleLedgerRow,
  JournalEntryRow,
  JournalResponse,
  SellPreview,
} from "./portfolio-view-types";
import {
  PORTFOLIO_TYPES,
  statusShort,
  STATUS_TONE,
  DIRECTION_TONE,
  sizingCapBadge,
  volTone,
  JOURNAL_ACTION_TONE,
  JOURNAL_GRADE_TONE,
  convictionStars,
  fmtInrCompact,
} from "./portfolio-view-helpers";

export function ThesisText({ thesis }: { thesis: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="mt-2 max-w-85">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="inline-flex items-center gap-1 text-13 text-teal-700 transition-colors hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
        aria-expanded={open}
      >
        <BookOpen className="h-3 w-3" /> {open ? "hide the reason" : "read the reason"}
      </button>
      {open && <p className="mt-1 rounded-md border border-term-border bg-term-inset p-2 text-13 leading-relaxed text-term-muted">{thesis}</p>}
    </div>
  );
}

export function PositionSizingCard({ portfolioId }: { portfolioId: string }) {
  const [data, setData] = React.useState<PositionSizingResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    fetch(`/api/position-sizing?portfolio=${encodeURIComponent(portfolioId)}`, { signal: ac.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((d: PositionSizingResponse) => {
        if (!ac.signal.aborted) {
          setData(d);
          setError(null);
        }
      })
      .catch((e) => {
        if (!ac.signal.aborted && (e as Error).name !== "AbortError") {
          setError((e as Error).message || "Position sizing unavailable");
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setLoading(false);
      });
    return () => ac.abort();
  }, [portfolioId]);

  const sizing = data?.sizing ?? null;

  const currentByTicker = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const c of data?.candidates ?? []) {
      if (c.currentWeightPct != null) m.set(c.ticker, c.currentWeightPct);
    }
    return m;
  }, [data]);

  const v2ByTicker = React.useMemo(() => {
    const m = new Map<string, SizingV2Row>();
    for (const r of data?.sizingV2?.rows ?? []) m.set(r.ticker, r);
    return m;
  }, [data]);
  const overlap = data?.sizingV2?.portfolioOverlap ?? null;

  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Scale className="h-4 w-4 self-center text-teal-600 dark:text-teal-400" aria-hidden />
        <h3 className="text-15 font-semibold text-term-fg">Position sizing — calmer stocks get more weight</h3>
        {sizing && (
          <span
            className={cn(
              "rounded-md border px-2 py-1 text-12 font-semibold",
              sizing.usable
                ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                : "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
            )}
            aria-label={sizing.usable ? "Sizing usable" : "Sizing not usable yet"}
          >
            {sizing.usable ? "Usable" : "Not enough history"}
          </span>
        )}
        <p className="w-full text-13 text-term-subtle sm:w-auto sm:flex-1">
          Every holding carries roughly equal risk — a decision aid, never auto-traded.
        </p>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-13 text-term-subtle">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Computing the weights from the stored price history…
        </div>
      ) : error && !data ? (
        <p className="text-13 leading-relaxed text-rose-700 dark:text-rose-300" role="alert">
          Position sizing unavailable ({error}). The holdings table above is unaffected.
        </p>
      ) : !sizing ? (
        <p className="text-13 text-term-subtle">{data?.note ?? "No candidates to size."}</p>
      ) : (
        <>
          {!sizing.usable && (
            <p className="mb-3 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-2 text-12 leading-snug text-amber-800 dark:text-amber-200">
              {data?.note}
            </p>
          )}

          {overlap?.exceeded && (
            <p className="mb-3 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-2 text-12 leading-snug text-rose-700 dark:text-rose-300" role="alert">
              <span className="font-semibold">Portfolio overlap:</span> {overlap.message}
            </p>
          )}
          {overlap && !overlap.exceeded && (
            <p className="mb-3 text-12 leading-snug text-term-faint" title={overlap.message}>
              Sector concentration check: {overlap.message}
            </p>
          )}

          {sizing.rows.length > 0 && (
            <div className="overflow-x-auto scrollbar">
              <table className="w-full min-w-170 text-left text-13" aria-label="Suggested position weights (calmer stocks get more)">
                <thead>
                  <tr className="border-b border-term-border text-12 text-term-faint">
                    <th className="py-3 pr-3 font-medium">Holding</th>
                    <th className="py-3 pr-3 text-right font-medium" title="Current allocation %">Current</th>
                    <th className="py-3 pr-3 text-right font-medium" title="Annualised volatility (σ) of the stock">Vol σ/yr</th>
                    <th className="py-3 pr-3 text-right font-medium" title="Raw weight before caps — inversely proportional to volatility">Raw 1/σ</th>
                    <th className="py-3 pr-3 text-right font-medium">Suggested</th>
                    <th className="py-3 pr-3 text-right font-medium" title="10-f: the conviction × uncertainty band — 8% × master-consensus conviction × (15 ÷ the prediction's band width), clamped 1–12%">Band (conviction × uncertainty)</th>
                    <th className="py-3 pr-3 text-right font-medium">Δ vs current</th>
                    <th className="py-3 font-medium">Cap</th>
                  </tr>
                </thead>
                <tbody>
                  {sizing.rows.map((r) => {
                    const cur = currentByTicker.get(r.ticker) ?? null;
                    const delta = cur != null ? r.suggestedWeightPct - cur : null;
                    const cap = sizingCapBadge(r.capped);
                    return (
                      <tr key={r.ticker} className="border-b border-term-border/40 align-top">
                        <td className="py-3 pr-3">
                          <span className="font-mono font-semibold text-term-fg">{r.ticker}</span>
                          {r.name ? <span className="ml-2 text-13 text-term-subtle">{r.name}</span> : null}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-term-muted">
                          {cur != null ? `${cur.toFixed(1)}%` : "—"}
                        </td>
                        <td className={cn("py-3 pr-3 text-right font-mono tabular-nums", volTone(r.annualVolPct))}>
                          {r.annualVolPct != null ? `${r.annualVolPct.toFixed(1)}%` : "—"}
                        </td>
                        <td className="py-3 pr-3 text-right font-mono tabular-nums text-term-subtle">{r.rawWeightPct.toFixed(1)}%</td>
                        <td className="py-3 pr-3 text-right font-mono text-13 font-bold tabular-nums text-term-fg">
                          {r.suggestedWeightPct.toFixed(1)}%
                        </td>
                        {(() => {
                          const v2 = v2ByTicker.get(r.ticker);
                          const band = v2?.suggestedBand ?? null;
                          return (
                            <td
                              className={cn(
                                "py-2 pr-3 text-right font-mono tabular-nums",
                                band ? "text-teal-700 dark:text-teal-300" : "text-term-faint",
                              )}
                              title={
                                band
                                  ? `${band.factors.join("\n")}${v2?.confidence ? `\nPrediction confidence ${v2.confidence} (informational)` : ""}`
                                  : "No stored analytics for this name yet — the conviction-based band needs the prediction path (it fills as research deepens)."
                              }
                            >
                              {band ? `${band.minPct.toFixed(1)}–${band.maxPct.toFixed(1)}%` : "—"}
                            </td>
                          );
                        })()}
                        <td
                          className={cn(
                            "py-2 pr-3 text-right font-mono font-semibold tabular-nums",
                            delta == null
                              ? "text-term-faint"
                              : delta > 0
                                ? "text-emerald-700 dark:text-emerald-300"
                                : delta < 0
                                  ? "text-rose-700 dark:text-rose-300"
                                  : "text-term-muted",
                          )}
                        >
                          {delta != null ? fmtPct(delta, 1, true) : "—"}
                        </td>
                        <td className="py-3">
                          {cap ? (
                            <span
                              className={cn("inline-block whitespace-nowrap rounded-md border px-2 py-1 text-12 font-semibold", cap.cls)}
                              title={cap.tip}
                            >
                              {cap.label}
                            </span>
                          ) : (
                            <span className="text-12 text-term-faint" title={r.notes.length ? `${r.notes.length} note(s) — ${r.notes.join(" ")}` : undefined}>
                              —
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {sizing.excluded.length > 0 && (
            <div className="mt-3">
              <p className="text-12 font-medium text-term-faint">Excluded by the engine</p>
              <ul className="mt-1 space-y-1">
                {sizing.excluded.map((x) => (
                  <li key={x.ticker} className="text-13 leading-snug text-term-faint">
                    <span className="font-mono font-semibold text-term-muted">{x.ticker}</span>
                    {x.name ? <span className="text-term-faint"> · {x.name}</span> : null} — {x.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-term-border pt-2 text-13">
            <span className="text-term-muted">
              Suggested sum <span className="font-semibold text-term-fg">{sizing.sumWeightPct.toFixed(1)}%</span>
            </span>
            <span className="text-term-muted">
              Cash remainder <span className="font-semibold text-term-fg">{Math.max(0, 100 - sizing.sumWeightPct).toFixed(1)}%</span>
            </span>
            <span className="text-term-faint" title="Cap-and-cut REMOVES weight instead of redistributing it — re-normalising would re-concentrate the portfolio and defeat the caps.">
              capped or cut weight stays as cash — never redistributed
            </span>
          </div>
          <p className="mt-2 text-12 leading-relaxed text-term-faint">{sizing.why}</p>
          {sizing.usable && data?.note && <p className="mt-1 text-12 leading-relaxed text-term-faint">{data.note}</p>}
          {data?.sizingV2?.note && <p className="mt-1 text-12 leading-relaxed text-term-faint">{data.sizingV2.note}</p>}
        </>
      )}
    </div>
  );
}

export function DecisionJournalCard({ companies, onSelect }: { companies: CompanyLite[]; onSelect: (id: string) => void }) {
  const [data, setData] = React.useState<JournalResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [gradingId, setGradingId] = React.useState<string | null>(null);
  const [gradePick, setGradePick] = React.useState<"RIGHT" | "WRONG" | "MIXED">("RIGHT");
  const [gradeNote, setGradeNote] = React.useState("");
  const [savingGrade, setSavingGrade] = React.useState(false);
  const [flash, setFlash] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/decision-journal");
      const d = (await res.json()) as JournalResponse;
      if (!res.ok) throw new Error(d?.error ?? `HTTP ${res.status}`);
      setData(d);
      setError(null);
    } catch (e) {
      setError((e as Error).message || "Decision journal unavailable");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 3200);
    return () => clearTimeout(t);
  }, [flash]);

  const submitGrade = async (entry: JournalEntryRow) => {
    if (savingGrade) return;
    setSavingGrade(true);
    try {
      const res = await fetch("/api/decision-journal", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: entry.id, outcomeGrade: gradePick, outcomeNote: gradeNote.trim() || undefined }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d?.error ?? `HTTP ${res.status}`);
      setGradingId(null);
      setGradeNote("");
      setFlash(`${entry.ticker} ${entry.action} graded ${gradePick} — your grade, your record.`);
      await load();
    } catch (e) {
      setFlash(`Could not grade the decision — ${(e as Error).message}.`);
    } finally {
      setSavingGrade(false);
    }
  };

  const companyByTicker = React.useMemo(() => new Map(companies.map((c) => [c.ticker, c])), [companies]);
  const entries = data?.entries ?? [];
  const counts = data?.counts;

  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <BookOpen className="h-4 w-4 self-center text-teal-600 dark:text-teal-400" aria-hidden />
        <h3 className="text-15 font-semibold text-term-fg">Decision journal — what you decided, and why</h3>
        {counts && counts.total > 0 && (
          <span className="rounded-md border border-term-border bg-term-faint px-2 py-1 font-mono text-12 text-term-muted">
            {counts.total} logged · {counts.right} right · {counts.wrong} wrong · {counts.mixed} mixed · {counts.pending} pending
            {counts.reviewDue > 0 ? ` · ${counts.reviewDue} review due` : ""}
          </span>
        )}
        <p className="w-full text-13 text-term-subtle sm:w-auto sm:flex-1">
          Every entry carries the written thesis and what the machine said that day — you grade the decision; the
          machine only reminds.
        </p>
      </div>

      {flash && (
        <p className="mb-2 rounded-md border border-teal-500/40 bg-teal-500/10 px-3 py-2 text-xs text-teal-700 dark:text-teal-300" role="status">
          {flash}
        </p>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-13 text-term-subtle">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading the journal…
        </div>
      ) : error && !data ? (
        <p className="text-13 leading-relaxed text-rose-700 dark:text-rose-300" role="alert">
          Decision journal unavailable ({error}).
        </p>
      ) : entries.length === 0 ? (
        <p className="text-13 leading-relaxed text-term-subtle">{data?.note}</p>
      ) : (
        <div className="space-y-2">
          {entries.map((e) => {
            const company = companyByTicker.get(e.ticker);
            return (
              <div key={e.id} className="rounded-md border border-term-border bg-term-faint/30 px-3 py-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className={cn("rounded-md border px-2 py-1 text-12 font-bold", JOURNAL_ACTION_TONE[e.action] ?? JOURNAL_ACTION_TONE.PENDING)}>
                    {e.action}
                  </span>
                  {company ? (
                    <button
                      type="button"
                      onClick={() => onSelect(company.id)}
                      className="font-mono text-13 font-semibold text-term-fg transition-colors hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                    >
                      {e.ticker}
                    </button>
                  ) : (
                    <span className="font-mono text-13 font-semibold text-term-fg">{e.ticker}</span>
                  )}
                  <span className="font-mono text-12 text-term-faint">{e.dateKey}</span>
                  <span className="font-mono text-12 text-amber-500" title={`Conviction ${e.conviction}/5`}>
                    {convictionStars(e.conviction)}
                  </span>
                  {(e.qty != null || e.price != null) && (
                    <span className="font-mono text-12 text-term-faint">
                      {e.qty != null ? `${e.qty} sh` : ""}
                      {e.qty != null && e.price != null ? " @ " : ""}
                      {e.price != null ? `₹${e.price}` : ""}
                    </span>
                  )}
                  <span className="ml-auto flex items-center gap-2">
                    {e.realizedPct != null && (
                      <span
                        className={cn("font-mono text-12 font-semibold", e.realizedPct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}
                        title={e.realizedNote ?? "the tape since the decision"}
                      >
                        {e.realizedPct >= 0 ? "+" : ""}{e.realizedPct.toFixed(1)}% since
                      </span>
                    )}
                    <span className={cn("rounded-md border px-2 py-1 text-12 font-bold", JOURNAL_GRADE_TONE[e.outcomeGrade] ?? JOURNAL_GRADE_TONE.PENDING)}>
                      {e.outcomeGrade}
                    </span>
                    {e.reviewHint && (
                      <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-12 font-semibold text-amber-700 dark:text-amber-300" title="The 12-month window has matured — the machine's reminder to grade this decision yourself.">
                        PENDING REVIEW
                      </span>
                    )}
                  </span>
                </div>

                <p className="mt-1 text-13 leading-relaxed text-term-muted" title={e.thesisNote}>
                  {e.thesisNote.length > 220 ? `${e.thesisNote.slice(0, 220)}…` : e.thesisNote}
                </p>

                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-12 text-term-faint">
                  {e.predictionDateKey ? (
                    <span title={`The machine's stored ${e.predictionMethod} call the decision was linked to`}>
                      machine {e.predictionDateKey}:{" "}
                      <span className="font-mono font-semibold text-term-muted">
                        {e.predictionBasePct != null ? `${e.predictionBasePct >= 0 ? "+" : ""}${e.predictionBasePct.toFixed(1)}%` : "—"}
                        {e.predictionConfidence ? ` · ${e.predictionConfidence}` : ""}
                      </span>
                    </span>
                  ) : (
                    <span title="No stored prediction within the 7-day window before this decision">no linked prediction</span>
                  )}
                  {e.reviewedAt && <span title={`Graded ${new Date(e.reviewedAt).toLocaleDateString("en-IN")}`}>reviewed {new Date(e.reviewedAt).toLocaleDateString("en-IN")}</span>}
                  {e.outcomeNote && <span title={e.outcomeNote}>note: {e.outcomeNote.length > 80 ? `${e.outcomeNote.slice(0, 80)}…` : e.outcomeNote}</span>}
                </div>

                {e.suggested && (
                  <p className="mt-2 text-12 italic leading-relaxed text-term-faint" title={e.suggested.reason}>
                    The tape says {e.suggested.grade} — {e.suggested.reason}
                  </p>
                )}

                {e.outcomeGrade === "PENDING" && gradingId !== e.id && (
                  <button
                    type="button"
                    onClick={() => {
                      setGradingId(e.id);
                      setGradePick("RIGHT");
                      setGradeNote("");
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-md border border-term-border-strong px-2 py-1 text-12 font-medium text-term-muted transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
                  >
                    <PenLine className="h-3 w-3" aria-hidden /> Grade this decision
                  </button>
                )}

                {e.outcomeGrade === "PENDING" && gradingId === e.id && (
                  <div className="mt-2 rounded-md border border-term-border bg-term-surface px-3 py-2">
                    <p className="text-12 font-semibold text-term-subtle">
                      Your grade — the decision, not the model {e.suggested ? "(the tape's read is quoted above)" : ""}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {(["RIGHT", "WRONG", "MIXED"] as const).map((g) => (
                        <button
                          key={g}
                          type="button"
                          onClick={() => setGradePick(g)}
                          aria-pressed={gradePick === g}
                          className={cn(
                            "rounded-md border px-2 py-1 text-12 font-bold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                            gradePick === g ? JOURNAL_GRADE_TONE[g] : "border-term-border-strong text-term-muted hover:text-term-fg",
                          )}
                        >
                          {g}
                        </button>
                      ))}
                    </div>
                    <textarea
                      value={gradeNote}
                      onChange={(ev) => setGradeNote(ev.target.value)}
                      rows={2}
                      placeholder="Optional — what actually happened vs the thesis (kept with the grade, for the future you)."
                      className="mt-2 w-full rounded-md border border-input bg-term-bg px-2 py-2 text-13 leading-relaxed text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    />
                    <div className="mt-2 flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setGradingId(null)}
                        className="rounded-md border border-term-border px-2 py-1 text-12 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => void submitGrade(e)}
                        disabled={savingGrade}
                        className="inline-flex items-center gap-1 rounded-md border border-teal-600/50 bg-teal-500/15 px-3 py-1 text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                      >
                        {savingGrade && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />} Save grade
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
          <p className="text-12 leading-relaxed text-term-faint">
            Grades measure the DECISION (your action vs the realized move), never the model — an ADD inside the ±5% band
            is honestly MIXED, a resize is not a directional call. {data?.note}
          </p>
        </div>
      )}
    </div>
  );
}

function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-term-bg/80 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label={title}>
      <div className={cn("my-8 w-full rounded-lg border border-term-border-strong bg-term-surface shadow-2xl", wide ? "max-w-3xl" : "max-w-lg")}>
        <div className="flex items-center justify-between border-b border-term-border px-4 py-3">
          <h3 className="text-sm font-semibold text-term-fg">{title}</h3>
          <button type="button" onClick={onClose} aria-label="Close dialog" className="rounded-md p-1 text-term-faint transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function CreatePortfolioModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const [name, setName] = React.useState("");
  const [type, setType] = React.useState("coffee-can");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/portfolios", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), type, note: note.trim() || undefined }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "failed");
      onCreated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Create failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Create portfolio" onClose={onClose}>
      <div className="space-y-3">
        <label className="block">
          <span className="mb-1 block text-13 font-medium text-term-faint">Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Core Saurabh Mukherjea 2024"
            maxLength={80}
            className="h-9 w-full rounded-md border border-input bg-term-bg px-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>
        <div>
          <span className="mb-1 block text-13 font-medium text-term-faint">Type</span>
          <div className="grid grid-cols-2 gap-3">
            {PORTFOLIO_TYPES.map((t) => (
              <button
                key={t.v}
                type="button"
                onClick={() => setType(t.v)}
                aria-pressed={type === t.v}
                className={cn(
                  "rounded-md border px-3 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  type === t.v ? "border-teal-500/40 bg-teal-500/15" : "border-term-border-strong hover:border-term-border-strong"
                )}
              >
                <div className={cn("text-13 font-semibold", type === t.v ? "text-teal-700 dark:text-teal-300" : "text-term-muted")}>{t.label}</div>
                <div className="mt-1 text-13 leading-snug text-term-faint">{t.desc}</div>
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="mb-1 block text-13 font-medium text-term-faint">Mandate / discipline note (optional)</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Write the rules you will hold yourself to…"
            className="w-full rounded-md border border-input bg-term-bg p-2 text-13 leading-relaxed text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        </label>
        {err && <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-term-border-strong px-3 py-2 text-xs text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">Cancel</button>
          <button
            type="button"
            onClick={() => void submit()}
            disabled={busy || !name.trim()}
            className="inline-flex items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/15 px-3 py-2 text-xs font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
          >
            {busy && <Loader2 className="h-3 w-3 animate-spin" />} Create
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function AddHoldingModal({
  portfolio,
  companies,
  onClose,
  onAdded,
}: {
  portfolio: HydratedPortfolio;
  companies: CompanyLite[];
  onClose: () => void;
  onAdded: () => void;
}) {
  const [companyId, setCompanyId] = React.useState("");
  const [allocation, setAllocation] = React.useState("10");
  const [price, setPrice] = React.useState("");
  const [date, setDate] = React.useState("");
  const [quantity, setQuantity] = React.useState("");
  const [thesis, setThesis] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const selected = companies.find((c) => c.id === companyId);

  React.useEffect(() => {
    setPrice(selected?.price != null && Number.isFinite(selected.price) ? String(Math.round(selected.price)) : "");
  }, [companyId]);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/portfolios/${portfolio.id}/holdings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyId,
          allocationPct: Number(allocation),
          purchasePrice: Number(price),
          purchaseDate: date || null,
          quantity: quantity ? Number(quantity) : null,
          thesis,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "failed");
      onAdded();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Add failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Add holding — ${portfolio.name}`} onClose={onClose} wide>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-13 font-medium text-term-faint">Company</span>
          <select
            value={companyId}
            onChange={(e) => setCompanyId(e.target.value)}
            className="h-9 w-full rounded-md border border-input bg-term-bg px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <option value="">Select a company…</option>
            {companies.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} {c.price !== null ? `· ₹${c.price.toFixed(0)}` : ""}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-13 font-medium text-term-faint">Target allocation (%)</span>
          <input value={allocation} onChange={(e) => setAllocation(e.target.value)} type="number" step="0.5" className="h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
        </label>
        <label className="block">
          <span className="mb-1 block text-13 font-medium text-term-faint">Purchase price (₹/share)</span>
          <input value={price} onChange={(e) => setPrice(e.target.value)} type="number" step="0.5" className="h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
        </label>
        <label className="block">
          <span className="mb-1 block text-13 font-medium text-term-faint">Purchase date</span>
          <input value={date} onChange={(e) => setDate(e.target.value)} type="date" className="h-9 w-full rounded-md border border-input bg-term-bg px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
        </label>
        <label className="block">
          <span className="mb-1 block text-13 font-medium text-term-faint">Quantity (optional)</span>
          <input value={quantity} onChange={(e) => setQuantity(e.target.value)} type="number" step="1" className="h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
        </label>
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-13 font-medium text-term-faint">
            Your reason for buying (required — no reason, no holding)
          </span>
          <textarea
            value={thesis}
            onChange={(e) => setThesis(e.target.value)}
            rows={4}
            maxLength={2000}
            placeholder="Why does this business compound? What are you paying for? What would break the thesis? Write it now — future-you will read it each year."
            className="w-full rounded-md border border-input bg-term-bg p-2 text-13 leading-relaxed text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          />
          <span className="mt-1 block text-12 text-term-faint">{thesis.trim().length} characters (minimum 20)</span>
        </label>
      </div>
      {err && <p className="mt-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">{err}</p>}
      <div className="mt-3 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-md border border-term-border-strong px-3 py-2 text-xs text-term-subtle hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">Cancel</button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={busy || !companyId || thesis.trim().length < 20 || !Number(allocation) || !Number(price)}
          className="inline-flex items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/15 px-3 py-2 text-xs font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
        >
          {busy && <Loader2 className="h-3 w-3 animate-spin" />} Add holding
        </button>
      </div>
    </Modal>
  );
}

export function ThesisReviewModal({
  holding,
  onClose,
  onSaved,
}: {
  holding: HydratedHolding;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [review, setReview] = React.useState<ThesisReviewResult | null>(null);
  const [notes, setNotes] = React.useState("");
  const [history, setHistory] = React.useState<{ id: string; date: string; status: string; notes: string | null }[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [revRes, histRes] = await Promise.all([
          fetch(`/api/holdings/${holding.id}/thesis-review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ save: false }) }),
          fetch(`/api/holdings/${holding.id}/thesis-review`),
        ]);
        const rev = await revRes.json();
        const hist = await histRes.json();
        if (cancelled) return;
        if (!revRes.ok) throw new Error(rev?.error ?? "failed");
        setReview(rev as ThesisReviewResult);
        setHistory(hist.reviews ?? []);
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : "Review failed");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [holding.id]);

  const save = async () => {
    setSaving(true);
    setErr(null);
    try {
      const res = await fetch(`/api/holdings/${holding.id}/thesis-review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: notes.trim() || null, save: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "failed");
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
      setSaving(false);
    }
  };

  return (
    <Modal title={`Annual thesis review — ${holding.name}`} onClose={onClose} wide>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-10 text-13 text-term-faint">
          <Loader2 className="h-4 w-4 animate-spin text-teal-700 dark:text-teal-300" /> Reviewing the fundamentals — price excluded by design…
        </div>
      ) : err && !review ? (
        <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300" role="alert">{err}</p>
      ) : review ? (
        <div className="space-y-4">
          <div className={cn("rounded-md border px-3 py-3", STATUS_TONE[review.status] ?? "")}>
            <p className="text-14 font-bold">{review.status}</p>
            <p className="mt-1 text-13 leading-relaxed opacity-90">{review.summary}</p>
          </div>

          <p className="flex items-start gap-2 rounded-md border border-term-border bg-term-inset p-3 text-12 leading-relaxed text-term-subtle">
            <ShieldCheck className="mt-1 h-4 w-4 shrink-0 text-teal-700 dark:text-teal-500" />
            {review.priceNote}
          </p>

          <div>
            <p className="mb-2 text-13 font-semibold text-term-faint">The ten fundamental checks</p>
            <div className="max-h-80 overflow-y-auto rounded-md border border-term-border">
              <table className="w-full text-13">
                <tbody>
                  {review.factors.map((f: ThesisFactor, i) => {
                    const tone = DIRECTION_TONE[f.direction] ?? DIRECTION_TONE.unavailable;
                    return (
                      <tr key={i} className="border-t border-term-border/60 first:border-t-0 align-top">
                        <td className="w-40 px-3 py-3">
                          <div className="flex items-center gap-2">
                            <span className={cn("h-2 w-2 shrink-0 rounded-full", tone.dot)} />
                            <span className="text-term-muted">{f.label}</span>
                          </div>
                        </td>
                        <td className="w-44 px-3 py-3 font-mono text-13 tabular-nums text-term-subtle">{f.value}</td>
                        <td className={cn("w-24 px-3 py-3 text-13 font-semibold", tone.text)}>{f.direction}</td>
                        <td className="px-3 py-3 text-13 leading-relaxed text-term-subtle">{f.why}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-13 text-term-faint">
              {review.strengthened} strengthened · {review.weakened} weakened · {review.broken} broken
            </p>
          </div>

          <div className="rounded-md border border-term-border bg-term-bg/50 p-3">
            <p className="text-13 font-semibold text-term-faint">Your original reason for buying</p>
            <p className="mt-1 text-13 leading-relaxed text-term-muted">{holding.thesis}</p>
          </div>

          <label className="block">
            <span className="mb-1 block text-13 font-medium text-term-faint">
              Your notes from this year&apos;s annual-report read (saved with the review)
            </span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="What did you verify in the annual report? What changed? What would make you sell (consciously, not from fear)?"
              className="w-full rounded-md border border-input bg-term-bg p-2 text-13 leading-relaxed text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>

          {history.length > 0 && (
            <div>
              <p className="mb-1 text-13 font-semibold text-term-faint">Review history</p>
              <ul className="space-y-1">
                {history.slice(0, 5).map((r) => (
                  <li key={r.id} className="flex items-center gap-2 text-13 text-term-subtle">
                    <span className="font-mono text-term-faint">{r.date.slice(0, 10)}</span>
                    <span className={cn("rounded-md border px-2 py-1 text-12", STATUS_TONE[r.status] ?? "")}>{statusShort(r.status)}</span>
                    {r.notes && <span className="truncate text-term-faint">{r.notes.slice(0, 80)}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {err && <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">{err}</p>}

          <div className="flex items-center justify-between gap-2">
            <p className="text-13 leading-relaxed text-term-faint">
              Saving records this review with today&apos;s date — the annual discipline is writing it down BEFORE price moves
              bias memory.
            </p>
            <div className="flex shrink-0 gap-2">
              <button type="button" onClick={onClose} className="rounded-md border border-term-border-strong px-3 py-2 text-xs text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">Close</button>
              <button
                type="button"
                onClick={() => void save()}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/15 px-3 py-2 text-xs font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
              >
                {saving && <Loader2 className="h-3 w-3 animate-spin" />} Save review
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function SellDialog({ holding, onClose, onSold }: { holding: HydratedHolding; onClose: () => void; onSold: (msg: string) => void }) {
  const [qty, setQty] = React.useState(holding.quantity != null ? String(holding.quantity) : "");
  const [price, setPrice] = React.useState(holding.currentPrice != null ? String(Math.round(holding.currentPrice * 100) / 100) : "");
  const [fees, setFees] = React.useState("0");
  const [dateKey, setDateKey] = React.useState(new Date().toISOString().slice(0, 10));
  const [preview, setPreview] = React.useState<SellPreview | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  React.useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    fetch(`/api/holdings/${holding.id}/sell`, { signal: ac.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : r.json().then((b: { error?: string }) => Promise.reject(new Error(b.error ?? `HTTP ${r.status}`)))))
      .then((d: SellPreview) => setPreview(d))
      .catch((e) => {
        if ((e as Error).name !== "AbortError") setErr(e instanceof Error ? e.message : "preview failed");
      })
      .finally(() => setLoading(false));
    return () => ac.abort();
  }, [holding.id]);

  const previewUrl = React.useMemo(() => {
    const q = Number(qty);
    const p = Number(price);
    if (!(q > 0) || !(p > 0)) return null;
    const f = Number(fees);
    return `/api/holdings/${holding.id}/sell?qty=${q}&price=${p}${Number.isFinite(f) && f > 0 ? `&feesInr=${f}` : ""}&dateKey=${encodeURIComponent(dateKey)}`;
  }, [holding.id, qty, price, fees, dateKey]);

  const [fifo, setFifo] = React.useState<SellPreview["preview"]>(null);
  React.useEffect(() => {
    if (!previewUrl) {
      setFifo(null);
      return;
    }
    const ac = new AbortController();
    const t = setTimeout(() => {
      fetch(previewUrl, { signal: ac.signal, cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((d: SellPreview) => setFifo(d.preview))
        .catch(() => {});
    }, 220);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [previewUrl]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/holdings/${holding.id}/sell`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ qty: Number(qty), price: Number(price), feesInr: Number(fees) || 0, dateKey }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error ?? "failed");
      onSold(
        `Sale recorded — ${d.soldQty} sh @ ₹${d.price?.toFixed?.(2) ?? Number(price).toFixed(2)} · realized ${fmtInrCompact(d.realizedPnlRupees)} net of fees (STCG ${fmtInrCompact(d.byTax?.STCG)} · LTCG ${fmtInrCompact(d.byTax?.LTCG)})${d.archived ? " · holding archived (fully sold)" : ""}. Your record, not the tool's decision.`
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not record the sale");
    } finally {
      setBusy(false);
    }
  };

  const qtyNum = Number(qty);
  const overQty = preview != null && qtyNum > preview.openQty + 1e-9;

  return (
    <Modal title={`Record sale — ${holding.ticker}`} onClose={onClose} wide>
      {loading ? (
        <div className="flex items-center justify-center gap-2 py-8 text-13 text-term-faint">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading the lot ledger…
        </div>
      ) : err && preview == null ? (
        <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">{err}</p>
      ) : preview ? (
        <div className="space-y-4">
          <p className="text-13 leading-relaxed text-term-faint">
            Your manual record of a decision you already made — the tool never sells (Rule 9). FIFO is the stated method;
            the preview below is the exact fragment set the record will write.
          </p>

          <div>
            <p className="mb-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">Open lots (FIFO order) — {preview.openQty} shares</p>
            {preview.lots.length === 0 ? (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-13 leading-relaxed text-amber-700 dark:text-amber-300">
                No lot rows yet — this is a pre-ledger holding. The first recorded sale will create ONE backfill lot
                {preview.backfillPlan ? ` (${preview.backfillPlan.qty} sh @ ${fmtPrice(preview.backfillPlan.price)}, ${preview.backfillPlan.dateKey})` : ""} and FIFO from it.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-md border border-term-border">
                <table className="w-full text-13">
                  <thead className="bg-term-inset/40 text-left text-11 uppercase tracking-wider text-term-faint">
                    <tr>
                      <th className="px-3 py-3 font-medium">Purchased</th>
                      <th className="px-3 py-3 text-right font-medium">Qty</th>
                      <th className="px-3 py-3 text-right font-medium">Cost ₹</th>
                      <th className="px-3 py-3 text-right font-medium">Buy fees ₹</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.lots.map((l) => (
                      <tr key={l.id} className="border-t border-term-border/50">
                        <td className="px-3 py-3 font-mono text-term-faint">{l.dateKey}</td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-term-fg">{l.qty}</td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{fmtPrice(l.price)}</td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-term-faint">{l.feesInr > 0 ? l.feesInr.toLocaleString("en-IN") : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block">
              <span className="mb-1 block text-13 font-medium text-term-faint">Quantity (shares)</span>
              <input type="number" inputMode="decimal" min="0" step="any" value={qty} onChange={(e) => setQty(e.target.value)} aria-label="Quantity of shares sold"
                className={cn("h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 tabular-nums text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50", overQty && "border-rose-500/60")} />
              {overQty && <span className="mt-1 block text-12 text-rose-700 dark:text-rose-300">More than the {preview.openQty} open in the ledger</span>}
            </label>
            <label className="block">
              <span className="mb-1 block text-13 font-medium text-term-faint">Sale price ₹/share</span>
              <input type="number" inputMode="decimal" min="0" step="any" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Sale price per share"
                className="h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 tabular-nums text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
              {preview.currentPrice != null && <span className="mt-1 block text-12 text-term-faint">last stored price {fmtPrice(preview.currentPrice)}</span>}
            </label>
            <label className="block">
              <span className="mb-1 block text-13 font-medium text-term-faint">Sell fees ₹ (actual)</span>
              <input type="number" inputMode="decimal" min="0" step="any" value={fees} onChange={(e) => setFees(e.target.value)} aria-label="Sell-side fees actually paid in rupees"
                className="h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 tabular-nums text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
              <span className="mt-1 block text-12 text-term-faint">brokerage + taxes actually paid — never invented</span>
            </label>
            <label className="block">
              <span className="mb-1 block text-13 font-medium text-term-faint">Sale date</span>
              <input type="date" value={dateKey} onChange={(e) => setDateKey(e.target.value)} aria-label="Sale date"
                className="h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
            </label>
          </div>

          <div className="rounded-lg border border-term-border bg-term-inset/30 p-3">
            <p className="mb-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">FIFO preview — exactly what will be recorded</p>
            {fifo == null ? (
              <p className="text-13 text-term-faint">Enter a quantity and price — the fragment preview computes live (nothing is written yet).</p>
            ) : fifo.unmetQty > 0 ? (
              <p className="text-13 text-rose-700 dark:text-rose-300">The open lots cannot cover this quantity — reduce it to {preview.openQty} or fewer.</p>
            ) : (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="rounded-md border border-term-border/60 bg-term-surface px-3 py-2">
                    <p className="text-11 uppercase tracking-wider text-term-faint">Proceeds (gross)</p>
                    <p className="font-mono text-14 font-semibold text-term-fg">{fmtInrCompact(fifo.proceedsRupees)}</p>
                  </div>
                  <div className="rounded-md border border-term-border/60 bg-term-surface px-3 py-2">
                    <p className="text-11 uppercase tracking-wider text-term-faint">Fees</p>
                    <p className="font-mono text-14 font-semibold text-term-fg">{fmtInrCompact(fifo.totalFeesRupees)}</p>
                  </div>
                  <div className="rounded-md border border-term-border/60 bg-term-surface px-3 py-2">
                    <p className="text-11 uppercase tracking-wider text-term-faint">Realized (net)</p>
                    <p className={cn("font-mono text-14 font-semibold", fifo.realizedPnlRupees >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>{fmtInrCompact(fifo.realizedPnlRupees)}</p>
                  </div>
                  <div className="rounded-md border border-term-border/60 bg-term-surface px-3 py-2">
                    <p className="text-11 uppercase tracking-wider text-term-faint">Tax split</p>
                    <p className="font-mono text-13 font-semibold text-term-fg">STCG {fmtInrCompact(fifo.byTax.STCG)} · LTCG {fmtInrCompact(fifo.byTax.LTCG)}</p>
                  </div>
                </div>
                <ul className="space-y-1 text-12 leading-relaxed text-term-muted">
                  {fifo.fragments.map((f, i) => (
                    <li key={`${f.lotId}-${i}`} className="font-mono">
                      · {f.qty} sh from {f.purchaseDateKey} @ {fmtPrice(f.costPrice)} → {f.taxLabel} {fmtInrCompact(f.realizedPnlRupees)}
                      <span className="text-term-faint"> (fee share {fmtInrCompact(f.feeShareRupees)})</span>
                    </li>
                  ))}
                </ul>
                {preview.realizedFY != null && preview.realizedFY.salesCount > 0 && (
                  <p className="text-12 text-term-faint">
                    Context: {preview.realizedFY.fyLabel} realized to date {fmtInrCompact(preview.realizedFY.realizedTotalRupees)} over {preview.realizedFY.salesCount} sale(s) —
                    loss set-off is NOT modeled (stated conservative).
                  </p>
                )}
              </div>
            )}
          </div>

          {err && <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">{err}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="max-w-md text-12 leading-snug text-term-faint">
              A fully-sold holding is archived, never erased — its lots and sale records stay forever. Tax labels use the
              ONE tax table&apos;s listed-equity holding-period rule.
            </p>
            <div className="flex items-center gap-2">
              <button type="button" onClick={onClose} className="h-9 rounded-md border border-term-border-strong px-3 text-13 text-term-muted transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">Cancel</button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={busy || fifo == null || fifo.unmetQty > 0 || overQty}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/15 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
              >
                {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <HandCoins className="h-4 w-4" aria-hidden />}
                Record the sale
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}

export function EditHoldingModal({ holding, onClose, onSaved }: { holding: HydratedHolding; onClose: () => void; onSaved: () => void }) {
  const [allocation, setAllocation] = React.useState(String(holding.allocationPct));
  const [price, setPrice] = React.useState(String(holding.purchasePrice));
  const [date, setDate] = React.useState(holding.purchaseDate ?? "");
  const [quantity, setQuantity] = React.useState(holding.quantity != null ? String(holding.quantity) : "");
  const [thesis, setThesis] = React.useState(holding.thesis);
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/holdings/${holding.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          allocationPct: Number(allocation),
          purchasePrice: Number(price),
          purchaseDate: date || null,
          quantity: quantity === "" ? null : Number(quantity),
          thesis,
        }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.error ?? "failed");
      onSaved();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Edit failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={`Edit holding — ${holding.ticker}`} onClose={onClose}>
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-13 font-medium text-term-faint">Allocation %</span>
            <input type="number" inputMode="decimal" min="0" max="100" step="any" value={allocation} onChange={(e) => setAllocation(e.target.value)} aria-label="Target allocation percentage"
              className="h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 tabular-nums text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
          </label>
          <label className="block">
            <span className="mb-1 block text-13 font-medium text-term-faint">Avg cost ₹/share</span>
            <input type="number" inputMode="decimal" min="0" step="any" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Average purchase price per share"
              className="h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 tabular-nums text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
          </label>
          <label className="block">
            <span className="mb-1 block text-13 font-medium text-term-faint">Quantity (shares)</span>
            <input type="number" inputMode="decimal" min="0" step="any" value={quantity} onChange={(e) => setQuantity(e.target.value)} aria-label="Shares held"
              className="h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 tabular-nums text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
            <span className="mt-1 block text-12 text-term-faint">empty = not recorded (value stays honest-null)</span>
          </label>
          <label className="block">
            <span className="mb-1 block text-13 font-medium text-term-faint">Purchase date</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Purchase date"
              className="h-9 w-full rounded-md border border-input bg-term-bg px-2 font-mono text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
          </label>
        </div>
        <label className="block">
          <span className="mb-1 block text-13 font-medium text-term-faint">The written thesis (why you hold)</span>
          <textarea value={thesis} onChange={(e) => setThesis(e.target.value)} rows={4} aria-label="Investment thesis"
            className="w-full rounded-md border border-input bg-term-bg px-2 py-2 text-13 leading-relaxed text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
        </label>
        {err && <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-md border border-term-border-strong px-3 text-13 text-term-muted hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">Cancel</button>
          <button type="button" onClick={() => void submit()} disabled={busy}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-500/40 bg-teal-500/15 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <PenLine className="h-4 w-4" aria-hidden />} Save changes
          </button>
        </div>
        <p className="text-12 leading-snug text-term-faint">
          Note: editing the average cost rewrites the summary row, not the lot ledger — lots carry the per-purchase truth.
          Record sales through the ledger to keep realized P&L exact.
        </p>
      </div>
    </Modal>
  );
}

export function SalesLedgerSection({ rows }: { rows: SaleLedgerRow[] }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="rounded-lg border border-term-border bg-term-surface">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50">
        <span className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
          <span className="text-14 font-semibold text-term-fg">Transaction history — the sale ledger</span>
          {rows.length > 0 && <Badge className="font-mono text-12">{rows.length} recorded</Badge>}
        </span>
        <span className="text-12 text-term-faint">{open ? "hide" : `show${rows.length === 0 ? " (empty)" : ""}`}</span>
      </button>
      {open && (
        <div className="border-t border-term-border p-3">
          {rows.length === 0 ? (
            <p className="text-13 leading-relaxed text-term-faint">
              No sales recorded yet — the ledger fills as you record sales (FIFO, realized P&L net of fees, STCG/LTCG by the
              ONE tax table). Nothing here is ever fabricated or back-guessed.
            </p>
          ) : (
            <div className="max-h-80 overflow-auto scrollbar">
              <table className="w-full min-w-160 text-13">
                <thead className="sticky top-0 bg-term-surface text-left text-11 uppercase tracking-wider text-term-faint">
                  <tr>
                    <th className="px-3 py-3 font-medium">Date</th>
                    <th className="px-3 py-3 font-medium">Company</th>
                    <th className="px-3 py-3 font-medium">Portfolio</th>
                    <th className="px-3 py-3 text-right font-medium">Qty</th>
                    <th className="px-3 py-3 text-right font-medium">Price ₹</th>
                    <th className="px-3 py-3 text-right font-medium">Fees ₹</th>
                    <th className="px-3 py-3 text-right font-medium">Realized</th>
                    <th className="px-3 py-3 text-right font-medium">Tax</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.id} className="border-t border-term-border/50">
                      <td className="px-3 py-3 font-mono text-term-faint">{s.dateKey}</td>
                      <td className="px-3 py-3"><span className="font-mono font-semibold text-term-fg">{s.ticker}</span> <span className="text-term-faint">{s.name}</span></td>
                      <td className="px-3 py-3 text-term-faint">{s.portfolioName}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{s.qty}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-term-muted">{fmtPrice(s.price)}</td>
                      <td className="px-3 py-3 text-right font-mono tabular-nums text-term-faint">{s.feesInr > 0 ? s.feesInr.toLocaleString("en-IN") : "—"}</td>
                      <td className={cn("px-3 py-3 text-right font-mono tabular-nums font-semibold", s.realizedPnlInr >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>{fmtInrCompact(s.realizedPnlInr)}</td>
                      <td className="px-3 py-3 text-right">
                        <Badge className={s.taxLabel === "LTCG" ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"}>{s.taxLabel}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function SleeveSummaryCard() {
  interface SurvivalAllocLite {
    allocation: {
      usable: boolean;
      reason: string | null;
      sleeveProxyNote?: string;
      rows: Array<{ ticker: string; sleeve: "CORE" | "SATELLITE"; currentPct: number | null; unifiedBandPct: number | null; rebalanceDeltaRupees: number | null; flags: string[] }>;
      notes?: string[];
    } | null;
  }
  const [data, setData] = React.useState<SurvivalAllocLite["allocation"]>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    const ac = new AbortController();
    fetch("/api/survival", { signal: ac.signal, cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: SurvivalAllocLite) => setData(d.allocation ?? null))
      .catch(() => setError("The survival allocation read is unavailable right now — the sleeve summary abstains (nothing guessed)."));
    return () => ac.abort();
  }, []);

  const sleeves = React.useMemo(() => {
    if (!data?.usable || data.rows.length === 0) return null;
    const agg = new Map<string, { names: number; currentPct: number; bandPct: number; deltaRupees: number }>();
    for (const r of data.rows) {
      const cur = agg.get(r.sleeve) ?? { names: 0, currentPct: 0, bandPct: 0, deltaRupees: 0 };
      cur.names += 1;
      cur.currentPct += r.currentPct ?? 0;
      if (r.unifiedBandPct != null) cur.bandPct += r.unifiedBandPct;
      cur.deltaRupees += r.rebalanceDeltaRupees ?? 0;
      agg.set(r.sleeve, cur);
    }
    return [...agg.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  }, [data]);

  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-4">
      <h3 className="flex items-center gap-2 text-14 font-semibold text-term-fg">
        <Scale className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Strategy sleeves — CORE vs SATELLITE
      </h3>
      <p className="mb-2 text-12 text-term-faint">
        the survival engine&apos;s unified allocation, aggregated by sleeve (a stated proxy: at/below the universe-median 90-day vol = CORE)
      </p>
      {error ? (
        <p className="text-13 text-term-faint">{error}</p>
      ) : sleeves == null ? (
        <p className="text-13 leading-relaxed text-term-faint">
          {data?.reason ?? "No valued holdings to allocate yet — add holdings and the sleeve view computes."}
        </p>
      ) : (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            {sleeves.map(([name, s]) => (
              <div key={name} className="rounded-md border border-term-border/60 bg-term-inset/30 px-3 py-3">
                <div className="flex items-baseline justify-between">
                  <span className={cn("font-mono text-13 font-bold", name === "CORE" ? "text-teal-700 dark:text-teal-300" : "text-amber-700 dark:text-amber-300")}>{name}</span>
                  <span className="text-12 text-term-faint">{s.names} name(s)</span>
                </div>
                <div className="mt-2 flex items-baseline justify-between text-13">
                  <span className="text-term-faint">current <span className="font-mono font-semibold text-term-fg">{s.currentPct.toFixed(1)}%</span></span>
                  <span className="text-term-faint">engine band <span className="font-mono font-semibold text-term-fg">{s.bandPct.toFixed(1)}%</span></span>
                </div>
                <div className="mt-1 h-2 overflow-hidden rounded-full bg-term-inset">
                  <div className={cn("h-full rounded-full", name === "CORE" ? "bg-teal-500/70" : "bg-amber-500/70")} style={{ width: `${Math.min(s.currentPct, 100)}%` }} />
                </div>
                <p className={cn("mt-2 text-12 font-mono", s.deltaRupees >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")} title="The ₹ gap between current and the band midpoint — a reading, never an order">
                  gap {fmtInrCompact(s.deltaRupees)} {s.deltaRupees >= 0 ? "underweight" : "overweight"}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-2 text-12 leading-snug text-term-faint">
            Bands are the engine&apos;s unified weights (inverse-vol anchor, concentration haircut, ADV ceiling) —
            a decision aid, never an order (Rule 9).
          </p>
        </>
      )}
    </div>
  );
}
