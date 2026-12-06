"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { TrendingUp, Loader2, ShieldQuestion, Sigma, Flag, CheckCircle2, Scale, CalendarRange, PenLine, Star, Layers, Coins } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Badge } from "./ui-bits";
import { predictForward, type ForwardPrediction, type FundProjection, type MonthPoint } from "@/lib/engine/forward-prediction";
import { suggestedPositionBandPct, type SuggestedBand, type SizingLiquidityTier } from "@/lib/engine/position-sizing";
import { rescaleHorizon, type FundLongProjection, type HorizonPoint } from "@/lib/engine/fund-projection";
import { fmtSigned, toneOf, CONF_TONE, JOURNAL_ACTION_CHOICES } from "./prediction-dialog-helpers";
import type { PredictionResponse, StockLongResponse } from "./prediction-dialog-types";
import {
  BandChart,
  MonthTable,
  SwingCard,
  AmountInput,
  WhatYouGetCard,
  HowItWorksCard,
  TripwiresCard,
  TripwireLockBanner,
  BandCompositionNote,
  ExpectationsGapStrip,
  PeadEventNote,
  EventEvidenceChips,
  NetOfCostCard,
  WhatDrivesThisCallCard,
  ConditionalScenariosCard,
  CrossHorizonWarning,
  SuggestedPositionCard,
  PersistedDistributionCard,
  PeakMarginsWarning,
  BiasNoteLine,
  IsotonicRecalibrationNote,
  SensitivityTornadoCard,
  PrimaryBandCard,
  ConformalBandCard,
  DisagreementCard,
  StackedEnsembleCard,
  RecencyEnsembleCard,
  RegimeShrinkNoteLine,
  TooLateStrip,
  WhatIfCard,
  WhatChangedStrip,
  LongModeContent,
  LumpsumRow,
  SipRow,
  StartingValuationCard,
  HoldingReadinessRow,
} from "./prediction-dialog-sections";

