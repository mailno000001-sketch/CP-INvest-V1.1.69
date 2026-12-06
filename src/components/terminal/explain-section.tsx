"use client";

import * as React from "react";
import { SectionCard, Badge, Stat } from "./ui-bits";
import { cn } from "@/lib/utils";
import { Sparkles, ThumbsUp, ThumbsDown, TrendingUp, ShieldAlert, BookOpen, HelpCircle, Landmark } from "lucide-react";

interface PlainDriver {
  title: string;
  detail: string;
  positive: boolean;
}

interface PlainPillar {
  label: string;
  score: number | null;
  max: number;
  plain: string;
}

interface PlainMaster {
  investor: string;
  score: number | null;
  verdict: string;
  rulesMeasured: number | null;
  rulesPassed: number | null;
  plain: string;
}

interface ScoreExplanation {
  ticker: string;
  name: string;
  headline: string;
  scoreSummary: { iiScore: number | null; grade: string; verdict: string; confidence: string | null };
  overall: string;
  positives: PlainDriver[];
  negatives: PlainDriver[];
  pillars: PlainPillar[];
  masters: PlainMaster[];
  masterConsensus: { score: number | null; verdict: string; plain: string } | null;
  redFlags: Array<{ severity: string; message: string; plain: string }>;
  widerMasters: string | null;
  dataCaveat: string | null;
}

interface SwingExplanation {
  ticker: string;
  signal: string;
  conviction: string | null;
  headline: string;
  plain: string;
  bullets: string[];
  risks: string[];
  entry: string;
  stop: string;
  target: string;
  trend?: string | null;
  rsi14?: number | null;
  dataCaveat: string | null;
}

interface InvestmentExplanation {
  ticker: string;
  headline: string;
  ltis: number | null;
  ruleModeScorePct: number | null;
  mode: string | null;
  strictModesPassed: string[];
  gated: boolean;
  gateCount: number;
  exitVerdict: string | null;
  exitConviction: string | null;
  holdHorizonMonths: number | null;
  exitReasons: string[];
  exitGeneratedAtKey: string | null;
  plain: string;
  bullets: string[];
  risks: string[];
  dataCaveat: string | null;
}

interface ScopeExplanation {
  ticker: string;
  name: string;
  headline: string;
  plain: string;
  growthDrivers: PlainDriver[];
  growthHeadwinds: PlainDriver[];
  bullCase: string;
  bearCase: string;
  investmentThesis: string;
  horizon: string;
  valuationPlain: string;
  prediction: {
    basePct12m: number | null;
    bearPct12m: number | null;
    bullPct12m: number | null;
    confidence: string | null;
    plain: string;
  } | null;
  dataCaveat: string | null;
}

interface ExplainPayload {
  ok: boolean;
  score: ScoreExplanation;
  swing: SwingExplanation;
  scope: ScopeExplanation;
  investment?: InvestmentExplanation | null;
}

const SIGNAL_TONE: Record<string, string> = {
  BUY: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  WATCH: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  NONE: "border-term-border-strong bg-term-surface text-term-muted",
  "NOT ON BOARD": "border-term-border-strong bg-term-surface text-term-muted",
};

