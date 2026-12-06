"use client";

import * as React from "react";
import { SectionCard, Stat, Badge, NumField, parseNum, TEAL_STAT, EMERALD_STAT, AMBER_STAT, ROSE_STAT } from "./ui-bits";
import { ViewHeader } from "./view-header";
import { cn } from "@/lib/utils";

import { fmtPct } from "@/lib/format";

import { RUNG_LABELS } from "@/lib/engine/goal-math";
import { Flag, RefreshCw, Loader2, PenLine, AlertTriangle, Target, Scale, Milestone, NotebookPen, ShieldCheck, ChevronRight } from "lucide-react";
import type { GoalStateView, HistoryRow, ChangeLogRow, RegimeSnapshotView, SurvivalView, DiaryView, TruthArchiveView } from "./sankalp-view-types";
import { fmtCr, fmtINR, fmtPctOrNull, ALERT_COPY, parseConstitution } from "./sankalp-view-helpers";
import { TextField, GlidePathChart, BrainPanel, Collapse, ExitSignalsPanel, MetaEdgeStrip, SankalpQuickStrip, MarketRegimeSection, SurvivalMathSection } from "./sankalp-view-sections";

export function SankalpView({ refreshKey }: { refreshKey?: number }) {
  const [state, setState] = React.useState<GoalStateView | null>(null);
  const [history, setHistory] = React.useState<HistoryRow[]>([]);
  const [changeLog, setChangeLog] = React.useState<ChangeLogRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [editOpen, setEditOpen] = React.useState(false);

  const [fullDeck, setFullDeck] = React.useState(false);
  const [statusLine, setStatusLine] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/goal", { cache: "no-store" });
      if (!res.ok) throw new Error(`GET /api/goal → ${res.status}`);
      const body = (await res.json()) as { goal: GoalStateView; history: HistoryRow[]; changeLog?: ChangeLogRow[] };
      setState(body.goal);
      setHistory(body.history ?? []);
      setChangeLog(body.changeLog ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "failed to load the goal state");
    } finally {
      setLoading(false);
    }
  }, []);

  const lastRefreshKey = React.useRef<number>(refreshKey ?? 0);
  React.useEffect(() => {
    if ((refreshKey ?? 0) === lastRefreshKey.current) return;
    lastRefreshKey.current = refreshKey ?? 0;
    void load();
  }, [refreshKey, load]);
  React.useEffect(() => {
    void load();
  }, [load]);

  const [regime, setRegime] = React.useState<RegimeSnapshotView | null>(null);
  const [regimeLoading, setRegimeLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    fetch("/api/regime-snapshot", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: RegimeSnapshotView & { error?: string }) => {
        if (!alive) return;
        if (!d.error) setRegime(d);
      })
      .catch(() => {

      })
      .finally(() => {
        if (alive) setRegimeLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const [survival, setSurvival] = React.useState<SurvivalView | null>(null);
  const [survivalLoading, setSurvivalLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    fetch("/api/survival", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: SurvivalView & { error?: string }) => {
        if (!alive) return;
        if (!d.error) setSurvival(d);
      })
      .catch(() => {

      })
      .finally(() => {
        if (alive) setSurvivalLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const [diary, setDiary] = React.useState<DiaryView | null>(null);
  const [diaryLoading, setDiaryLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    fetch("/api/monthly-review", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: DiaryView & { error?: string }) => {
        if (!alive) return;
        if (!d.error) setDiary(d);
      })
      .catch(() => {

      })
      .finally(() => {
        if (alive) setDiaryLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const [truth, setTruth] = React.useState<TruthArchiveView | null>(null);
  const [truthLoading, setTruthLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    fetch("/api/truth-archive", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: TruthArchiveView & { error?: string }) => {
        if (!alive) return;
        if (!d.error) setTruth(d);
      })
      .catch(() => {

      })
      .finally(() => {
        if (alive) setTruthLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  const [form, setForm] = React.useState({
    label: "",
    startCapital: "",
    monthlySip: "",
    stepUpPct: "",
    horizonYears: "",
    targetCorpusCr: "",
    assumedCagrPct: "",
    volPct: "",
    cashNow: "",
    taxSlabPct: "",
    startYearKey: "",
    note: "",
    reason: "",
  });

  React.useEffect(() => {
    if (state && !editOpen) {
      setForm({
        label: state.profile.label,
        startCapital: String(state.profile.startCapital),
        monthlySip: String(state.profile.monthlySip),
        stepUpPct: String(state.profile.stepUpPct),
        horizonYears: String(state.profile.horizonYears),
        targetCorpusCr: String(state.profile.targetCorpus / 1e7),
        assumedCagrPct: String(state.profile.assumedCagrPct),
        volPct: String(state.profile.volPct),
        cashNow: String(state.profile.cashNow),
        taxSlabPct: String(state.profile.taxSlabPct),
        startYearKey: state.profile.startYearKey ?? "",
        note: state.profile.note ?? "",
        reason: "",
      });
    }
  }, [state, editOpen]);

  async function saveProfile(): Promise<void> {
    if (!state) return;
    setSaving(true);
    setStatusLine(null);
    try {
      const res = await fetch("/api/goal", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          label: form.label,
          startCapital: parseNum(form.startCapital),
          monthlySip: parseNum(form.monthlySip),
          stepUpPct: parseNum(form.stepUpPct),
          horizonYears: parseNum(form.horizonYears),
          targetCorpus: parseNum(form.targetCorpusCr) !== null ? (parseNum(form.targetCorpusCr) as number) * 1e7 : undefined,
          assumedCagrPct: parseNum(form.assumedCagrPct),
          volPct: parseNum(form.volPct),
          cashNow: parseNum(form.cashNow),
          taxSlabPct: parseNum(form.taxSlabPct),
          startYearKey: form.startYearKey,
          note: form.note,
          reason: form.reason,
        }),
      });
      const body = (await res.json()) as { error?: string; changed?: string[] };
      if (!res.ok) {
        setStatusLine(`Not saved — ${body.error ?? res.status}`);
        return;
      }
      const changed = body.changed ?? [];
      setStatusLine(changed.length ? `Saved — ${changed.join(", ")} updated${form.reason ? ` (reason logged: "${form.reason}")` : ""}.` : "Nothing to change — values already match.");
      setEditOpen(false);
      await load();
    } catch (e) {
      setStatusLine(`Not saved — ${e instanceof Error ? e.message : "request failed"}`);
    } finally {
      setSaving(false);
    }
  }

  async function applyMeasuredInputs(): Promise<void> {
    if (!state) return;
    const mi = state.truthPack.measuredInputs;
    if (mi.assumedCagrPct === null && mi.volPct === null) return;
    setSaving(true);
    setStatusLine(null);
    try {
      const res = await fetch("/api/goal", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          assumedCagrPct: mi.assumedCagrPct ?? undefined,
          volPct: mi.volPct ?? undefined,
          reason: "plan B2 truth pack — apply the measured inputs (XIRR + the copula MC's 1-year vol)",
        }),
      });
      const body = (await res.json()) as { error?: string; changed?: string[] };
      if (!res.ok) {
        setStatusLine(`Not applied — ${body.error ?? res.status}`);
        return;
      }
      const changed = body.changed ?? [];
      setStatusLine(changed.length ? `Measured values applied — ${changed.join(", ")} updated (the edit is logged).` : "Nothing to change — the profile already carries the measured values.");
      await load();
    } catch (e) {
      setStatusLine(`Not applied — ${e instanceof Error ? e.message : "request failed"}`);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-3 rounded-lg border border-term-border bg-term-surface px-4 py-3" role="status" aria-label="Loading the goal state">
        <Loader2 className="h-4 w-4 animate-spin text-teal-600 dark:text-teal-400" aria-hidden />
        <p className="text-xs text-term-subtle">Measuring the corpus and deriving the goal math…</p>
      </div>
    );
  }

  if (error || !state) {
    return (
      <div className="rounded-lg border border-term-border bg-term-surface p-4">
        <p className="text-sm font-medium text-term-fg">The goal state could not be loaded.</p>
        <p className="mt-1 text-xs text-term-subtle">{error ?? "Unknown error"} — this is a reading problem, not a data problem; nothing was changed.</p>
        <button onClick={() => void load()} className="mt-3 inline-flex items-center gap-2 rounded-md border border-term-border-strong px-3 py-2 text-xs font-medium transition-colors hover:bg-term-inset focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <RefreshCw className="h-4 w-4" aria-hidden /> Try again
        </button>
      </div>
    );
  }

  const g = state;
  const p = g.profile;
  const constitution = parseConstitution(p.constitutionJson);

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Flag className="h-6 w-6 text-teal-600 dark:text-teal-400" aria-hidden />}
        title={`${p.label} — the goal, and this month's exact moves`}
        subtitle={`${fmtINR(p.startCapital)} + ${fmtINR(p.monthlySip)}/mo (+${p.stepUpPct}%/yr) → ${fmtCr(p.targetCorpus)} over ${p.horizonYears} years · as of ${g.asOfKey}`}
        plain="Set the goal once. Every month this page then answers the only three questions that matter: HOW MUCH to invest, exactly WHERE it goes (which mutual funds, which stocks, each short-term trade with its exit predefined), and WHAT to sell or keep from the portfolio you already hold."
        help="The Sankalp engine measures your actual portfolio (holdings × live prices, XIRR from real cashflows) and the Brain deploys the month's tranche through the terminal's own mathematics — the valuation-adjusted amount, the constitution-constrained weights, the swing contracts with entries and exits predefined, and the exit signals for every holding. Every number is measured or derived, never promised: probabilities are model estimates, null means null, and nothing is ever auto-traded (Rule 9)."
      />

      <SankalpQuickStrip g={g} p={p} />
      <div id="goal-profile" className="rounded-lg border border-teal-500/30 bg-gradient-to-br from-teal-500/10 via-term-surface to-term-surface p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold leading-tight text-term-fg">{p.label}</h2>
            <p className="mt-1 text-13 text-term-subtle">
              {fmtCr(p.targetCorpus)} in {p.horizonYears} years · {g.phaseLabel} · {fmtINR(p.startCapital)} + {fmtINR(p.monthlySip)}/mo (+{p.stepUpPct}%/yr) · as of {g.asOfKey}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => setEditOpen((v) => !v)} className="inline-flex items-center gap-2 rounded-md border border-term-border-strong px-3 py-2 text-xs font-medium transition-colors hover:bg-term-inset focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50" aria-expanded={editOpen}>
              <PenLine className="h-4 w-4" aria-hidden /> {editOpen ? "Close the editor" : "Edit my goal"}
            </button>
            <button onClick={() => void load()} className="inline-flex items-center gap-2 rounded-md border border-term-border-strong px-3 py-2 text-xs font-medium transition-colors hover:bg-term-inset focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              <RefreshCw className="h-4 w-4" aria-hidden /> Re-measure
            </button>
            {g.snapshotPersisted && <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300">today&apos;s snapshot written</Badge>}
          </div>
        </div>

        {(() => {
          const pct = g.valuation.corpus != null && g.valuation.corpus > 0 ? Math.min(100, (g.valuation.corpus / p.targetCorpus) * 100) : 0;
          return (
            <div className="mt-3">
              <div className="flex items-baseline justify-between text-12 text-term-faint">
                <span>measured corpus {g.valuation.corpus != null ? fmtCr(g.valuation.corpus) : "— (no valued holdings yet)"}</span>
                <span>target {fmtCr(p.targetCorpus)}</span>
              </div>
              <div className="mt-1 h-3 overflow-hidden rounded-full bg-term-inset" role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label="Progress from the measured corpus to the target corpus">
                <div className="h-full rounded-full bg-teal-600 transition-[width] dark:bg-teal-400" style={{ width: `${pct}%` }} />
              </div>
              <p className="mt-1 text-12 text-term-subtle">
                {pct > 0 ? `${pct.toFixed(1)}% of the way · ` : ""}{g.yearsRemaining.toFixed(1)} years remain · SIP now {fmtINR(g.sipNow)}/mo
                {p.note ? <span className="italic"> · “{p.note}”</span> : null}
              </p>
            </div>
          );
        })()}

        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="P(goal) — the honest odds" value={g.pGoalPrimaryPct !== null ? `${g.pGoalPrimaryPct.toFixed(1)}%` : "—"} sub={g.pGoalPrimaryBasis === "REGIME_WALK" ? "the sequence-risk walk leads — regime order, not just the average" : "the static lognormal estimate — never a promise"} tone={EMERALD_STAT} />
          <Stat label="Required pace NOW" value={fmtPctOrNull(g.requiredCagrNowPct)} sub={`to reach the target from today · lumpsum-only ${fmtPctOrNull(g.requiredLumpsumPacePct)}`} tone={g.requiredCagrNowPct !== null && g.requiredCagrNowPct > p.assumedCagrPct + 3 ? ROSE_STAT : AMBER_STAT} />
          <Stat
            label="Corpus (measured)"
            value={g.valuation.corpus !== null ? fmtCr(g.valuation.corpus) : "—"}
            sub={`${g.valuation.corpus !== null ? `${g.valuation.valuedHoldings} holding(s) valued${g.valuation.unvaluedHoldings > 0 ? ` · ${g.valuation.unvaluedHoldings} unvalued` : ""}` : "holdings × live price — the honest empty state"}${g.valuation.cashNow > 0 ? ` · + ${fmtCr(g.valuation.cashNow)} cash outside${g.valuation.corpusWithCash !== null ? ` → ${fmtCr(g.valuation.corpusWithCash)} true program corpus` : ""}` : ""}`}
            tone={TEAL_STAT}
          />
          <Stat label="XIRR (overall)" value={fmtPctOrNull(g.xirrOverallPct, 1)} sub={g.xirr1yPct !== null || g.xirr3yPct !== null ? `1y ${fmtPctOrNull(g.xirr1yPct, 1)} · 3y ${fmtPctOrNull(g.xirr3yPct, 1)}` : "rolling windows need ≥1/3y elapsed"} tone={g.xirrOverallPct !== null && g.xirrOverallPct >= 0 ? EMERALD_STAT : ROSE_STAT} />
        </div>
      </div>

      {editOpen && (
        <div className="rounded-lg border border-teal-500/40 bg-term-surface p-4 shadow-xs sm:p-5">
          <div className="mb-3 flex flex-wrap items-baseline gap-2">
            <span className="text-14 font-semibold text-term-fg">Edit the goal — the five connected variables</span>
            <span className="text-12 text-term-faint">every change is logged with your reason (the diary&apos;s first page)</span>
          </div>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              <TextField label="Label" value={form.label} onChange={(v) => setForm((f) => ({ ...f, label: v }))} placeholder="Sankalp" />
              <NumField label="Start capital" suffix="₹" value={form.startCapital} onChange={(v) => setForm((f) => ({ ...f, startCapital: v }))} />
              <NumField label="Monthly SIP (starting)" suffix="₹/mo" value={form.monthlySip} onChange={(v) => setForm((f) => ({ ...f, monthlySip: v }))} />
              <NumField label="Step-up" suffix="%/yr" value={form.stepUpPct} onChange={(v) => setForm((f) => ({ ...f, stepUpPct: v }))} />
              <NumField label="Horizon" suffix="yr" step="1" value={form.horizonYears} onChange={(v) => setForm((f) => ({ ...f, horizonYears: v }))} hint="1–60, integer" />
              <NumField label="Target corpus" suffix="₹ Cr" value={form.targetCorpusCr} onChange={(v) => setForm((f) => ({ ...f, targetCorpusCr: v }))} hint="500 = ₹500 crore" />
              <NumField label="Assumed CAGR" suffix="%" value={form.assumedCagrPct} onChange={(v) => setForm((f) => ({ ...f, assumedCagrPct: v }))} hint="the working assumption, not a promise" />
              <NumField label="Assumed volatility" suffix="%" value={form.volPct} onChange={(v) => setForm((f) => ({ ...f, volPct: v }))} hint="sets the p10–p90 band width" />
              <NumField label="Cash held outside the portfolio (₹)" suffix="₹" step="1" value={form.cashNow} onChange={(v) => setForm((f) => ({ ...f, cashNow: v }))} hint="the un-invested SIP accumulations + bank balance the goal math should reconcile (Wave H3)" />
              <NumField label="Income-tax slab" suffix="%" step="1" value={form.taxSlabPct} onChange={(v) => setForm((f) => ({ ...f, taxSlabPct: v }))} hint="post-2020 dividends are slab-taxed; 30 = top slab (Wave H4)" />
              <TextField label="Start year (YYYY, optional)" value={form.startYearKey} onChange={(v) => setForm((f) => ({ ...f, startYearKey: v }))} placeholder="e.g. 2026" hint="when the vow began (April FY start)" />
            </div>
            <TextField label="Why this goal exists (your words — kept forever)" value={form.note} onChange={(v) => setForm((f) => ({ ...f, note: v }))} placeholder="the diary’s first page" />
            <TextField label="Reason for this change (logged to the goal diary)" value={form.reason} onChange={(v) => setForm((f) => ({ ...f, reason: v }))} placeholder="e.g. salary raise — the step-up lever" />
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => void saveProfile()}
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-xs font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Target className="h-4 w-4" aria-hidden />}
                Save the goal
              </button>
              <button onClick={() => setEditOpen(false)} className="rounded-md border border-term-border-strong px-3 py-2 text-xs font-medium transition-colors hover:bg-term-inset focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {g.alertFlags.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-400/40 bg-amber-50/60 px-3 py-2 dark:bg-amber-950/20">
          <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />
          {g.alertFlags.map((f) => (
            <Badge key={f} className="border-amber-400/50 bg-amber-100/70 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300" title={ALERT_COPY[f] ?? f}>
              {f.replaceAll("_", " ").toLowerCase()}
            </Badge>
          ))}
          <span className="text-12 text-term-subtle">visibility only — nothing is ever auto-traded or auto-sold (Rule 9)</span>
        </div>
      )}

      {statusLine && <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-13 text-term-muted" role="status">{statusLine}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-term-border bg-term-inset/40 px-3 py-2">
        <span className="text-13 text-term-subtle">
          {fullDeck
            ? "The full command deck is open — every overlay, lever, ladder and record."
            : "The full command deck: the truth pack (9 overlays), this month's moves, the sell side, the four levers, the regime & survival math, the records — everything, one click away."}
        </span>
        <button
          type="button"
          onClick={() => setFullDeck((v) => !v)}
          className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-xs font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
          aria-expanded={fullDeck}
        >
          <ChevronRight className={cn("h-4 w-4 transition-transform", fullDeck && "rotate-90")} aria-hidden />
          {fullDeck ? "Hide the full deck — keep it simple" : "Open the full command deck"}
        </button>
      </div>

      {fullDeck && (
        <>
      <SectionCard
        num={null}
        title="The truth pack — nine honest overlays on P(goal)"
        subtitle="the flagship odds with their measured error bars · a second simulation-based estimate · the regime-switching walk · the engine's own expected pace · inflation · exit tax · base rates · measured inputs · the glide-advised projection"
      >
        {(() => {
          const tp = g.truthPack;
          const simRow = tp.simulation?.rows.find((r) => r.goalProbWithSipPct !== null) ?? tp.simulation?.rows[0] ?? null;

          const k9 = tp.baseRates.achievableIr;
          const grinoldLine =
            k9.ir === null
              ? k9.note
              : `Your required pace (${g.requiredCagrNowPct !== null ? `${g.requiredCagrNowPct.toFixed(2)}%/yr` : "—"}) needs ${
                  g.requiredCagrNowPct !== null && tp.baseRates.triMeasuredCagrPct !== null
                    ? `~${(g.requiredCagrNowPct - tp.baseRates.triMeasuredCagrPct).toFixed(1)} pp/yr of edge over the measured index`
                    : "an edge over the index (the measured TRI window is not stored yet)"
                }; your measured IC×breadth supports ${
                  k9.edgePct !== null
                    ? `≈${k9.edgePct.toFixed(1)} pp/yr of active return`
                    : `an achievable IR of ≈${k9.ir.toFixed(2)} (the EB-shrunk IC ${k9.shrunkIc !== null ? k9.shrunkIc.toFixed(4) : "—"} over ~${k9.breadthPerYear !== null ? k9.breadthPerYear.toFixed(0) : "—"} bets/yr — the pp leg waits for a measured benchmark vol)`
                } — the Grinold alpha budget: a budget, not a promise.`;
          return (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat
                  label="P(goal) — error-bar band"
                  value={tp.errorBars.usable && tp.errorBars.pPessimisticPct !== null && tp.errorBars.pOptimisticPct !== null ? `${tp.errorBars.pOptimisticPct.toFixed(1)}–${tp.errorBars.pPessimisticPct.toFixed(1)}%` : "—"}
                  sub={tp.errorBars.usable ? `re-read at the model's OWN realized error q10–q90 (n=${tp.errorBars.n})` : tp.errorBars.note}
                  tone={tp.errorBars.usable ? EMERALD_STAT : AMBER_STAT}
                />
                <Stat
                  label="P(goal) — simulation (2nd estimate)"
                  value={simRow && simRow.goalProbWithSipPct !== null ? `${simRow.goalProbWithSipPct.toFixed(1)}%` : "—"}
                  sub={tp.simulation ? `copula MC over the actual holdings at ${tp.simulation.horizonYears}y — with SIP + step-up${simRow ? ` · ${simRow.portfolioName}` : ""}` : "the daily portfolio-outcome pass has not stored a snapshot yet"}
                  tone={TEAL_STAT}
                />
                <Stat
                  label="P(goal) — after exit tax"
                  value={tp.tax.pGoalAfterTaxPct !== null ? `${tp.tax.pGoalAfterTaxPct.toFixed(1)}%` : "—"}
                  sub={tp.tax.pacePct !== null ? `${tp.tax.ltcgPct}% LTCG at the horizon → a ${tp.tax.pacePct.toFixed(2)}%/yr after-tax pace` : tp.tax.note}
                  tone={ROSE_STAT}
                />
                <Stat
                  label="P(goal) — glide-advised path"
                  value={tp.phaseBlended?.pGoalBlendedPct != null ? `${tp.phaseBlended.pGoalBlendedPct.toFixed(1)}%` : "—"}
                  sub={tp.phaseBlended ? `the sleeve glide applied: satellite ${tp.phaseBlended.satellitePacePct}% · core ${tp.phaseBlended.corePacePct}% → equivalent ${tp.phaseBlended.equivalentPacePct?.toFixed(2)}%/yr` : "—"}
                  tone={AMBER_STAT}
                />
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat
                  label="P(goal) — the regime walk (the headline's own basis)"
                  value={tp.regimeWalk !== null ? `${tp.regimeWalk.pGoalPct.toFixed(1)}%` : "—"}
                  sub={tp.regimeWalk !== null ? `bull/sideways/bear paths (${tp.regimeWalk.paths.toLocaleString("en-IN")}) — occupancy ${tp.regimeWalk.occupancyPct.BULL.toFixed(0)}/${tp.regimeWalk.occupancyPct.SIDEWAYS.toFixed(0)}/${tp.regimeWalk.occupancyPct.BEAR.toFixed(0)}%` : "the walk arms on the next read"}
                  tone={TEAL_STAT}
                />
                <Stat
                  label="The engine's own pace — holdings + funds blended"
                  value={tp.engineExpected?.blendedPct != null ? `${tp.engineExpected.blendedPct.toFixed(1)}%/yr` : "—"}
                  sub={tp.engineExpected?.stocksPct != null ? `stocks ${tp.engineExpected.stocksPct}%/yr (${tp.engineExpected.stocksCoveredPct}% of value) · funds ${tp.engineExpected.fundsPct ?? "—"}%/yr (${tp.engineExpected.fundsCount} projection(s))` : tp.engineExpected?.note ?? "—"}
                  tone={AMBER_STAT}
                />
                <div className="col-span-2 rounded-md border border-term-border bg-term-inset px-3 py-3" title={tp.engineExpected?.note ?? tp.regimeWalk?.note ?? ""}>
                  <p className="text-12 font-semibold uppercase tracking-wider text-term-subtle">The pace reconciliation — the plan's number vs the machine's</p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    {tp.engineExpected?.divergencePp != null
                      ? `The profile's hand-set ${p.assumedCagrPct}%/yr against the engine's measured ${tp.engineExpected.blendedPct?.toFixed(1)}%/yr — a ${Math.abs(tp.engineExpected.divergencePp).toFixed(1)}pp ${tp.engineExpected.divergencePp >= 0 ? "surplus" : "gap"}. ${Math.abs(tp.engineExpected.divergencePp) > 5 ? "Beyond the 5pp reconcile line — apply the measured number (the edit panel's suggestion) or re-state the plan's." : "Inside the 5pp reconcile line — the assumption and the measurement agree."}`
                      : "The engine's blended pace fills as the stored stock predictions and fund projections mature (status, not a bug)."}
                  </p>
                </div>
              </div>

              <div className="grid gap-2 lg:grid-cols-2">
                <div className="rounded-md border border-term-border bg-term-inset px-3 py-3">
                  <p className="text-12 font-semibold uppercase tracking-wider text-term-subtle">Inflation — the target in today&apos;s money</p>
                  {tp.inflation.cpiLatestPct !== null ? (
                    <p className="mt-1 text-13 leading-relaxed text-term-muted">
                      {fmtCr(tp.inflation.realTargetCorpusTodayRs ?? 0)} today buys what the {fmtCr(p.targetCorpus)} target buys at the horizon (CPI {tp.inflation.cpiLatestPct}% y/y, {tp.inflation.cpiAsOfKey}) — the real pace of the assumed {p.assumedCagrPct}% is <span className="font-semibold text-term-fg">{tp.inflation.realAssumedCagrPct?.toFixed(1)}%/yr</span>.
                    </p>
                  ) : (
                    <p className="mt-1 text-13 leading-relaxed text-term-faint">{tp.inflation.note}</p>
                  )}
                </div>
                <div className="rounded-md border border-term-border bg-term-inset px-3 py-3">
                  <p className="text-12 font-semibold uppercase tracking-wider text-term-subtle">Exit tax — the corpus at the horizon, before and after</p>
                  {tp.tax.corpusNetRs !== null ? (
                    <p className="mt-1 text-13 leading-relaxed text-term-muted">
                      {fmtCr(tp.tax.corpusGrossRs ?? 0)} gross → <span className="font-semibold text-term-fg">{fmtCr(tp.tax.corpusNetRs)} net</span> after {tp.tax.ltcgPct}% LTCG on the gain ({fmtCr(tp.tax.taxPaidRs ?? 0)} paid at a single horizon liquidation — yearly rebalancing would drag more; this is the floor).
                    </p>
                  ) : (
                    <p className="mt-1 text-13 leading-relaxed text-term-faint">{tp.tax.note}</p>
                  )}
                </div>
              </div>

              <div className="rounded-md border border-term-border bg-term-inset px-3 py-3">
                <p className="text-12 font-semibold uppercase tracking-wider text-term-subtle">Base rates — the required pace in context</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Badge className="border-rose-400/50 bg-rose-100/70 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300">your required pace {g.requiredCagrNowPct !== null ? `${g.requiredCagrNowPct.toFixed(2)}%/yr` : "—"}</Badge>
                  {tp.baseRates.triMeasuredCagrPct !== null ? (
                    <Badge className="border-teal-400/50 bg-teal-100/70 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300" title={`the stored NIFTY 50 TRI window, ${tp.baseRates.triWindowYears}y`}>NIFTY 50 TRI (measured) {tp.baseRates.triMeasuredCagrPct}%/yr</Badge>
                  ) : null}
                  {tp.baseRates.literature.map((l) => (
                    <Badge key={l.label} className="border-term-border-strong bg-term-surface text-term-muted" title={l.note}>{l.label} {l.cagrPct}%/yr</Badge>
                  ))}
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">{tp.baseRates.note}</p>
                <p className="mt-1 text-12 leading-relaxed text-term-faint">{grinoldLine}</p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-term-border bg-term-inset px-3 py-3">
                <div className="min-w-0">
                  <p className="text-12 font-semibold uppercase tracking-wider text-term-subtle">Measured inputs — suggestions for the profile</p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    pace <span className="font-semibold text-term-fg">{tp.measuredInputs.assumedCagrPct !== null ? `${tp.measuredInputs.assumedCagrPct}% (the measured XIRR)` : "—"}</span> · vol{" "}
                    <span className="font-semibold text-term-fg">{tp.measuredInputs.volPct !== null ? `${tp.measuredInputs.volPct}% (the MC's own 1y p10–p90)` : "—"}</span> — suggestions only; your profile keeps its numbers until you apply them.
                  </p>
                </div>
                <button
                  onClick={() => void applyMeasuredInputs()}
                  disabled={saving || (tp.measuredInputs.assumedCagrPct === null && tp.measuredInputs.volPct === null)}
                  className="inline-flex shrink-0 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 py-2 text-xs font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                  title="Apply the measured XIRR as assumedCagrPct and the MC's measured vol as volPct (logged like any profile edit)."
                >
                  <Target className="h-4 w-4" aria-hidden /> Use measured values
                </button>
              </div>

              {tp.phaseBlended && (
                <p className="text-12 leading-relaxed text-term-faint">{tp.phaseBlended.note}.</p>
              )}

              <MetaEdgeStrip />
            </div>
          );
        })()}
      </SectionCard>

      <SectionCard num={1} title="This month's moves — where the money goes" subtitle="the Brain's exact deployment of this month's tranche: which mutual funds, which stocks, and the short-term trades with their exits predefined">
        <BrainPanel />
      </SectionCard>

      <SectionCard num={2} title="The sell side — what to exit, what to keep, how long" subtitle="every holding + watchlist stock through the exit-signal engine: prediction + technicals + valuation + alerts + thesis">
        <ExitSignalsPanel />
      </SectionCard>

      <Collapse title="The goal math in full" subtitle="the four levers · the milestone ladder · the glide-path band · the phase & sleeve glide · savings vs compounding">
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <SectionCard num={null} title="The four levers — today's exchange rates" subtitle="what each lever buys, recomputed monthly as reality unfolds">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Required CAGR (program)" value={fmtPctOrNull(g.levers.requiredCagrNowPct)} sub="with the current SIP and remaining horizon" tone={AMBER_STAT} />
            <Stat label={`SIP needed @ ${p.assumedCagrPct}%`} value={g.levers.sipNowForAssumed !== null ? fmtINR(g.levers.sipNowForAssumed) : "—"} sub={`starting monthly, +${p.stepUpPct}% step-up`} tone={TEAL_STAT} />
            <Stat label="₹/month per +1 CAGR point" value={g.levers.sipPerCagrPoint !== null ? fmtINR(g.levers.sipPerCagrPoint) : "—"} sub="how much SIP one point of CAGR buys — the strongest lever early" tone={EMERALD_STAT} />
            <Stat label="CAGR points per +5 years" value={g.levers.cagrPointsPer5Years !== null ? `${g.levers.cagrPointsPer5Years.toFixed(2)} pp` : "—"} sub="what extending the horizon by 5y saves" tone={EMERALD_STAT} />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-3">
            <Stat label={`Corpus @ ${p.assumedCagrPct - 2}%`} value={fmtCr(g.levers.corpusIfMinus2)} sub="assumption − 2" tone={ROSE_STAT} />
            <Stat label={`Corpus @ ${p.assumedCagrPct}%`} value={fmtCr(g.levers.corpusAtHorizon)} sub="the working assumption" tone={TEAL_STAT} />
            <Stat label={`Corpus @ ${p.assumedCagrPct + 2}%`} value={fmtCr(g.levers.corpusIfPlus2)} sub="assumption + 2" tone={EMERALD_STAT} />
          </div>
          <p className="mt-3 text-13 leading-relaxed text-term-subtle">
            The control loop: MEASURE (the strip above) → COMPARE (the glide-path band) → RE-AIM (these exchange rates) → STEER (raise the SIP, extend the horizon, rebase the target, or work the returns). You cannot control CAGR for {p.horizonYears} years; you can control choices at a known exchange rate.
          </p>
        </SectionCard>

        <SectionCard num={null} title="The milestone ladder" subtitle="a ₹500-crore goal is walked in rungs, each with its own odds">
          <div className="overflow-x-auto">
            <table className="w-full min-w-107.5 text-left text-13">
              <thead>
                <tr className="border-b border-term-border text-12 text-term-faint">
                  <th className="py-3 pr-3 font-medium">Rung</th>
                  <th className="py-3 pr-3 text-right font-medium">Amount</th>
                  <th className="py-3 pr-3 font-medium">Median arrival</th>
                  <th className="py-3 text-right font-medium">P(by {Math.ceil(g.yearsRemaining)}y)</th>
                </tr>
              </thead>
              <tbody>
                {g.rungs.map((r) => (
                  <tr key={r.index} className={cn("border-b border-term-border/60", r.index === g.rungs.length && "font-medium")}>
                    <td className="py-3 pr-3 text-term-muted">{r.index === 5 ? "Rung 5 — the sankalp" : RUNG_LABELS[r.index - 1] ?? `Rung ${r.index}`}</td>
                    <td className="py-3 pr-3 text-right font-mono text-term-fg">{fmtCr(r.amount)}</td>
                    <td className="py-3 pr-3 font-mono text-term-muted">{r.medianYearsToRung !== null ? `year ${r.medianYearsToRung}` : "beyond horizon"}</td>
                    <td className="py-3 text-right font-mono">{r.probByHorizonPct !== null ? `${r.probByHorizonPct.toFixed(1)}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-13 text-term-subtle">
            Median arrival = the first year the assumed-CAGR path crosses the rung; P(by horizon) = the lognormal-band probability the corpus reaches it by the goal year. A binary yes/no ₹500 Cr is psychologically useless for {p.horizonYears} years — the ladder is walked, not jumped.
          </p>
        </SectionCard>
      </div>

      <SectionCard num={null} title={`The glide path — ${p.assumedCagrPct}% median with p10–p90 bands`} subtitle="log scale (compounding's honest axis) · the invested line keeps the savings lever visible">
        <GlidePathChart points={g.glidePath} corpusNow={g.valuation.corpus} yearsElapsed={g.yearsElapsed} targetCorpus={p.targetCorpus} />
        <p className="mt-2 text-13 text-term-subtle">
          Bands widen as σ√k — year-30 uncertainty is real, not noise. The dashed line is cumulative invested (what you put in); the gap between it and the median path is compounding's share. {g.valuation.corpus === null ? "Your measured position appears here once holdings with quantity × live price exist." : "The marker is today's measured corpus."}
        </p>
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard num={null} title="The journey phase & sleeve glide" subtitle={g.phaseLabel}>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Years into the program" value={g.yearsElapsed.toFixed(1)} sub={`${g.yearsRemaining.toFixed(1)} remaining · SIP now ${fmtINR(g.sipNow)}/mo`} tone={TEAL_STAT} />
            <Stat label="Planned invested to date" value={fmtINR(g.investedPlanned)} sub="start capital + all SIP instalments per the plan" />
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-95 text-left text-13">
              <thead>
                <tr className="border-b border-term-border text-12 text-term-faint">
                  <th className="py-3 pr-3 font-medium">Phase</th>
                  <th className="py-3 pr-3 text-right font-medium">Years (of {p.horizonYears})</th>
                  <th className="py-3 pr-3 text-right font-medium">Satellite (stocks)</th>
                  <th className="py-3 text-right font-medium">Core (funds)</th>
                </tr>
              </thead>
              <tbody>
                {[
                  { key: "SHIKSHAN", label: "1 · Shikshan (resolve + learning)", band: `1–${Math.max(1, Math.floor((7 / 40) * p.horizonYears))}`, sat: 60, core: 40 },
                  { key: "SANCHAY", label: "2 · Sanchay (accumulation)", band: `${Math.max(1, Math.floor((7 / 40) * p.horizonYears)) + 1}–${Math.max(2, Math.floor((15 / 40) * p.horizonYears))}`, sat: 50, core: 50 },
                  { key: "SURAKSHA", label: "3 · Suraksha (protection + scale)", band: `${Math.max(2, Math.floor((15 / 40) * p.horizonYears)) + 1}–${Math.max(3, Math.floor((25 / 40) * p.horizonYears))}`, sat: 35, core: 65 },
                  { key: "SAMPATTI", label: "4 · Sampatti (harvest)", band: `${Math.max(3, Math.floor((25 / 40) * p.horizonYears)) + 1}–${p.horizonYears}`, sat: 20, core: 80 },
                ].map((row) => (
                  <tr key={row.key} className={cn("border-b border-term-border/60", g.phase === row.key && "bg-teal-500/5 font-medium")}>
                    <td className="py-3 pr-3 text-term-muted">{row.label}{g.phase === row.key ? " ← now" : ""}</td>
                    <td className="py-3 pr-3 text-right font-mono text-term-muted">{row.band}</td>
                    <td className="py-3 pr-3 text-right font-mono">{row.sat}%</td>
                    <td className="py-3 text-right font-mono">{row.core}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-13 text-term-subtle">
            Advisory targets, editable in the constitution — the yearly Dakhal steps the mix; drift is flagged in the monthly review (Wave 6). The glide bends before the capacity wall does (Part 4.3).
          </p>
        </SectionCard>

        <SectionCard num={null} title="Savings vs compounding — the corpus's two engines" subtitle="keeps the SIP lever honest · the XIRR family vs the TRI benchmark">
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Contribution share" value={g.contributionSharePct !== null ? `${g.contributionSharePct.toFixed(1)}%` : "—"} sub="of today's corpus is money you put in" tone={TEAL_STAT} />
            <Stat label="Growth share" value={g.growthSharePct !== null ? `${g.growthSharePct.toFixed(1)}%` : "—"} sub="of today's corpus is compounding's work" tone={EMERALD_STAT} />
            <Stat label="Actually invested (measured)" value={g.valuation.invested !== null ? fmtINR(g.valuation.invested) : "—"} sub="quantity × cost of the valued holdings" />
            <Stat label="Dividends received (approx.)" value={g.valuation.dividends !== null ? fmtINR(g.valuation.dividends) : "—"} sub="per-share events × current quantity — a stated approximation" />
          </div>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-107.5 text-left text-13">
              <thead>
                <tr className="border-b border-term-border text-12 text-term-faint">
                  <th className="py-3 pr-3 font-medium">Window</th>
                  <th className="py-3 pr-3 text-right font-medium">Portfolio XIRR</th>
                  <th className="py-3 pr-3 text-right font-medium">NIFTY 50 TRI</th>
                  <th className="py-3 text-right font-medium">Excess (pp)</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-term-border/60">
                  <td className="py-3 pr-3 text-term-muted">Overall (first cashflow → today)</td>
                  <td className="py-3 pr-3 text-right font-mono text-term-fg">{fmtPctOrNull(g.xirrOverallPct, 1)}</td>
                  <td className="py-3 pr-3 text-right font-mono text-term-muted">{fmtPctOrNull(g.triCagrOverallPct, 1)}</td>
                  <td className="py-3 text-right font-mono">{g.xirrExcessOverallPct !== null ? `${g.xirrExcessOverallPct >= 0 ? "+" : ""}${g.xirrExcessOverallPct.toFixed(1)}` : "—"}</td>
                </tr>
                <tr className="border-b border-term-border/60">
                  <td className="py-3 pr-3 text-term-muted">Rolling 3 years</td>
                  <td className="py-3 pr-3 text-right font-mono text-term-fg">{fmtPctOrNull(g.xirr3yPct, 1)}</td>
                  <td className="py-3 pr-3 text-right font-mono text-term-muted">{fmtPctOrNull(g.triCagr3yPct, 1)}</td>
                  <td className="py-3 text-right font-mono">{g.xirrExcess3yPct !== null ? `${g.xirrExcess3yPct >= 0 ? "+" : ""}${g.xirrExcess3yPct.toFixed(1)}` : "—"}</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-13 leading-relaxed text-term-subtle" title={g.xirrMethod}>
            Early years are contribution-dominated (that is correct — the SIP lever is strongest when compounding is youngest); the crossover to growth-dominance is the compounding machine starting to work. Excess vs TRI (never the price index): dividends on BOTH sides, same window. Benchmark: {g.benchmarkMethod}
          </p>
        </SectionCard>
          </div>
        </div>
      </Collapse>

      <MarketRegimeSection regime={regime} regimeLoading={regimeLoading} />

      <SurvivalMathSection survival={survival} survivalLoading={survivalLoading} />

      <Collapse title="The records — diary, constitution, ledger, truth archive" subtitle={`one honest page per month · the guardrails · one row per day · the ${p.horizonYears}-year evidence spine`}>
        <div className="space-y-4">
          <SectionCard
          num={null}
        title="The monthly ritual — this month's page"
        subtitle={`Sankalp Wave 6 · one honest page per month, written once from live data — the ${p.horizonYears}-year diary begins here`}
      >
        {diaryLoading ? (
          <p className="animate-pulse text-13 text-term-muted">Writing this month&apos;s page…</p>
        ) : !diary ? (
          <p className="text-13 leading-relaxed text-term-muted">
            The monthly page is not readable right now — the diary stays unsaid rather than guessed.
          </p>
        ) : (
          <>
            <div className="mb-2 flex flex-wrap items-baseline gap-2">
              <span className="text-12 font-semibold text-term-subtle">{diary.monthKey} — written {diary.generatedAtKey}</span>
              <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-11 text-term-faint" title="First-observation-of-month-wins: the diary is a record, not a chalkboard">
                first-write-wins
              </span>
            </div>

            {diary.goal ? (
              <div className="mb-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="Corpus (ritual day)" value={diary.goal.corpus !== null ? fmtINR(diary.goal.corpus) : "—"} sub="the measured portfolio" />
                <Stat label="Required pace NOW" value={diary.goal.requiredCagrNowPct !== null ? `${diary.goal.requiredCagrNowPct.toFixed(2)}%/yr` : "—"} sub="from today's corpus + SIP" tone={TEAL_STAT} />
                <Stat label="P(goal)" value={(diary.goal.pGoalPrimaryPct ?? diary.goal.pGoalPct) !== null ? `${(diary.goal.pGoalPrimaryPct ?? diary.goal.pGoalPct)!.toFixed(1)}%` : "—"} sub={diary.goal.pGoalPrimaryBasis === "REGIME_WALK" ? "the regime walk led that day — sequence risk" : "the static formula — never a promise"} tone={EMERALD_STAT} />
                <Stat label="Phase" value={diary.goal.phaseLabel ?? "—"} sub="the journey's current chapter" />
              </div>
            ) : (
              <p className="mb-3 text-13 leading-relaxed text-term-muted">The goal read failed this month — the page records the failure honestly.</p>
            )}

            <div className="mb-3 rounded-md border border-term-border bg-term-inset/40 p-3">
              <span className="text-12 font-semibold text-term-subtle">The prediction review</span>
              <ul className="mt-1 space-y-1">
                {(diary.review?.lines ?? []).map((line, i) => (
                  <li key={i} className="text-13 leading-relaxed text-term-subtle">· {line}</li>
                ))}
                {(!diary.review?.lines || diary.review.lines.length === 0) && (
                  <li className="text-13 leading-relaxed text-term-muted">· {diary.review?.note ?? "no review lines this month"}</li>
                )}
              </ul>
            </div>

            {diary.evidence && (
              <div className="mb-3 rounded-md border border-term-border bg-term-inset/40 p-3">
                <div className="mb-1 flex flex-wrap items-baseline gap-2">
                  <span className="text-12 font-semibold text-term-subtle">The pillar evidence (FDR-gated)</span>
                  <span className="text-11 text-term-faint">{diary.evidence.significantCount} of {diary.evidence.testedCount} categories survive</span>
                </div>
                {diary.evidence.rows.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-107.5 text-left text-13">
                      <thead>
                        <tr className="border-b border-term-border text-12 text-term-faint">
                          <th className="py-1 pr-3 font-medium">Category</th>
                          <th className="py-1 pr-3 text-right font-medium">n</th>
                          <th className="py-1 pr-3 text-right font-medium">IC</th>
                          <th className="py-1 pr-3 text-right font-medium">q</th>
                          <th className="py-1 font-medium">Survives</th>
                        </tr>
                      </thead>
                      <tbody>
                        {diary.evidence.rows.slice(0, 8).map((r) => (
                          <tr key={r.category} className="border-b border-term-border/40">
                            <td className="py-1 pr-3 text-term-fg">{r.category}{r.pillar ? <span className="ml-1 text-10 text-term-faint">→ {r.pillar}</span> : null}</td>
                            <td className="py-1 pr-3 text-right font-mono text-term-faint">{r.n}</td>
                            <td className="py-1 pr-3 text-right font-mono text-term-muted">{r.ic !== null ? r.ic.toFixed(2) : "—"}</td>
                            <td className="py-1 pr-3 text-right font-mono text-term-faint">{r.qValue !== null ? r.qValue.toFixed(3) : "—"}</td>
                            <td className={cn("py-1 font-medium", r.significant ? "text-emerald-700 dark:text-emerald-300" : "text-term-faint")}>{r.significant ? "yes" : "noise"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-12 leading-relaxed text-term-muted">No matured categories to test yet — the evidence table waits for the ledger to grow.</p>
                )}
                {diary.evidence.autopsy && (
                  <p className="mt-2 text-12 leading-relaxed text-term-faint">{diary.evidence.autopsy.note}</p>
                )}
                <p className="mt-1 text-12 leading-relaxed text-term-faint">{diary.evidence.note}</p>
              </div>
            )}

            {diary.challenge && (
              <div className="rounded-md border border-term-border bg-term-inset/40 p-3">
                <span className="text-12 font-semibold text-term-subtle">The challenge log (this quarter)</span>
                <p className="mt-1 text-13 leading-relaxed text-term-subtle">
                  {diary.challenge.lastLogLine ? <span className="font-mono text-12">{diary.challenge.lastLogLine}</span> : "—"} · {diary.challenge.note}
                </p>
              </div>
            )}
            <p className="mt-2 text-13 leading-relaxed text-term-subtle">{diary.note}</p>
          </>
        )}
      </SectionCard>

      <div className="grid gap-4 lg:grid-cols-2">
        <SectionCard num={null} title="The constitution" subtitle="owner-set guardrails — visibility only, never auto-action (Rule 9)">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Max single position" value={`${constitution.maxPositionPct}%`} sub="Phase 1–2 (5% from Phase 3)" />
            <Stat label="Max sector" value={`${constitution.maxSectorPct}%`} />
            <Stat label="Cash floor" value={`${constitution.cashFloorPct}%`} />
            <Stat label="Drawdown ladder" value={constitution.ladderText} sub="advisory exposure steps" />
          </div>
          <p className="mt-3 flex items-start gap-2 text-13 leading-relaxed text-term-subtle">
            <ShieldCheck className="mt-1 h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
            The system never auto-sells, never auto-trades, never advises a specific transaction (Rules 8/9). The constitution is a pre-commitment device: guardrail breaches become visible warnings, and the yearly Dakhal asks you to re-sign it in writing.
          </p>
        </SectionCard>

        <SectionCard num={null} title="The daily ledger" subtitle={`one honest row per day — the ${p.horizonYears}-year diary's quantitative spine`}>
          {history.length === 0 ? (
            <p className="text-13 text-term-subtle">No snapshots yet — the first row was written by today&apos;s read (first observation of the day wins; re-reads never duplicate).</p>
          ) : (
            <div className="max-h-64 overflow-auto scrollbar">
              <table className="w-full min-w-155 text-left text-13">
                <thead className="sticky top-0 bg-term-surface">
                  <tr className="border-b border-term-border text-12 text-term-faint">
                    <th className="py-3 pr-3 font-medium">Date</th>
                    <th className="py-3 pr-3 text-right font-medium">Corpus</th>
                    <th className="py-3 pr-3 text-right font-medium">Req. pace</th>
                    <th className="py-3 pr-3 text-right font-medium">Path %ile</th>
                    <th className="py-3 pr-3 text-right font-medium">XIRR (o/1y/3y)</th>
                    <th className="py-3 text-right font-medium">TRI excess</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((h) => (
                    <tr key={h.asOfKey} className="border-b border-term-border/60">
                      <td className="py-3 pr-3 font-mono text-term-muted">{h.asOfKey}</td>
                      <td className="py-3 pr-3 text-right font-mono">{h.corpus !== null ? fmtCr(h.corpus) : "—"}</td>
                      <td className="py-3 pr-3 text-right font-mono">{fmtPct(h.requiredPacePct, 2)}</td>
                      <td className="py-3 pr-3 text-right font-mono">{h.pathPercentile !== null ? h.pathPercentile.toFixed(1) : "—"}</td>
                      <td className="py-3 pr-3 text-right font-mono text-term-muted">
                        {h.xirrOverallPct !== null || h.xirr1yPct !== null || h.xirr3yPct !== null
                          ? `${h.xirrOverallPct !== null ? fmtPct(h.xirrOverallPct, 1) : "—"} / ${h.xirr1yPct !== null ? fmtPct(h.xirr1yPct, 1) : "—"} / ${h.xirr3yPct !== null ? fmtPct(h.xirr3yPct, 1) : "—"}`
                          : "—"}
                      </td>
                      <td className="py-3 text-right font-mono">
                        {h.xirrExcess3yPct !== null
                          ? `${h.xirrExcess3yPct >= 0 ? "+" : ""}${h.xirrExcess3yPct.toFixed(1)}pp (3y)`
                          : h.xirrExcessOverallPct !== null
                            ? `${h.xirrExcessOverallPct >= 0 ? "+" : ""}${h.xirrExcessOverallPct.toFixed(1)}pp (o)`
                            : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>

        <SectionCard num={null} title="The change log" subtitle={`every goal-profile change, with your own reason when you wrote one (latest ${changeLog.length} of the stored rows)`}>
          {changeLog.length === 0 ? (
            <p className="text-13 text-term-subtle">No goal changes recorded yet — every future PUT /api/goal lands a row here with its reason.</p>
          ) : (
            <ul className="max-h-56 space-y-1 overflow-y-auto">
              {changeLog.map((c) => (
                <li key={c.id} className="text-13 leading-snug text-term-subtle">
                  <span className="font-mono text-term-muted">{c.createdAt.slice(0, 16).replace("T", " ")}</span>{" "}
                  <span className="font-semibold text-term-fg">{c.field}</span>: {c.oldValue ?? "(unset)"} → <span className="font-semibold text-term-fg">{c.newValue}</span>
                  {c.reason ? <span className="block text-12 text-term-faint">“{c.reason}”</span> : null}
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard num={null} title="The truth archive — plant a tree, 2035's unfair advantage" subtitle="Sankalp Wave 7 · the full bhavcopy capture (kept forever), the PIT freezes' attrition, the goal's own time-series metrics, and the dividend gap a price-only world hides">
          {truthLoading ? (
            <p className="animate-pulse text-13 text-term-muted">Reading the archive legs…</p>
          ) : !truth ? (
            <p className="text-13 leading-relaxed text-term-muted">
              The truth-archive read is not available right now — every leg stays unsaid rather than guessed.
            </p>
          ) : (
            <>
              <div className="mb-3 rounded-md border border-term-border bg-term-inset/40 p-3">
                <div className="mb-2 flex flex-wrap items-baseline gap-2">
                  <span className="text-12 font-semibold text-term-subtle">The bhavcopy archive</span>
                  <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-11 text-term-faint">{truth.archive.status.dayCount} day(s) · {truth.archive.status.rows.toLocaleString("en-IN")} rows · {truth.archive.status.symbolCount.toLocaleString("en-IN")} symbols</span>
                  {truth.archive.era.era === "LIVE" && (
                    <span className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 font-mono text-11 font-semibold text-teal-700 dark:text-teal-300">{truth.archive.status.firstDay} → {truth.archive.status.lastDay}</span>
                  )}
                </div>
                <p className="text-12 leading-relaxed text-term-muted">{truth.archive.era.label}</p>
                <p className="mt-1 text-12 leading-relaxed text-term-faint">{truth.archive.era.preArchiveNote}</p>
                {truth.delisted.vanished.length > 0 && (
                  <div className="mt-2">
                    <p className="mb-1 text-12 font-semibold text-term-subtle">Vanished from the exchange ({truth.delisted.ledger.counts.VANISHED_FROM_EXCHANGE}) — the archive's reason to exist</p>
                    <div className="max-h-40 overflow-y-auto rounded-md border border-term-border/60">
                      {truth.delisted.vanished.slice(0, 60).map((v) => (
                        <div key={v.symbol} className="flex items-baseline justify-between gap-3 border-b border-term-border/40 px-2 py-1 last:border-0">
                          <span className="font-mono text-12 text-term-fg">{v.symbol}</span>
                          <span className="text-11 text-term-faint">{v.why}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <p className="mt-2 text-12 leading-relaxed text-term-faint">{truth.delisted.note}</p>
              </div>

              <div className="mb-3 rounded-md border border-term-border bg-term-inset/40 p-3">
                <div className="mb-2 flex flex-wrap items-baseline gap-2">
                  <span className="text-12 font-semibold text-term-subtle">The PIT universe freezes</span>
                  {truth.pit.attrition && (
                    <span className={cn("rounded-md border px-2 py-1 font-mono text-11 font-semibold", truth.pit.attrition.disappearedCount > 0 ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" : "border-term-border-strong bg-term-inset text-term-faint")}>
                      {truth.pit.attrition.disappearedCount} of {truth.pit.attrition.firstCount} gone ({truth.pit.attrition.disappearedSharePct?.toFixed(1) ?? "?"}%)
                    </span>
                  )}
                </div>
                <p className="text-12 leading-relaxed text-term-muted">{truth.pit.note}</p>
                <p className="mt-1 text-12 leading-relaxed text-term-faint">
                  The observed attrition only grows — a week of freezes shows a week; a decade shows the decade's. The pre-freeze era stays unknown by construction (stated, never guessed).
                </p>
              </div>

              <div className="mb-3 rounded-md border border-term-border bg-term-inset/40 p-3">
                <div className="mb-2 flex flex-wrap items-baseline gap-2">
                  <span className="text-12 font-semibold text-term-subtle">The corpus path's own metrics (flow-adjusted monthly TWR)</span>
                  <span className="text-11 text-term-faint">Sharpe/Sortino at risk-free 0 · drawdown on the compounded wealth path · the XIRR strip above stays the money-weighted truth</span>
                </div>
                {truth.portfolio.metrics ? (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-130 text-left text-13">
                      <thead>
                        <tr className="border-b border-term-border text-12 text-term-faint">
                          <th className="py-3 pr-3 font-medium">Series</th>
                          <th className="py-3 pr-3 text-right font-medium">CAGR</th>
                          <th className="py-3 pr-3 text-right font-medium">Vol</th>
                          <th className="py-3 pr-3 text-right font-medium">Sharpe</th>
                          <th className="py-3 pr-3 text-right font-medium">Sortino</th>
                          <th className="py-3 pr-3 text-right font-medium">Max DD</th>
                          <th className="py-3 text-right font-medium">Calmar</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-b border-term-border/40">
                          <td className="py-3 pr-3 font-medium text-term-fg">Your corpus ({truth.portfolio.metrics.n}m)</td>
                          <td className="py-3 pr-3 text-right font-mono text-term-fg">{fmtPctOrNull(truth.portfolio.metrics.cagrPct)}</td>
                          <td className="py-3 pr-3 text-right font-mono text-term-muted">{fmtPctOrNull(truth.portfolio.metrics.volPct)}</td>
                          <td className="py-3 pr-3 text-right font-mono text-term-muted">{truth.portfolio.metrics.sharpe !== null ? truth.portfolio.metrics.sharpe.toFixed(2) : "—"}</td>
                          <td className="py-3 pr-3 text-right font-mono text-term-muted">{truth.portfolio.metrics.sortino !== null ? truth.portfolio.metrics.sortino.toFixed(2) : "—"}</td>
                          <td className="py-3 pr-3 text-right font-mono text-term-muted">{truth.portfolio.metrics.maxDrawdownPct !== null ? `${truth.portfolio.metrics.maxDrawdownPct.toFixed(1)}%` : "—"}</td>
                          <td className="py-3 text-right font-mono text-term-muted">{truth.portfolio.metrics.calmar !== null ? truth.portfolio.metrics.calmar.toFixed(2) : "—"}</td>
                        </tr>
                        {truth.portfolio.triMetrics && (
                          <tr className="border-b border-term-border/40">
                            <td className="py-3 pr-3 font-medium text-term-fg">NIFTY 50 TRI (same months)</td>
                            <td className="py-3 pr-3 text-right font-mono text-term-muted">{fmtPctOrNull(truth.portfolio.triMetrics.cagrPct)}</td>
                            <td className="py-3 pr-3 text-right font-mono text-term-muted">{fmtPctOrNull(truth.portfolio.triMetrics.volPct)}</td>
                            <td className="py-3 pr-3 text-right font-mono text-term-muted">{truth.portfolio.triMetrics.sharpe !== null ? truth.portfolio.triMetrics.sharpe.toFixed(2) : "—"}</td>
                            <td className="py-3 pr-3 text-right font-mono text-term-muted">{truth.portfolio.triMetrics.sortino !== null ? truth.portfolio.triMetrics.sortino.toFixed(2) : "—"}</td>
                            <td className="py-3 pr-3 text-right font-mono text-term-muted">{truth.portfolio.triMetrics.maxDrawdownPct !== null ? `${truth.portfolio.triMetrics.maxDrawdownPct.toFixed(1)}%` : "—"}</td>
                            <td className="py-3 text-right font-mono text-term-muted">{truth.portfolio.triMetrics.calmar !== null ? truth.portfolio.triMetrics.calmar.toFixed(2) : "—"}</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-12 leading-relaxed text-term-muted">{truth.portfolio.note}</p>
                )}
                {truth.portfolio.metrics && <p className="mt-2 text-12 leading-relaxed text-term-faint">{truth.portfolio.note}</p>}
              </div>

              <div className="rounded-md border border-term-border bg-term-inset/40 p-3">
                <div className="mb-2 flex flex-wrap items-baseline gap-2">
                  <span className="text-12 font-semibold text-term-subtle">The dividend gap a price-only readout hides</span>
                  <span className="text-11 text-term-faint">NIFTY 50 price index vs the NIFTY 50 TRI (the NIFTYBEES adjusted-close proxy)</span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {truth.gapStrip.map((w) => (
                    <div key={w.label} className="min-w-37.5 flex-1 rounded-md border border-term-border/60 bg-term-inset/60 px-3 py-2" title={w.note}>
                      <div className="mb-1 flex items-baseline justify-between">
                        <span className="text-12 font-semibold text-term-subtle">{w.label}</span>
                        {w.gapPp !== null && <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-1 font-mono text-11 font-semibold text-amber-700 dark:text-amber-300">+{w.gapPp.toFixed(2)}pp/yr</span>}
                      </div>
                      <div className="font-mono text-12 text-term-muted">
                        price {w.priceCagrPct !== null ? `${w.priceCagrPct.toFixed(2)}%` : "—"} · TRI {w.triCagrPct !== null ? `${w.triCagrPct.toFixed(2)}%` : "—"}
                      </div>
                      <div className="mt-1 text-11 leading-snug text-term-faint">{w.note}</div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </SectionCard>
          </div>
        </div>
      </Collapse>
        </>
      )}

      <SectionCard num={null} title="What this system will never do" subtitle="the honesty box">
        <ul className="grid gap-2 text-13 text-term-muted sm:grid-cols-2">
          <li className="flex items-start gap-2"><Scale className="mt-1 h-4 w-4 shrink-0 text-term-faint" aria-hidden /> Never auto-trade, never auto-sell, never advise a specific transaction.</li>
          <li className="flex items-start gap-2"><Scale className="mt-1 h-4 w-4 shrink-0 text-term-faint" aria-hidden /> Never fabricate a number — null means null, shown as "—".</li>
          <li className="flex items-start gap-2"><Scale className="mt-1 h-4 w-4 shrink-0 text-term-faint" aria-hidden /> Never change a score silently — the challenger protocol (Wave 6) gates every model change.</li>
          <li className="flex items-start gap-2"><Milestone className="mt-1 h-4 w-4 shrink-0 text-term-faint" aria-hidden /> Never promise the goal — it maximizes probability and measures the true odds, which is strictly better than any alternative.</li>
        </ul>
        <p className="mt-3 flex items-start gap-2 text-13 text-term-subtle">
          <NotebookPen className="mt-1 h-4 w-4 shrink-0 text-term-faint" aria-hidden />
          All the approved waves have shipped: the GoalFit finder, the regime &amp; deployment discipline, the after-tax
          layer, the monthly review ritual + {p.horizonYears}-year diary, and the truth archive — every one rendered
          above, none pending.
        </p>
      </SectionCard>
    </div>
  );
}