export function PredictionButton({ ticker, name, compact = false }: { ticker: string; name: string; compact?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [mode, setMode] = React.useState<"12m" | "long">("12m");
  const [data, setData] = React.useState<PredictionResponse | null>(null);
  const [longData, setLongData] = React.useState<StockLongResponse | null>(null);
  const [loadingMode, setLoadingMode] = React.useState<"12m" | "long" | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const [growthText, setGrowthText] = React.useState("");
  const [exitPeText, setExitPeText] = React.useState("");
  const [savingWhatIf, setSavingWhatIf] = React.useState(false);

  const start = React.useCallback((explicitMode?: "12m" | "long") => {

    const targetMode = explicitMode ?? mode;
    setLoadingMode(targetMode);
    setError(null);

    const url = targetMode === "long"
      ? `/api/prediction?ticker=${encodeURIComponent(ticker)}&mode=long`
      : `/api/prediction?ticker=${encodeURIComponent(ticker)}&monteCarlo=1&mcUncertainty=1&distribution=1`;
    fetch(url)
      .then((r) => r.json())
      .then((d: (PredictionResponse | StockLongResponse) & { error?: string }) => {
        if (d.error) throw new Error(d.error);
        if (targetMode === "long") {
          setLongData(d as StockLongResponse);
        } else {
          setData(d as PredictionResponse);
        }
      })
      .catch((err: unknown) => {
        setError(`Prediction failed — ${(err as Error).message}. Try again in a moment.`);
      })
      .finally(() => setLoadingMode(null));
  }, [ticker, mode]);

  const onOpen = () => {
    setOpen(true);
    if (mode === "12m" && !data && loadingMode === null) void start();
    if (mode === "long" && !longData && loadingMode === null) void start();
  };

  const switchMode = (next: "12m" | "long") => {
    setMode(next);
    setError(null);
    if (next === "12m" && !data) void start(next);
    if (next === "long" && !longData) void start(next);
  };

  const growthValue = Number(growthText);
  const exitPeValue = Number(exitPeText);
  const hasGrowthOverride = growthText.trim() !== "" && Number.isFinite(growthValue);
  const hasExitPeOverride = exitPeText.trim() !== "" && Number.isFinite(exitPeValue) && exitPeValue > 0;
  const overridesActive = hasGrowthOverride || hasExitPeOverride;

  const effectivePrediction = React.useMemo<ForwardPrediction | null>(() => {
    const base = data?.prediction ?? null;
    if (!base) return null;
    if (!overridesActive || !data?.rawInput) return base;
    try {
      const recomputed = predictForward({
        ...data.rawInput,

        monteCarloEnabled: true,
        mcInputUncertainty: true,
        driverOverrides: {
          fundamentalsRatePct: hasGrowthOverride ? growthValue : null,
          exitPe: hasExitPeOverride ? exitPeValue : null,
        },
      });
      return { ...recomputed, generatedAt: base.generatedAt };
    } catch {
      return base;
    }
  }, [data, overridesActive, hasGrowthOverride, hasExitPeOverride, growthValue, exitPeValue]);

  const suggestedBand = React.useMemo<SuggestedBand | null>(() => {
    const base = overridesActive ? (effectivePrediction ?? data?.prediction) : data?.prediction;
    const raw = data?.rawInput ?? null;
    if (!base || !base.usable || !raw) return null;
    const convictionScore = raw.investorConsensusScore ?? null;
    const bandHalfWidthAnnualPct =
      base.bandComposition?.finalHalfWidthPct ??
      (base.confidence === "HIGH" ? 15 : base.confidence === "MEDIUM" ? 18 : 24);
    return suggestedPositionBandPct({
      convictionScore,
      confidence: base.confidence,
      bandHalfWidthAnnualPct,
      liquidityTier: (raw.liquidityTier as SizingLiquidityTier | null) ?? null,
    });
  }, [data, effectivePrediction, overridesActive]);

  const resetWhatIf = () => {
    setGrowthText("");
    setExitPeText("");
  };

  const saveWhatIf = React.useCallback(() => {
    setSavingWhatIf(true);
    fetch("/api/prediction", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "save-what-if",
        ticker,
        growthPct: hasGrowthOverride ? growthValue : null,
        exitPe: hasExitPeOverride ? exitPeValue : null,
      }),
    })
      .then((r) => r.json())
      .then((d: { saved?: boolean; reason?: string; error?: string }) => {
        if (d.error) throw new Error(d.error);
        if (!d.saved) throw new Error(d.reason ?? "the scenario could not be saved");
        toast.success("Scenario saved to the ledger — the league table will judge it.");
      })
      .catch((err: unknown) => {
        toast.error(`Scenario save failed — ${(err as Error).message}.`);
      })
      .finally(() => setSavingWhatIf(false));
  }, [ticker, hasGrowthOverride, hasExitPeOverride, growthValue, exitPeValue]);

  const p = mode === "12m" ? (overridesActive ? (effectivePrediction ?? data?.prediction) : data?.prediction) : null;
  const lp = mode === "long" ? longData?.longProjection : null;

  return (
    <>
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "inline-flex items-center gap-2 rounded-md border border-amber-600/50 bg-amber-500/10 px-3 text-12 font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-amber-300",
          compact ? "h-7" : "h-9",
        )}
        title="A 12-month scenario and a 3–20-year path from this company's own saved research — model estimates, not promises"
      >
        <TrendingUp className={compact ? "h-3 w-3" : "h-4 w-4"} aria-hidden />
        Predict
      </button>

      <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
        <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto bg-term-bg p-0 sm:max-w-3xl sm:rounded-lg lg:max-w-4xl">
          <DialogHeader className="sticky top-0 z-10 border-b border-term-border bg-term-bg/95 px-4 py-3 pr-14 backdrop-blur">
            <DialogTitle className="flex flex-wrap items-center gap-2 text-15 font-semibold text-term-fg">
              {mode === "long" ? <CalendarRange className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden /> : <TrendingUp className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />}
              {mode === "long" ? "3–20 Year Projection" : "12-Month Forward Prediction"} — {name}
              {mode === "12m" && p?.usable && <Badge className={CONF_TONE[p.confidence]}>{p.confidence} confidence</Badge>}
              {mode === "12m" && p?.usable &&
                (p.liquidityTier === "micro" || p.liquidityTier === "illiquid") && (
                  <Badge
                    className="border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    title="Market cap and/or average daily traded value place this company in the thinnest liquidity tier — the model widens its bands and any position should be sized small"
                  >
                    {p.liquidityTier === "illiquid" ? "ILLIQUID — wide bands, size small" : "MICROCAP — wide bands, size small"}
                  </Badge>
                )}
              {mode === "long" && lp?.usable && <Badge className={CONF_TONE.MEDIUM}>MEDIUM confidence</Badge>}
            </DialogTitle>
            <DialogDescription className="mt-1 text-13 leading-relaxed text-term-subtle">
              {mode === "long"
                ? "A 20-year scenario, not a promise — assumptions fade toward long-run means on purpose, and the analogue study anchors the starting growth in what companies like this one actually did."
                : "An honest 12-month scenario computed from this company's own saved research — a model estimate, not a promise."}
              {mode === "12m" && p?.generatedAt ? ` Computed ${new Date(p.generatedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST.` : ""}
              {mode === "long" && lp?.generatedAt ? ` Computed ${new Date(lp.generatedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST.` : ""}
            </DialogDescription>
          </DialogHeader>

          <div className="flex px-4 pt-3">
            <span className="ml-auto flex items-center rounded-md border border-term-border bg-term-surface p-1" role="group" aria-label="Prediction horizon">
              <button
                type="button"
                onClick={() => switchMode("12m")}
                className={cn(
                  "rounded-md px-2 py-1 text-12 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  mode === "12m" ? "bg-amber-500/20 text-amber-700 dark:text-amber-300" : "text-term-faint hover:text-term-subtle",
                )}
                aria-pressed={mode === "12m"}
              >
                12 months
              </button>
              <button
                type="button"
                onClick={() => switchMode("long")}
                className={cn(
                  "rounded-md px-2 py-1 text-12 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  mode === "long" ? "bg-amber-500/20 text-amber-700 dark:text-amber-300" : "text-term-faint hover:text-term-subtle",
                )}
                aria-pressed={mode === "long"}
              >
                3–20 years
              </button>
            </span>
          </div>

          <div className="px-4 pb-6 pt-3">
            {loadingMode === mode && (
              <div className="flex flex-col items-center justify-center gap-3 py-12 text-center">
                <Loader2 className="h-7 w-7 animate-spin text-amber-600 dark:text-amber-400" />
                <p className="text-15 font-medium text-term-fg">
                  {mode === "long" ? "Reading the saved research and the analogue history…" : "Reading the saved research…"}
                </p>
                <p className="max-w-md text-13 leading-relaxed text-term-faint">Usually takes a second. You can close this — nothing is being downloaded.</p>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="mt-1 inline-flex h-9 items-center justify-center rounded-md border border-term-border bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  Close
                </button>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-3">
                <ShieldQuestion className="mt-1 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden />
                <p className="text-xs leading-relaxed text-rose-700 dark:text-rose-300">{error}</p>
              </div>
            )}

            {mode === "long" && longData && loadingMode !== "long" && <LongModeContent data={longData} />}
            {mode === "long" && !longData && loadingMode !== "long" && !error && (
              <div className="flex flex-col gap-2">
                <p className="text-13 leading-relaxed text-term-muted">
                  Projects this company 3 / 5 / 10 / 15 / 20 years ahead from EPS × a fading exit multiple, with the
                  analogue study anchoring the starting growth in what similar companies actually compounded.
                </p>
                <button
                  type="button"
                  onClick={() => void start()}
                  className="inline-flex h-9 w-fit items-center gap-2 rounded-md border border-amber-600/50 bg-amber-500/10 px-3 text-13 font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-amber-300"
                >
                  <CalendarRange className="h-4 w-4" aria-hidden />
                  Compute the 3–20-year projection
                </button>
              </div>
            )}

            {mode === "12m" && p && loadingMode !== "12m" && (
              <div className="space-y-4">
                <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                  {overridesActive ? "WHAT-IF SCENARIO — not the engine's call, not stored (until you save it). " : "Model estimate — "}
                  {p.disclaimer}
                </p>

                {p.tripwireLock?.locked && <TripwireLockBanner lock={p.tripwireLock} />}

                {data?.crossHorizon && <CrossHorizonWarning cross={data.crossHorizon} />}

                {data?.lastDiff && <WhatChangedStrip diff={data.lastDiff} />}

                {!p.usable && (
                  <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-3 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                    {p.insufficientReason ?? "Not enough linked data to compute a defensible path."}
                    <span className="mt-1 block text-term-faint">
                      Run AI deep research or refresh this stock&apos;s data first — the prediction only uses verified
                      saved data and never guesses.
                    </span>
                    <span className="mt-1 block text-term-faint">
                      This refusal is recorded in the ledger — honest refusals are counted, never hidden.
                    </span>
                  </div>
                )}

                {p.usable && (
                  <>
                    {p.expectationsGap && <ExpectationsGapStrip gap={p.expectationsGap} />}
                    <TooLateStrip tooLate={data?.tooLate} gap={p.expectationsGap} cycle={p.cycleWarning} />
                    {p.cycleWarning?.peakAssumption && <PeakMarginsWarning cycle={p.cycleWarning} />}
                    <BandChart months={p.months} drawdownLine={p.drawdownLine} />
                    {p.bandComposition && <BandCompositionNote comp={p.bandComposition} />}
                    {!overridesActive && data?.primaryBand && (
                      <PrimaryBandCard b={data.primaryBand} />
                    )}
                    {p.peadEffect && <PeadEventNote effect={p.peadEffect} />}
                    {p.decomposition && <WhatDrivesThisCallCard d={p.decomposition} />}
                    {p.netOfCost && p.dividendBasis && <NetOfCostCard n={p.netOfCost} db={p.dividendBasis} />}
                    {p.conditionalScenarios && <ConditionalScenariosCard cs={p.conditionalScenarios} />}
                    {!overridesActive && data?.sensitivity && data.sensitivity.rows.length > 0 && (
                      <SensitivityTornadoCard t={data.sensitivity} />
                    )}
                    {!overridesActive && data?.conformalBand && (
                      <ConformalBandCard b={data.conformalBand} />
                    )}
                    {!overridesActive && data?.disagreement && (
                      <DisagreementCard d={data.disagreement} />
                    )}
                    {!overridesActive && data?.stackedEnsemble && (
                      <StackedEnsembleCard s={data.stackedEnsemble} />
                    )}
                    {!overridesActive && data?.recencyEnsemble?.usable && (
                      <RecencyEnsembleCard r={data.recencyEnsemble} />
                    )}
                    {p.regimeShrinkAppliedPct != null && (
                      <RegimeShrinkNoteLine shrinkPct={p.regimeShrinkAppliedPct} />
                    )}
                    {p.biasAppliedPct != null && <BiasNoteLine bias={p.biasAppliedPct} />}
                    {p.stackedAppliedPct != null && (
                      <div className="rounded-md border border-term-border bg-term-faint/40 px-3 py-2">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <Layers className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
                          <span className="text-12 font-semibold text-term-subtle">Stacked-ensemble correction</span>
                          <span className={cn("font-mono text-12 font-semibold", toneOf(p.stackedAppliedPct))}>{fmtSigned(p.stackedAppliedPct)}/yr</span>
                          <span className="text-12 leading-relaxed text-term-faint">
                            (the NNLS method stack&apos;s crowd blend vs this engine&apos;s own call, quarter-weighted and clamped
                            ±5%/yr; a labelled adjustment, never a hidden row)
                          </span>
                        </div>
                      </div>
                    )}
                    {data?.recalibration?.used && p.isotonicRecalibration && (
                      <IsotonicRecalibrationNote echo={p.isotonicRecalibration} />
                    )}
                    <WhatYouGetCard p={p} price={data?.inputs?.price as number | null ?? null} />
                    <SuggestedPositionCard band={suggestedBand} />
                    <PersistedDistributionCard d={data?.distribution ?? null} />
                    {data?.rawInput && (
                      <WhatIfCard
                        engineGrowth={data.prediction.fundamentalsRatePct}
                        enginePe={data.rawInput.pe ?? null}
                        engineBasePct={data.prediction.months[11]?.basePct ?? null}
                        growthText={growthText}
                        exitPeText={exitPeText}
                        onGrowth={setGrowthText}
                        onExitPe={setExitPeText}
                        onReset={resetWhatIf}
                        overridesActive={overridesActive}
                        effective={effectivePrediction}
                        onSave={() => void saveWhatIf()}
                        saving={savingWhatIf}
                      />
                    )}
                    {data?.tripwires && <TripwiresCard report={data.tripwires} />}
                    <MonthTable months={p.months} />
                    {p.swing && <SwingCard p={p.swing} />}
                    <HowItWorksCard factors={p.factorContributions ?? []} />
                    {p.eventTiltCalibration?.length ? <EventEvidenceChips rows={p.eventTiltCalibration} /> : null}
                    {p.assumptions.length > 0 && (
                      <section>
                        <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold text-term-subtle">
                          <Sigma className="h-4 w-4" aria-hidden /> Assumptions — every driver, with its numbers
                        </h3>
                        <ul className="space-y-1">
                          {p.assumptions.map((a, i) => (
                            <li key={i} className="flex gap-2 text-xs leading-relaxed text-term-muted">
                              <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-amber-600/60 dark:bg-amber-500/60" aria-hidden />
                              {a}
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function LogDecisionButton({ ticker, name, compact = false }: { ticker: string; name: string; compact?: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [action, setAction] = React.useState<"BUY" | "SELL" | "ADD" | "REDUCE">("BUY");
  const [qtyText, setQtyText] = React.useState("");
  const [priceText, setPriceText] = React.useState("");
  const [conviction, setConviction] = React.useState(3);
  const [thesis, setThesis] = React.useState("");
  const [linkToday, setLinkToday] = React.useState(true);
  const [saving, setSaving] = React.useState(false);

  const submit = React.useCallback(() => {
    if (saving) return;
    if (!thesis.trim()) {
      toast.error("Write the thesis first — one honest line is enough, but the journal entry IS the reason.");
      return;
    }
    setSaving(true);
    const qty = Number(qtyText);
    const price = Number(priceText);
    fetch("/api/decision-journal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ticker,
        action,
        conviction,
        thesisNote: thesis.trim(),
        linkPrediction: linkToday,
        ...(qtyText.trim() !== "" && Number.isFinite(qty) && qty > 0 ? { qty } : {}),
        ...(priceText.trim() !== "" && Number.isFinite(price) && price > 0 ? { price } : {}),
      }),
    })
      .then((r) => r.json())
      .then((d: { entry?: unknown; linked?: { dateKey: string } | null; note?: string; error?: string }) => {
        if (d.error) throw new Error(d.error);
        toast.success(
          d.linked
            ? `Decision logged — ${ticker} ${action} · linked to the machine's call of ${d.linked.dateKey}.`
            : `Decision logged — ${ticker} ${action} (no linked prediction on record; the entry stands on its written thesis).`,
        );
        setOpen(false);
        setQtyText("");
        setPriceText("");
        setThesis("");
        setConviction(3);
        setLinkToday(true);
      })
      .catch((err: unknown) => {
        toast.error(`Could not log the decision — ${(err as Error).message}.`);
      })
      .finally(() => setSaving(false));
  }, [ticker, action, conviction, thesis, qtyText, priceText, linkToday, saving]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn(
          "inline-flex items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300",
          compact ? "h-7" : "h-9",
        )}
        title="Write this decision into the journal — the action, your conviction and the reason, linked to today's stored prediction. You grade it yourself later; nothing is auto-executed."
      >
        <PenLine className={compact ? "h-3 w-3" : "h-4 w-4"} aria-hidden />
        Log decision
      </button>

      <Dialog open={open} onOpenChange={(o) => !o && setOpen(false)}>
        <DialogContent className="max-h-[88vh] gap-0 overflow-y-auto bg-term-bg p-0 sm:max-w-lg sm:rounded-lg">
          <DialogHeader className="sticky top-0 z-10 border-b border-term-border bg-term-bg px-4 py-3 pr-14">
            <DialogTitle className="flex items-center gap-2 text-15 font-semibold text-term-fg">
              <PenLine className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
              Log this decision — {name}
            </DialogTitle>
            <DialogDescription className="mt-1 text-13 leading-relaxed text-term-subtle">
              A journal, not a trading terminal: this records what you decided and why, beside what the machine said
              today. Delivery-based decisions only — nothing is ever auto-executed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 px-4 pb-6 pt-3">
            <div>
              <p className="mb-2 text-12 font-semibold text-term-subtle">Action</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="The action">
                {JOURNAL_ACTION_CHOICES.map((a) => (
                  <button
                    key={a.v}
                    type="button"
                    onClick={() => setAction(a.v)}
                    aria-pressed={action === a.v}
                    title={a.hint}
                    className={cn(
                      "rounded-md border px-3 py-1 text-13 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      action === a.v
                        ? a.v === "BUY" || a.v === "ADD"
                          ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                          : "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                        : "border-term-border-strong text-term-muted hover:text-term-fg",
                    )}
                  >
                    {a.v}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1 block text-12 font-semibold text-term-subtle">Quantity <span className="font-normal text-term-faint">(optional)</span></span>
                <input
                  value={qtyText}
                  onChange={(e) => setQtyText(e.target.value)}
                  inputMode="decimal"
                  placeholder="e.g. 25"
                  className="h-9 w-full rounded-md border border-input bg-term-surface px-3 font-mono text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              </label>
              <label className="block">
                <span className="mb-1 block text-12 font-semibold text-term-subtle">Price ₹ <span className="font-normal text-term-faint">(optional)</span></span>
                <input
                  value={priceText}
                  onChange={(e) => setPriceText(e.target.value)}
                  inputMode="decimal"
                  placeholder="e.g. 1412.5"
                  className="h-9 w-full rounded-md border border-input bg-term-surface px-3 font-mono text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              </label>
            </div>

            <div>
              <p className="mb-2 text-12 font-semibold text-term-subtle">
                Conviction <span className="font-normal text-term-faint">— how many stars, honestly (1 = a punt, 5 = would add on a 30% fall)</span>
              </p>
              <div className="flex items-center gap-1" role="group" aria-label="Conviction stars">
                {[1, 2, 3, 4, 5].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setConviction(s)}
                    aria-pressed={conviction === s}
                    aria-label={`${s} star${s === 1 ? "" : "s"}`}
                    className={cn(
                      "rounded-md p-1 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      s <= conviction ? "text-amber-500" : "text-term-border-strong hover:text-term-faint",
                    )}
                  >
                    <Star className="h-5 w-5" aria-hidden />
                  </button>
                ))}
                <span className="ml-2 font-mono text-12 text-term-muted">{conviction}/5</span>
              </div>
            </div>

            <label className="block">
              <span className="mb-1 block text-12 font-semibold text-term-subtle">
                The thesis — why this decision, in your own words <span className="font-normal text-term-faint">(required)</span>
              </span>
              <textarea
                value={thesis}
                onChange={(e) => setThesis(e.target.value)}
                rows={3}
                placeholder="e.g. Compounding intact, order book at 3x revenue, the drawdown is sector noise not company trouble — buying the dip the thesis explains."
                className="w-full rounded-md border border-input bg-term-surface px-3 py-2 text-13 leading-relaxed text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </label>

            <label className="flex items-start gap-2 rounded-md border border-term-border bg-term-faint/40 px-3 py-2">
              <input
                type="checkbox"
                checked={linkToday}
                onChange={(e) => setLinkToday(e.target.checked)}
                className="mt-1 h-4 w-4 accent-primary"
              />
              <span className="text-12 leading-relaxed text-term-muted">
                <span className="font-semibold text-term-subtle">Link today&apos;s prediction</span> — store what the machine
                said on/before this decision (the same-day 12-month call, else the nearest within 7 days before it), so
                the journal can later show your decision beside the machine&apos;s call. The grade is yours, never the
                machine&apos;s.
              </span>
            </label>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="inline-flex h-9 items-center rounded-md border border-term-border bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={saving}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/15 px-4 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <PenLine className="h-4 w-4" aria-hidden />}
                Log the decision
              </button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function FundProjectionPanel({ fundId, schemeName }: { fundId: string; schemeName: string }) {
  const [mode, setMode] = React.useState<"12m" | "long">("12m");
  const [data, setData] = React.useState<{ projection: FundProjection; holdingsLinked: number; holdingsTotal: number } | null>(null);
  const [longData, setLongData] = React.useState<{
    projection: FundLongProjection;
    holdingsLinked: number;
    holdingsTotal: number;
    flaggedCount: number;
    unresolvedCount: number;
  } | null>(null);
  const [loadingMode, setLoadingMode] = React.useState<"12m" | "long" | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [savedAt, setSavedAt] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const [lumpsumAmt, setLumpsumAmt] = React.useState(100000);
  const [sipMonthly, setSipMonthly] = React.useState(10000);

  const start = React.useCallback(() => {
    setLoadingMode(mode);
    setError(null);
    const url = mode === "long"
      ? `/api/prediction?fund=${encodeURIComponent(fundId)}&mode=long`
      : `/api/prediction?fund=${encodeURIComponent(fundId)}`;
    fetch(url)
      .then((r) => r.json())
      .then(
        (d: {
          projection: FundProjection & FundLongProjection;
          holdingsLinked: number;
          holdingsTotal: number;
          flaggedCount?: number;
          unresolvedCount?: number;
          error?: string;
        }) => {
          if (d.error) throw new Error(d.error);
          if (mode === "long") {
            setLongData({
              projection: d.projection as FundLongProjection,
              holdingsLinked: d.holdingsLinked,
              holdingsTotal: d.holdingsTotal,
              flaggedCount: d.flaggedCount ?? 0,
              unresolvedCount: d.unresolvedCount ?? 0,
            });
          } else {
            setData({ projection: d.projection as FundProjection, holdingsLinked: d.holdingsLinked, holdingsTotal: d.holdingsTotal });
          }
        },
      )
      .catch((err: unknown) => {
        setError(`Projection failed — ${(err as Error).message}.`);
      })
      .finally(() => setLoadingMode(null));
  }, [fundId, mode]);

  const save = React.useCallback(() => {
    setSaving(true);
    setError(null);
    fetch("/api/prediction", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fund: fundId, mode: "long" }),
    })
      .then((r) => r.json())
      .then((d: { ok?: boolean; computedAt?: string; error?: string }) => {
        if (d.error || !d.ok) throw new Error(d.error ?? "save failed");
        setSavedAt(d.computedAt ?? null);
      })
      .catch((err: unknown) => {
        setError(`Save failed — ${(err as Error).message}.`);
      })
      .finally(() => setSaving(false));
  }, [fundId]);

  const pr = data?.projection;
  const lp = longData?.projection;

  const scaledHorizons: HorizonPoint[] = React.useMemo(
    () => (lp?.horizons ?? []).map((h) => rescaleHorizon(h, lumpsumAmt, sipMonthly)),
    [lp, lumpsumAmt, sipMonthly],
  );

  const monthsAsPoints: MonthPoint[] = React.useMemo(
    () => (pr?.months ?? []).map((m) => ({ ...m, priceBear: null, priceBase: null, priceBull: null })),
    [pr],
  );

  return (
    <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <TrendingUp className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">
          {mode === "long" ? "Fund projection — 5 to 50 years (all holdings)" : "12-Month projection (model estimate)"}
        </span>
        <div className="ml-auto flex items-center rounded-md border border-term-border bg-term-surface p-1" role="group" aria-label="Projection horizon">
          <button
            type="button"
            onClick={() => { setMode("12m"); setError(null); }}
            className={cn(
              "rounded-md px-2 py-1 text-12 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              mode === "12m" ? "bg-amber-500/20 text-amber-700 dark:text-amber-300" : "text-term-faint hover:text-term-subtle",
            )}
            aria-pressed={mode === "12m"}
          >
            12 months
          </button>
          <button
            type="button"
            onClick={() => { setMode("long"); setError(null); }}
            className={cn(
              "rounded-md px-2 py-1 text-12 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              mode === "long" ? "bg-amber-500/20 text-amber-700 dark:text-amber-300" : "text-term-faint hover:text-term-subtle",
            )}
            aria-pressed={mode === "long"}
          >
            5–50 years
          </button>
        </div>
        {mode === "12m" && pr?.usable && <Badge className={CONF_TONE[pr.conviction]}>{pr.conviction} conviction</Badge>}
        {mode === "12m" && pr && (
          <span className="font-mono text-12 text-term-subtle" title="Share of portfolio weight with linked per-stock analysis">
            coverage {pr.coveragePct.toFixed(0)}%
          </span>
        )}
        {mode === "long" && lp?.usable && (
          <span className="font-mono text-12 text-term-subtle" title="Share of portfolio weight with holding-level predictions">
            ready weight {lp.coverage.readyWeightPct.toFixed(0)}%
          </span>
        )}
      </div>

      {((mode === "12m" && !data) || (mode === "long" && !longData)) && loadingMode !== mode && !error && (
        <div className="flex flex-col gap-2">
          <p className="text-13 leading-relaxed text-term-muted">
            {mode === "long" ? (
              <>
                Projects the fund 5 / 10 / 15 / … / 50 years ahead from <span className="font-semibold text-term-fg">all holdings</span> —
                holdings with thin data are flagged (never skipped) and their share is anchored on the fund&apos;s own past
                returns. Separate one-time and monthly sections with editable amounts, bear / base / bull.
              </>
            ) : (
              <>
                Blends each holding&apos;s own saved per-stock analysis by weight (minus the fund&apos;s expenses) into a 1–12
                month path. Uses only what is already saved — no internet needed.
              </>
            )}
          </p>
          <button
            type="button"
            onClick={() => void start()}
            className="inline-flex h-9 w-fit items-center gap-2 rounded-md border border-amber-600/50 bg-amber-500/10 px-3 text-13 font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-amber-300"
          >
            {mode === "long" ? <Sigma className="h-4 w-4" aria-hidden /> : <TrendingUp className="h-4 w-4" aria-hidden />}
            {mode === "long" ? "Compute 5–50-year projection" : "Compute 12-month projection"} — {schemeName.length > 28 ? `${schemeName.slice(0, 28)}…` : schemeName}
          </button>
        </div>
      )}

      {loadingMode === mode && (
        <div className="flex items-center gap-2 py-6 text-xs text-term-subtle">
          <Loader2 className="h-4 w-4 animate-spin text-amber-600 dark:text-amber-400" aria-hidden />
          {mode === "long" ? "Checking every holding's readiness and computing the long horizons…" : "Computing the portfolio path from holdings…"}
        </div>
      )}

      {error && <p className="text-xs leading-relaxed text-rose-700 dark:text-rose-300">{error}</p>}

      {mode === "long" && lp && loadingMode !== "long" && (
        <div className="space-y-3">
          {!lp.usable ? (
            <p className="text-xs leading-relaxed text-rose-700 dark:text-rose-300">
              {lp.insufficientReason ?? "Not enough holding-level data to project defensibly."}
              <span className="mt-1 block text-term-faint">
                Deep-sweep the fund first so its holdings and NAV history exist, then retry.
              </span>
            </p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3 font-mono text-12 tabular-nums">
                <div>
                  <p className="text-12 text-term-faint">Base / year (net)</p>
                  <p className={cn("font-semibold", toneOf(lp.basePct))}>{fmtSigned(lp.basePct)}</p>
                </div>
                <div>
                  <p className="text-12 text-term-faint">Bear / year</p>
                  <p className={toneOf(lp.bearPct)}>{fmtSigned(lp.bearPct)}</p>
                </div>
                <div>
                  <p className="text-12 text-term-faint">Bull / year</p>
                  <p className={toneOf(lp.bullPct)}>{fmtSigned(lp.bullPct)}</p>
                </div>
              </div>

              {lp.benchmark && (
                <div className="rounded-md border border-teal-500/30 bg-teal-500/5 px-3 py-2">
                  <p className="flex items-start gap-2 text-12 leading-relaxed text-term-muted">
                    <Scale className="mt-1 h-3 w-3 shrink-0 text-teal-600/80 dark:text-teal-400/80" aria-hidden />
                    <span>
                      <span className="font-semibold text-term-subtle">Benchmark {lp.benchmark.name} — </span>
                      {lp.benchmark.note}
                    </span>
                  </p>
                </div>
              )}

              <div className="rounded-md border border-teal-500/30 bg-teal-500/5 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-12 font-semibold text-term-subtle">Lumpsum — invest once</span>
                  <span className="font-mono text-12 text-term-faint" title="Final value = amount × (1 + rate)^years, bear/base/bull rates above">
                    (1 + rate)<sup>years</sup>
                  </span>
                </div>
                <AmountInput label="One-time investment" value={lumpsumAmt} onChange={setLumpsumAmt} chips={[50000, 100000, 500000, 1000000, 10000000]} />
                <div className="mt-2 max-h-72 overflow-y-auto scrollbar rounded-md border border-term-border">
                  <table className="w-full">
                    <caption className="sr-only">Lumpsum value at 5 to 50 year horizons (bear / base / bull) for the entered amount</caption>
                    <thead className="sticky top-0">
                      <tr className="bg-term-inset/50 text-12 text-term-faint">
                        <th scope="col" className="px-2 py-3 text-left font-semibold">Years</th>
                        <th scope="col" className="px-2 py-3 text-right font-semibold">Bear</th>
                        <th scope="col" className="px-2 py-3 text-right font-semibold">Base</th>
                        <th scope="col" className="px-2 py-3 text-right font-semibold">Bull</th>
                        <th scope="col" className="px-2 py-3 text-right font-semibold" title="Growth multiple of your amount, base case">×base</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scaledHorizons.map((h) => (
                        <LumpsumRow key={h.years} h={h} />
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-12 font-semibold text-term-subtle">SIP — invest every month</span>
                  <span className="text-12 text-term-faint" title="Annuity-due: each monthly instalment compounds for its remaining months">
                    annuity-due
                  </span>
                </div>
                <AmountInput label="Monthly investment" value={sipMonthly} onChange={setSipMonthly} chips={[5000, 10000, 25000, 50000, 100000]} suffix="/mo" />
                <div className="mt-2 max-h-72 overflow-y-auto scrollbar rounded-md border border-term-border">
                  <table className="w-full">
                    <caption className="sr-only">SIP value at 5 to 50 year horizons: total invested, bear/base/bull value and base growth</caption>
                    <thead className="sticky top-0">
                      <tr className="bg-term-inset/50 text-12 text-term-faint">
                        <th scope="col" className="px-2 py-3 text-left font-semibold">Years</th>
                        <th scope="col" className="px-2 py-3 text-right font-semibold" title="What you put in over the period (monthly × 12 × years)">Invested</th>
                        <th scope="col" className="px-2 py-3 text-right font-semibold">Bear</th>
                        <th scope="col" className="px-2 py-3 text-right font-semibold">Base</th>
                        <th scope="col" className="px-2 py-3 text-right font-semibold">Bull</th>
                        <th scope="col" className="px-2 py-3 text-right font-semibold" title="Base value − invested = compounding growth">Growth (base)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scaledHorizons.map((h) => (
                        <SipRow key={h.years} h={h} />
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">
                  Invested = monthly × 12 × years (your money); Growth = base value − invested (what compounding earned). Bear can sit below invested — that is the honest downside scenario.
                </p>
              </div>

              {lp.startingValuation ? (
                <StartingValuationCard sv={lp.startingValuation} lumpsumAmt={lumpsumAmt} sipMonthly={sipMonthly} />
              ) : (
                <div className="rounded-md border border-term-border bg-term-faint/40 p-3">
                  <div className="mb-2 flex items-center gap-2">
                    <Coins className="h-4 w-4 text-term-faint" aria-hidden />
                    <span className="text-12 font-semibold text-term-subtle">Starting valuation sensitivity — the price you start from</span>
                  </div>
                  <p className="text-xs leading-relaxed text-term-muted">
                    Not available yet — it needs this fund&apos;s resolved holdings to carry live P/E quotes and the live
                    universe P/E cross-section (≥ 50 quoted stocks). It fills as data arrives; nothing is guessed.
                  </p>
                </div>
              )}

              <div className="rounded-md border border-term-border bg-term-surface/60">
                <div className="flex flex-wrap items-center gap-2 border-b border-term-border/60 px-3 py-2">
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
                  <span className="text-12 font-semibold text-term-subtle">Holdings readiness</span>
                  <span className="font-mono text-12 text-term-faint">
                    {lp.coverage.totalHoldings} holdings · {lp.coverage.readyCount} ready · {lp.coverage.flaggedCount} flagged · {lp.coverage.unresolvedCount} unresolved — none skipped
                  </span>
                </div>
                <ul className="max-h-72 overflow-y-auto scrollbar px-3 py-1">
                  {lp.holdings.map((h, i) => (
                    <HoldingReadinessRow key={`${h.ticker ?? h.name}-${i}`} h={h} />
                  ))}
                </ul>
              </div>

              {lp.notes.length > 0 && (
                <ul className="space-y-1">
                  {lp.notes.map((n, i) => (
                    <li key={i} className="flex gap-2 text-12 leading-relaxed text-term-muted">
                      <Flag className="mt-1 h-3 w-3 shrink-0 text-amber-600/70 dark:text-amber-500/70" aria-hidden />
                      {n}
                    </li>
                  ))}
                </ul>
              )}
              {lp.assumptions.length > 0 && (
                <ul className="space-y-1 border-t border-term-border/60 pt-2">
                  {lp.assumptions.map((a, i) => (
                    <li key={i} className="flex gap-2 text-12 leading-relaxed text-term-muted">
                      <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-amber-600/60 dark:bg-amber-500/60" aria-hidden />
                      {a}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-12 leading-relaxed text-term-faint">Scenario projection — {lp.disclaimer}</p>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => void start()}
                  className="text-12 font-medium text-teal-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                >
                  Recompute
                </button>
                <button
                  type="button"
                  onClick={() => void save()}
                  disabled={saving}
                  className="inline-flex h-9 items-center gap-2 rounded-md border border-amber-600/50 bg-amber-500/10 px-3 text-13 font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-amber-300"
                  title="Computes again and saves the readiness check and all horizons"
                >
                  {saving ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <Sigma className="h-3 w-3" aria-hidden />}
                  {saving ? "Saving…" : "Save this projection"}
                </button>
                {savedAt && (
                  <span className="font-mono text-12 text-emerald-700 dark:text-emerald-300" role="status">
                    saved {new Date(savedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {mode === "12m" && pr && loadingMode !== "12m" && (
        <div className="space-y-3">
          {!pr.usable ? (
            <p className="text-xs leading-relaxed text-rose-700 dark:text-rose-300">
              {pr.insufficientReason ?? "Not enough linked holdings to project defensibly."}
              <span className="mt-1 block text-term-faint">Deep-sweep the fund first so holdings link to per-stock analysis.</span>
            </p>
          ) : (
            <>
              <BandChart months={monthsAsPoints} />
              <div className="grid grid-cols-3 gap-3 font-mono text-12 tabular-nums">
                <div>
                  <p className="text-12 text-term-faint">12m base</p>
                  <p className={cn("font-semibold", toneOf(pr.months[11]?.basePct))}>{fmtSigned(pr.months[11]?.basePct)}</p>
                </div>
                <div>
                  <p className="text-12 text-term-faint">12m bear</p>
                  <p className={toneOf(pr.months[11]?.bearPct)}>{fmtSigned(pr.months[11]?.bearPct)}</p>
                </div>
                <div>
                  <p className="text-12 text-term-faint">12m bull</p>
                  <p className={toneOf(pr.months[11]?.bullPct)}>{fmtSigned(pr.months[11]?.bullPct)}</p>
                </div>
              </div>
              {data && (
                <p className="text-12 text-term-subtle">
                  {data.holdingsLinked}/{data.holdingsTotal} holdings linked to per-stock analysis · bands widen honestly for the
                  unknown share.
                </p>
              )}
              {pr.assumptions.length > 0 && (
                <ul className="space-y-1 border-t border-term-border/60 pt-2">
                  {pr.assumptions.map((a, i) => (
                    <li key={i} className="flex gap-2 text-12 leading-relaxed text-term-muted">
                      <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-amber-600/60 dark:bg-amber-500/60" aria-hidden />
                      {a}
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-12 leading-relaxed text-term-faint">Model estimate — {pr.disclaimer}</p>
              <button
                type="button"
                onClick={() => void start()}
                className="text-12 font-medium text-teal-700 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              >
                Recompute
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