function DriverRow({ d }: { d: PlainDriver }) {
  return (
    <div className="flex gap-2">
      {d.positive ? (
        <ThumbsUp className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
      ) : (
        <ThumbsDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden />
      )}
      <div className="min-w-0">
        <p className="text-13 font-semibold text-term-fg">{d.title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-term-muted">{d.detail}</p>
      </div>
    </div>
  );
}

export function ExplainSection({ ticker }: { ticker: string }) {
  const [data, setData] = React.useState<ExplainPayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    setData(null);
    fetch(`/api/explain?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${r.status}`);
        }
        return r.json() as Promise<ExplainPayload>;
      })
      .then((d) => {
        if (ac.signal.aborted) return;
        setData(d);
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (ac.signal.aborted || (e as Error)?.name === "AbortError") return;
        setError((e as Error)?.message || "request failed");
        setLoading(false);
      });
    return () => ac.abort();
  }, [ticker]);

  if (loading) {
    return (
      <div className="rounded-lg border border-term-border bg-term-surface p-4 text-xs text-term-muted">
        Writing the plain-language explanation from the stored analysis…
      </div>
    );
  }
  if (error !== null || data === null) {
    return (
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
        Explanation unavailable — {error ?? "no computable result"}. The engine never invents a story; it only narrates what the stored data proves.
      </div>
    );
  }

  const { score, swing, scope, investment } = data;

  return (
    <div className="space-y-4">
      <SectionCard
        title="Why this score — in plain language"
        subtitle={score.headline}
        id="explain"
        actions={
          <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" title="Beginner-friendly translation of the technical score">
            <Sparkles className="mr-1 h-3 w-3" aria-hidden /> Plain-language engine
          </Badge>
        }
      >
        <p className="text-sm leading-relaxed text-term-fg">{score.overall}</p>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="DS score" value={score.scoreSummary.iiScore != null ? `${score.scoreSummary.iiScore}/100` : "—"} sub={`Grade: ${score.scoreSummary.grade}`} />
          <Stat
            label="Masters' consensus"
            value={score.masterConsensus?.score != null ? `${score.masterConsensus.score}/100` : "—"}
            sub={score.masterConsensus?.verdict ?? "not computable"}
          />
          <Stat label="Valuation" value={score.scoreSummary.verdict} sub="valuation engine's verdict" />
          <Stat label="Confidence" value={score.scoreSummary.confidence ?? "—"} sub="data-quality grade" />
        </div>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
            <p className="mb-2 text-13 font-semibold text-emerald-700 dark:text-emerald-300">What is going well</p>
            <div className="space-y-3">
              {score.positives.length > 0 ? (
                score.positives.map((d, i) => <DriverRow key={i} d={d} />)
              ) : (
                <p className="text-xs text-term-muted">No pillar scored strongly enough to call a positive — that itself is the message.</p>
              )}
            </div>
          </div>
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
            <p className="mb-2 text-13 font-semibold text-rose-700 dark:text-rose-300">What is dragging the score down</p>
            <div className="space-y-3">
              {score.negatives.length > 0 ? (
                score.negatives.map((d, i) => <DriverRow key={i} d={d} />)
              ) : (
                <p className="text-xs text-term-muted">No pillar scored weakly enough to call a negative.</p>
              )}
            </div>
          </div>
        </div>

        <div className="mt-4">
          <p className="mb-2 text-13 font-semibold text-term-subtle">The six pillars, one sentence each</p>
          <div className="space-y-1.5">
            {score.pillars.map((p) => (
              <details key={p.label} className="group rounded-md border border-term-border bg-term-inset/50 px-3 py-2">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-sm text-xs font-medium text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                  <span>{p.label}</span>
                  <span className="font-mono text-term-subtle">
                    {p.score != null ? `${p.score}/${p.max}` : "—"}
                  </span>
                </summary>
                <p className="mt-1.5 text-xs leading-relaxed text-term-muted">{p.plain}</p>
              </details>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <p className="mb-2 text-13 font-semibold text-term-subtle">What each investing master would say</p>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
            {score.masters.map((m) => (
              <div key={m.investor} className="rounded-md border border-term-border bg-term-inset/50 px-3 py-2" title={m.plain}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-term-fg">{m.investor}</span>
                  <span className="font-mono text-xs text-term-subtle">{m.score != null ? `${m.score}/100` : "—"}</span>
                </div>
                <p className="mt-0.5 text-11 leading-snug text-term-muted">{m.plain}</p>
              </div>
            ))}
          </div>
          {score.widerMasters && (
            <p className="mt-2 flex items-start gap-1.5 text-11 leading-relaxed text-term-faint">
              <HelpCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {score.widerMasters}
            </p>
          )}
        </div>

        {score.redFlags.length > 0 && (
          <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
            <p className="mb-2 flex items-center gap-1.5 text-13 font-semibold text-rose-700 dark:text-rose-300">
              <ShieldAlert className="h-3.5 w-3.5" aria-hidden /> Red flags, translated
            </p>
            <ul className="space-y-1.5">
              {score.redFlags.map((f, i) => (
                <li key={i} className="text-xs leading-relaxed text-term-muted">
                  <span className={cn("mr-1.5 font-semibold", f.severity === "high" ? "text-rose-700 dark:text-rose-300" : "text-amber-700 dark:text-amber-300")}>
                    {f.severity.toUpperCase()}
                  </span>
                  {f.plain}
                </li>
              ))}
            </ul>
          </div>
        )}

        {score.dataCaveat && (
          <p className="mt-3 flex items-start gap-1.5 text-11 leading-relaxed text-term-faint">
            <HelpCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {score.dataCaveat}
          </p>
        )}
      </SectionCard>

      <SectionCard
        title="Why the swing signal says what it says"
        subtitle={swing.headline}
        actions={
          <span className={cn("rounded-md border px-2 py-1 text-13 font-semibold", SIGNAL_TONE[swing.signal] ?? SIGNAL_TONE.NONE)}>
            <TrendingUp className="mr-1 inline h-3 w-3" aria-hidden /> {swing.signal}
          </span>
        }
      >
        <p className="text-sm leading-relaxed text-term-fg">{swing.plain}</p>

        {(swing.trend != null || swing.rsi14 != null) && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {swing.trend != null && (
              <Badge
                className={cn(
                  "border",
                  swing.trend === "UP"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : swing.trend === "DOWN"
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      : "border-term-border-strong bg-term-surface text-term-muted",
                )}
              >
                Trend {swing.trend}
              </Badge>
            )}
            {swing.rsi14 != null && (
              <Badge className="border-term-border-strong bg-term-surface text-term-muted">RSI {Math.round(swing.rsi14)}</Badge>
            )}
          </div>
        )}

        <div className="mt-3 grid grid-cols-3 gap-3">
          <Stat label="Entry window" value={swing.entry} sub="where the engine would buy" />
          <Stat label="Stop loss" value={swing.stop} sub="where the plan admits defeat" />
          <Stat label="Target" value={swing.target} sub="where the plan takes profit" />
        </div>

        {swing.bullets.length > 0 && (
          <div className="mt-3">
            <p className="mb-1.5 text-13 font-semibold text-term-subtle">The reasoning, step by step</p>
            <ul className="space-y-1.5">
              {swing.bullets.map((b, i) => (
                <li key={i} className="flex gap-1.5 text-xs leading-relaxed text-term-muted">
                  <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-teal-500" aria-hidden /> {b}
                </li>
              ))}
            </ul>
          </div>
        )}

        {swing.risks.length > 0 && (
          <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
            <p className="mb-1.5 text-13 font-semibold text-amber-700 dark:text-amber-300">What could go wrong</p>
            <ul className="space-y-1.5">
              {swing.risks.map((r, i) => (
                <li key={i} className="text-xs leading-relaxed text-term-muted">{r}</li>
              ))}
            </ul>
          </div>
        )}

        {swing.dataCaveat && (
          <p className="mt-3 flex items-start gap-1.5 text-11 leading-relaxed text-term-faint">
            <HelpCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {swing.dataCaveat}
          </p>
        )}
      </SectionCard>

      <SectionCard
        title="Future scope & investment thesis"
        subtitle={scope.headline}
        actions={
          <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" title="Why an investor might consider this stock, in plain terms">
            <BookOpen className="mr-1 h-3 w-3" aria-hidden /> Scope & thesis
          </Badge>
        }
      >
        <p className="text-sm leading-relaxed text-term-fg">{scope.plain}</p>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-teal-500/30 bg-teal-500/5 p-3">
            <p className="mb-2 text-13 font-semibold text-teal-700 dark:text-teal-300">Growth drivers — what could make it bigger</p>
            <div className="space-y-3">
              {scope.growthDrivers.length > 0 ? (
                scope.growthDrivers.map((d, i) => <DriverRow key={i} d={d} />)
              ) : (
                <p className="text-xs text-term-muted">No measurable growth driver on the stored data yet — fetch more data first.</p>
              )}
            </div>
          </div>
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
            <p className="mb-2 text-13 font-semibold text-amber-700 dark:text-amber-300">Headwinds — what could hold it back</p>
            <div className="space-y-3">
              {scope.growthHeadwinds.length > 0 ? (
                scope.growthHeadwinds.map((d, i) => <DriverRow key={i} d={d} />)
              ) : (
                <p className="text-xs text-term-muted">No measurable headwind on the stored data.</p>
              )}
            </div>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3">
            <p className="mb-1 text-13 font-semibold text-emerald-700 dark:text-emerald-300">Bull case</p>
            <p className="text-xs leading-relaxed text-term-muted">{scope.bullCase}</p>
          </div>
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
            <p className="mb-1 text-13 font-semibold text-rose-700 dark:text-rose-300">Bear case</p>
            <p className="text-xs leading-relaxed text-term-muted">{scope.bearCase}</p>
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-term-border bg-term-inset/50 p-3">
          <p className="text-13 font-semibold text-term-fg">Should you consider investing? (the engine's honest read)</p>
          <p className="mt-1 text-xs leading-relaxed text-term-muted">{scope.investmentThesis}</p>
          <p className="mt-2 text-xs leading-relaxed text-term-subtle">{scope.horizon}</p>
          <p className="mt-1 text-xs leading-relaxed text-term-subtle">{scope.valuationPlain}</p>
        </div>

        {scope.prediction && (
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="12M base case" value={scope.prediction.basePct12m != null ? `${scope.prediction.basePct12m >= 0 ? "+" : ""}${scope.prediction.basePct12m.toFixed(1)}%` : "—"} sub="forward engine's middle path" />
            <Stat label="12M bear case" value={scope.prediction.bearPct12m != null ? `${scope.prediction.bearPct12m.toFixed(1)}%` : "—"} sub="if things go wrong" />
            <Stat label="12M bull case" value={scope.prediction.bullPct12m != null ? `${scope.prediction.bullPct12m >= 0 ? "+" : ""}${scope.prediction.bullPct12m.toFixed(1)}%` : "—"} sub="if things go right" />
            <Stat label="Confidence" value={scope.prediction.confidence ?? "—"} sub="prediction engine's own grade" />
          </div>
        )}

        {scope.dataCaveat && (
          <p className="mt-3 flex items-start gap-1.5 text-11 leading-relaxed text-term-faint">
            <HelpCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {scope.dataCaveat}
          </p>
        )}
      </SectionCard>

      {investment && (
        <SectionCard
          title="The long-term investment engine's read — in plain language"
          subtitle={investment.headline}
          actions={
            <span
              className={cn(
                "rounded-md border px-2 py-1 text-13 font-semibold",
                investment.exitVerdict?.toUpperCase().includes("EXIT")
                  ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                  : investment.gated
                    ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : (investment.ltis ?? 0) >= 60
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      : "border-term-border-strong bg-term-surface text-term-muted",
              )}
            >
              <Landmark className="mr-1 inline h-3 w-3" aria-hidden />
              {investment.exitVerdict ?? (investment.ltis != null ? `LTIS ${investment.ltis}/100` : "no stored read")}
            </span>
          }
        >
          <p className="text-sm leading-relaxed text-term-fg">{investment.plain}</p>

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Long-term score" value={investment.ltis != null ? `${investment.ltis}/100` : "—"} sub="the rule ranker's weighted verdict" />
            <Stat label="Rule-mode pass" value={investment.ruleModeScorePct != null ? `${investment.ruleModeScorePct}%` : "—"} sub="binary rules cleared" />
            <Stat label="Exit verdict" value={investment.exitVerdict ?? "—"} sub={investment.exitConviction ?? "the exit engine's current read"} />
            <Stat label="Re-check in" value={investment.holdHorizonMonths != null ? `${investment.holdHorizonMonths} mo` : "—"} sub="engine's review horizon" />
          </div>

          {investment.gated && (
            <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/5 p-3">
              <p className="flex items-center gap-1.5 text-13 font-semibold text-rose-700 dark:text-rose-300">
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden /> Hard gates tripped ({investment.gateCount}) — the score is transparency, not a recommendation
              </p>
            </div>
          )}

          {investment.strictModesPassed.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {investment.strictModesPassed.map((m) => (
                <Badge key={m} className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300">{m}</Badge>
              ))}
            </div>
          )}

          {investment.bullets.length > 0 && (
            <div className="mt-3">
              <p className="mb-1.5 text-13 font-semibold text-term-subtle">The reasoning, step by step</p>
              <ul className="space-y-1.5">
                {investment.bullets.map((b, i) => (
                  <li key={i} className="flex gap-1.5 text-xs leading-relaxed text-term-muted">
                    <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-teal-500" aria-hidden /> {b}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {investment.risks.length > 0 && (
            <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
              <p className="mb-1.5 text-13 font-semibold text-amber-700 dark:text-amber-300">What to watch</p>
              <ul className="space-y-1.5">
                {investment.risks.map((r, i) => (
                  <li key={i} className="text-xs leading-relaxed text-term-muted">{r}</li>
                ))}
              </ul>
            </div>
          )}

          {investment.dataCaveat && (
            <p className="mt-3 flex items-start gap-1.5 text-11 leading-relaxed text-term-faint">
              <HelpCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {investment.dataCaveat}
              {investment.exitGeneratedAtKey ? ` Latest stored exit read from ${investment.exitGeneratedAtKey}.` : ""}
            </p>
          )}
        </SectionCard>
      )}
    </div>
  );
}
