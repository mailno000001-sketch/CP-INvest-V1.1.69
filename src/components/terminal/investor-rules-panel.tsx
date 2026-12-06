"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { rfCiteTooltip } from "./ui-bits";
import type { InvestorRulesSummary, PeterLynchResult, InvestorScoreRow, SaurabhMukherjeaResult, JoelGreenblattResult, ScoringHonestyResult } from "@/lib/engine/types";
import { latestMasterDelta, MASTER_KIND_LABELS, type MasterScoreSnapshot } from "@/lib/engine/score-changelog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ChevronDown, Check, X, Minus, Users, ShieldAlert, TrendingUp, TrendingDown, History, BarChart3 } from "lucide-react";
import { fmtNum, fmtX } from "@/lib/format";

function scoreTone(score: number | null): string {
  if (score === null) return "border-term-border-strong bg-term-inset text-term-faint";
  if (score >= 70) return "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (score >= 50) return "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300";
  return "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300";
}

function scoreBarTone(score: number | null): string {
  if (score === null) return "bg-term-faintest";
  if (score >= 70) return "bg-emerald-500";
  if (score >= 50) return "bg-amber-500";
  return "bg-rose-500";
}

function ScoreBar({ score }: { score: number | null }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-md bg-term-faint" role="img" aria-label={score === null ? "score unavailable" : `score ${score} of 100`}>
      <div className={cn("h-full rounded-md transition-colors", scoreBarTone(score))} style={score === null ? { width: "0%" } : { width: `${score}%` }} />
    </div>
  );
}

function fmtSignedDelta(d: number): string {
  const n = Math.abs(d) % 1 === 0 ? Math.abs(d).toString() : Math.abs(d).toFixed(1);
  return `${d < 0 ? "−" : "+"}${n}`;
}

function TrendArrow({ delta, kindLabel }: { delta: number | null; kindLabel: string }) {
  if (delta === null) {
    return (
      <span
        className="inline-flex items-center gap-1 font-mono text-12 text-term-faint"
        title={`${kindLabel}: arrows start once two daily snapshots exist — the daily master pass writes one per IST day`}
      >
        <Minus className="h-3 w-3" aria-hidden /> —
      </span>
    );
  }
  const tone = delta > 0 ? "text-emerald-700 dark:text-emerald-300" : delta < 0 ? "text-rose-700 dark:text-rose-300" : "text-term-faint";
  const Icon = delta > 0 ? TrendingUp : delta < 0 ? TrendingDown : Minus;
  return (
    <span
      className={cn("inline-flex items-center gap-1 font-mono text-12 font-semibold tabular-nums", tone)}
      title={`${kindLabel}: ${fmtSignedDelta(delta)} between the last two daily score snapshots`}
    >
      <Icon className="h-3 w-3" aria-hidden /> {fmtSignedDelta(delta)}
    </span>
  );
}

function rowConfidence(score: number | null, rulesMeasured: number | null): "A" | "B" | "C" {
  if (score === null) return "C";
  return (rulesMeasured ?? 0) >= 8 ? "A" : "B";
}

function RowConfidenceChip({ score, rulesMeasured }: { score: number | null; rulesMeasured: number | null }) {
  const grade = rowConfidence(score, rulesMeasured);
  const why =
    grade === "A"
      ? `Well-measured: this master's score rests on ${rulesMeasured} measurable rules — a thick evidence base.`
      : grade === "B"
        ? `Scored, but on only ${rulesMeasured ?? 0} measurable rule${(rulesMeasured ?? 0) === 1 ? "" : "s"} — read the score as a thinner verdict (8+ rules earns the A letter).`
        : "Data gap: this master's rules could not be measured on the stored statements — the score is withheld, never guessed.";
  return (
    <span
      className={cn(
        "rounded-md border px-1 py-1 font-mono text-11 font-semibold leading-none",
        grade === "A"
          ? "border-teal-600/50 bg-teal-500/10 text-teal-700 dark:text-teal-300"
          : grade === "B"
            ? "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
            : "border-term-border-strong bg-term-inset text-term-faint"
      )}
      title={`Measurement confidence ${grade} — ${why}`}
    >
      {grade}
    </span>
  );
}

function InvestorRow({ r, trendDelta }: { r: InvestorScoreRow; trendDelta: number | null }) {
  return (
    <div className="py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className="text-13 font-semibold text-term-fg">{r.investor}</p>
          <p className="text-13 leading-snug text-term-faint">{r.approach}</p>
        </div>
        <div className="flex items-center gap-2">
          <TrendArrow delta={trendDelta} kindLabel={r.investor} />
          {r.rulesMeasured !== null && (
            <span className="font-mono text-12 text-term-faint" title="rules measured · rules passed">
              {r.rulesPassed ?? 0}/{r.rulesMeasured}
            </span>
          )}
          <RowConfidenceChip score={r.score} rulesMeasured={r.rulesMeasured} />
          <span className={cn("rounded-md border px-2 py-1 font-mono text-13 font-semibold tabular-nums", scoreTone(r.score))} title={r.verdict}>
            {r.score === null ? "—" : r.score}
          </span>
        </div>
      </div>
      <div className="mt-2">
        <ScoreBar score={r.score} />
      </div>
      <p className="mt-1 text-13 text-term-subtle">{r.verdict}</p>
    </div>
  );
}

interface CheckLike {
  id: string;
  name: string;
  pass: boolean | null;
  actual: string;
  threshold: string;
  note: string;

  cite?: string;
}

function RuleChecklistRow({ c }: { c: CheckLike }) {
  return (
    <li className="flex items-start gap-2 py-2">
      <span className="mt-1 shrink-0" aria-hidden>
        {c.pass === true ? (
          <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
        ) : c.pass === false ? (
          <X className="h-4 w-4 text-rose-600 dark:text-rose-400" />
        ) : (
          <Minus className="h-4 w-4 text-term-faint" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-mono text-12 text-term-faint">
            {c.id}
            {c.cite ? <span title={rfCiteTooltip(c.cite)}> · {c.cite}</span> : null}
          </span>
          <span className="text-12 font-medium text-term-fg">{c.name}</span>
          <span className="font-mono text-12 text-term-faint">{c.threshold}</span>
        </span>
        <span className={cn("block text-13 leading-snug", c.pass === null ? "text-term-faint" : "text-term-muted")}>{c.actual}</span>
        <span className="block text-12 leading-snug text-term-faint">{c.note}</span>
      </span>
    </li>
  );
}

function MasterChecklist({
  title,
  intro,
  checks,
  principles,
  score,
  verdict,
  why,
}: {
  title: string;
  intro: string;
  checks: CheckLike[];
  principles?: { id: string; text: string; source: string }[];
  score: number | null;
  verdict: string;
  why: string;
}) {
  const passed = checks.filter((c) => c.pass === true).length;
  const failed = checks.filter((c) => c.pass === false).length;
  const gaps = checks.filter((c) => c.pass === null).length;
  const firstCited = checks.find((c) => c.cite);
  const citedCount = checks.filter((c) => c.cite).length;
  return (
    <Collapsible className="rounded-lg border border-term-border bg-term-surface">
      <CollapsibleTrigger className="group flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="flex items-center gap-2">
          <span className={cn("rounded-md border px-2 py-1 font-mono text-13 font-semibold tabular-nums", scoreTone(score))} title={verdict}>
            {score === null ? "—" : score}
          </span>
          <span className="text-13 font-semibold text-term-fg">{title}</span>
          <span className="font-mono text-12 text-term-faint">
            {passed} pass · {failed} fail · {gaps} data gap
          </span>
        </span>
        <ChevronDown className="h-4 w-4 text-term-faint transition-transform group-data-[state=open]:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-term-border/60 px-3 py-2">
        <p className="mb-1 text-13 leading-relaxed text-term-subtle">{intro}</p>
        <p className="mb-2 text-13 leading-relaxed text-term-muted">{why}</p>
        {firstCited && (
          <p className="mb-2 text-12 leading-snug text-term-faint">
            Rule codes: {citedCount} of {checks.length} checks carry their book-rule code from the R&amp;F library (e.g. {firstCited.id} · {firstCited.cite}) — that code is the exact book rule the check implements. Checks without a code have no single book rule behind them.
          </p>
        )}
        <ul className="divide-y divide-term-border/40">
          {checks.map((c) => (
            <RuleChecklistRow key={c.id} c={c} />
          ))}
        </ul>
        {principles && principles.length > 0 && (
          <details className="mt-2 rounded-md border border-term-border/60 bg-term-inset/40">
            <summary className="cursor-pointer select-none rounded-md px-3 py-2 text-13 font-medium text-term-subtle focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50">
              Book wisdom — {principles.length} principles from the master's own writings (never scored, for the owner to read)
            </summary>
            <ul className="space-y-2 border-t border-term-border/50 px-3 py-2">
              {principles.map((p) => (
                <li key={p.id} className="text-13 leading-snug">
                  <span className="font-mono text-12 text-term-faint">{p.id}</span>{" "}
                  <span className="text-term-muted">{p.text}</span>{" "}
                  <span className="text-12 text-term-faint">— {p.source}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

interface ForensicChipState { label: string; tone: "pass" | "warn" | "distress" | "muted"; title: string }

const FORENSIC_TONE: Record<ForensicChipState["tone"], string> = {
  pass: "border-teal-600/50 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  warn: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  distress: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  muted: "border-term-border-strong bg-term-inset text-term-faint",
};

function ForensicPromoterChip({ trinity }: { trinity: NonNullable<ScoringHonestyResult["forensicTrinity"]> }) {
  const promoter: ForensicChipState =
    trinity.promoterScore !== null && trinity.promoterScore <= -50
      ? {
          label: `Promoter ${trinity.promoterScore} — aggressive pattern`,
          tone: "distress",
          title: `Promoter-behaviour score ${trinity.promoterScore} on the −100…+100 scale (at or below −50: pledge / holding sell-down / related-party dealings) — this leg joined the fatal-flaw cap.`,
        }
      : trinity.promoterScore !== null && trinity.promoterScore <= -35
        ? {
            label: `Promoter ${trinity.promoterScore} — risk behaviour`,
            tone: "warn",
            title: `Promoter-behaviour score ${trinity.promoterScore} reads RISK-BEHAVIOUR (below −35) — watchful, not yet cap-level.`,
          }
        : trinity.promoterScore !== null
          ? {
              label: `Promoter ${trinity.promoterScore > 0 ? "+" : ""}${trinity.promoterScore}`,
              tone: "pass",
              title: `Promoter-behaviour score ${trinity.promoterScore} on the −100…+100 scale — no aggressive pattern on the measured legs.`,
            }
          : { label: "Promoter — not computable", tone: "muted", title: "No promoter shareholding/pledge/RPT data on record — honestly unassessed (typical for professionally-owned companies)." };

  const triggered = trinity.triggered.includes("promoter");
  return (
    <div className="mb-3 rounded-md border border-term-border bg-term-inset/40 p-3">
      <p className="mb-2 flex flex-wrap items-center gap-2 text-12 font-semibold text-term-faint">
        <ShieldAlert className="h-4 w-4" aria-hidden /> PROMOTER BEHAVIOUR — pledge · holding sell-down · related-party dealings
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("rounded-md border px-2 py-1 font-mono text-12 font-semibold", FORENSIC_TONE[promoter.tone])} title={promoter.title}>
          {promoter.label}
        </span>
      </div>
      {triggered && (
        <p className="mt-2 text-12 leading-relaxed text-rose-700 dark:text-rose-300">
          The promoter-behaviour leg has joined the fatal-flaw cap — a forensic flag is never averaged away.
        </p>
      )}
    </div>
  );
}

function ConsensusWeightChips({ weights }: { weights: NonNullable<InvestorRulesSummary["consensusWeights"]> }) {
  const uniform = weights.every((w) => Math.abs(w.weight - weights[0].weight) < 0.005);
  if (uniform) return null;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-2 text-12 leading-relaxed text-term-faint">
      <span className="font-semibold">Weights:</span>
      {weights.map((w) => (
        <span
          key={w.id}
          className="rounded-md border border-term-border bg-term-inset px-1 py-1 font-mono tabular-nums"
          title={`${w.investor}: score ${w.score}/100 on ${w.applicableRules} measurable rules → weight ${w.weight.toFixed(2)} (${w.sharePct.toFixed(1)}% of the consensus) — the weight grows with the rules measured and, once the accuracy ledger has samples, with the master's own measured hit rate; no master above 40%.`}
        >
          {w.investor.split(" ")[0]} w{w.weight.toFixed(1)}
        </span>
      ))}
    </p>
  );
}

interface PeerMetricRow {
  key: string;
  label: string;
  unit: "pct" | "x";
  companyValue: number | null;
  sectorMedian: number | null;
  percentile: number | null;
  verdict: string;
  peersWithData: number;
  lowerIsBetter: boolean;
}

interface PeerBenchmarkLite {
  status: string;
  peerCount?: number;
  minimumPeers?: number;
  message?: string;
  returnLens?: "ROCE" | "ROE";
  metrics?: PeerMetricRow[];
}

const fmtPeerMetric = (v: number | null, unit: "pct" | "x"): string =>
  v === null ? "—" : unit === "pct" ? `${fmtNum(v, 1)}%` : `${fmtX(v, 2)}`;

function PeerContextStrip({ ticker }: { ticker: string }) {
  const [peer, setPeer] = React.useState<PeerBenchmarkLite | null>(null);
  React.useEffect(() => {
    const ac = new AbortController();
    setPeer(null);
    fetch(`/api/peer-benchmark?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then((r) => r.json())
      .then((d: PeerBenchmarkLite) => {
        if (!ac.signal.aborted) setPeer(d);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [ticker]);

  if (!peer || (peer.status !== "ok" && peer.status !== "insufficient-peers")) return null;

  return (
    <div className="mb-3 rounded-md border border-term-border bg-term-inset/40 p-3">
      <p className="mb-2 flex items-center gap-2 text-12 font-semibold text-term-faint">
        <BarChart3 className="h-4 w-4" aria-hidden /> KEY FACTORS vs SECTOR MEDIAN
        {peer.returnLens && <span className="font-mono text-11 font-normal text-term-faint">({peer.returnLens} lens · company vs its own listed sector peers)</span>}
      </p>
      {peer.status === "insufficient-peers" ? (
        <p className="text-13 leading-relaxed text-term-faint">
          Sector peer context needs ≥4 sector peers with data — only {peer.peerCount ?? 0} on record. Nothing is approximated; the full Sector benchmark section shows more.
        </p>
      ) : (
        <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
          {(peer.metrics ?? []).map((m) => {
            const delta =
              m.companyValue !== null && m.sectorMedian !== null ? m.companyValue - m.sectorMedian : null;
            const favorable =
              delta === null
                ? null
                : Math.abs(delta) < 1e-9
                  ? null
                  : m.lowerIsBetter
                    ? delta < 0
                    : delta > 0;
            return (
              <div key={m.key} className="flex min-w-0 items-baseline justify-between gap-2 text-13">
                <span className="min-w-0 truncate text-term-subtle" title={m.label}>
                  {m.label}
                </span>
                <span className="flex shrink-0 items-baseline gap-2 font-mono tabular-nums">
                  <span className="text-term-fg" title={`This company: ${fmtPeerMetric(m.companyValue, m.unit)}`}>
                    {fmtPeerMetric(m.companyValue, m.unit)}
                  </span>
                  <span className="text-term-faint" title={`Sector median: ${fmtPeerMetric(m.sectorMedian, m.unit)} · ${m.peersWithData} peers with data`}>
                    med {fmtPeerMetric(m.sectorMedian, m.unit)}
                  </span>
                  {delta === null ? (
                    <span className="text-term-faint" title="no median to compare against (fewer peers with data than the benchmark needs)">—</span>
                  ) : (
                    <span
                      className={cn(
                        "rounded-md border px-1 py-1 text-12 font-semibold",
                        favorable === null
                          ? "border-term-border bg-term-inset text-term-faint"
                          : favorable
                            ? "border-teal-600/50 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                            : "border-rose-600/50 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      )}
                      title={`${m.label}: ${fmtSignedDelta(delta)} vs the sector median${m.percentile !== null ? ` · ${m.percentile}th percentile of ${m.peersWithData} peers with data` : ""}${m.lowerIsBetter ? " · lower is the strong side" : ""}`}
                    >
                      {fmtSignedDelta(delta)}
                    </span>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface ChangelogEntry {
  id: string;
  dateKey: string;
  scoreKind: string;
  fromScore: number;
  toScore: number;
  delta: number | null;
  why: string | null;
  createdAt: string;
}

function ScoreChangelogList({ entries }: { entries: ChangelogEntry[] }) {
  return (
    <Collapsible className="mt-3 rounded-lg border border-term-border bg-term-surface">
      <CollapsibleTrigger className="group flex w-full flex-wrap items-center justify-between gap-2 px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="flex items-center gap-2 text-13 font-semibold text-term-fg">
          <History className="h-4 w-4 text-term-faint" aria-hidden />
          SCORE CHANGELOG — why the numbers moved
          <span className="font-mono text-12 font-normal text-term-faint">{entries.length} recorded move{entries.length === 1 ? "" : "s"} (≥5 points)</span>
        </span>
        <ChevronDown className="h-4 w-4 text-term-faint transition-transform group-data-[state=open]:rotate-180" aria-hidden />
      </CollapsibleTrigger>
      <CollapsibleContent className="border-t border-term-border/60 px-3 py-2">
        {entries.length === 0 ? (
          <p className="text-13 leading-relaxed text-term-faint">
            No score has moved 5+ points between daily snapshots yet — the changelog records every big move with its reason. The first entries appear after the second daily master pass sees a real change.
          </p>
        ) : (
          <ul className="divide-y divide-term-border/40">
            {entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 py-2 text-13">
                <span className="font-mono text-12 text-term-faint">{e.dateKey}</span>
                <span className="rounded-md border border-term-border bg-term-inset px-1 py-1 font-mono text-11 font-semibold text-term-subtle" title={`score kind: ${e.scoreKind}`}>
                  {MASTER_KIND_LABELS[e.scoreKind] ?? e.scoreKind}
                </span>
                <span className="font-mono tabular-nums text-term-fg">
                  {e.fromScore}→{e.toScore}
                </span>
                <span className={cn("font-mono tabular-nums font-semibold", (e.delta ?? 0) < 0 ? "text-rose-700 dark:text-rose-300" : "text-emerald-700 dark:text-emerald-300")}>
                  {e.delta !== null ? fmtSignedDelta(e.delta) : ""}
                </span>
                <span className="min-w-0 flex-1 text-term-muted">{e.why ?? ""}</span>
              </li>
            ))}
          </ul>
        )}
      </CollapsibleContent>
    </Collapsible>
  );
}

export function InvestorRulesPanel({
  summary,
  lynch,
  mukherjea = null,
  greenblatt = null,
  ticker,
  honesty = null,
}: {
  summary: InvestorRulesSummary;
  lynch: PeterLynchResult;

  mukherjea?: SaurabhMukherjeaResult | null;

  greenblatt?: JoelGreenblattResult | null;

  ticker: string;

  honesty?: ScoringHonestyResult | null;
}) {

  const [masterHistory, setMasterHistory] = React.useState<{
    snapshots: MasterScoreSnapshot[];
    changelog: ChangelogEntry[];
  } | null>(null);
  React.useEffect(() => {
    const ac = new AbortController();
    setMasterHistory(null);
    fetch(`/api/score-history?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then((r) => r.json())
      .then(
        (d: {
          snapshots?: MasterScoreSnapshot[];
          changelog?: ChangelogEntry[];
        }) => {
          if (ac.signal.aborted) return;
          setMasterHistory({
            snapshots: Array.isArray(d.snapshots) ? d.snapshots : [],
            changelog: Array.isArray(d.changelog) ? d.changelog : [],
          });
        },
      )
      .catch(() => {});
    return () => ac.abort();
  }, [ticker]);

  const shownConsensus = honesty?.capApplied ? honesty.cappedConsensusScore : summary.combinedScore;
  const disagreement = honesty?.disagreement ?? null;
  const consensusTrend = masterHistory ? latestMasterDelta(masterHistory.snapshots, "consensus") : null;
  const disagreementTone =
    disagreement === null
      ? "border-term-border-strong bg-term-inset text-term-faint"
      : disagreement.verdict === "HIGH CONVICTION"
        ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
        : disagreement.verdict === "HARD TO JUDGE"
          ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
          : disagreement.verdict === "MIXED"
            ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
            : "border-term-border-strong bg-term-inset text-term-faint";

  return (
    <section className="rounded-lg border border-term-border bg-term-surface p-4">
      <div className="mb-3">
        <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold text-term-fg">
          <Users className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
          Investor Rules — every master, separate scores + one honest consensus
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-term-subtle">
          What each master would say about THIS stock from their own published rules, plus the evidence-weighted consensus of everyone who scored — capped into the danger band when a fatal flaw exists (the forensic flag joins that cap), graded by the data behind it, measured for how far apart the masters are, and weighted by how much each master could actually measure.
        </p>
      </div>

      {honesty?.forensicTrinity && <ForensicPromoterChip trinity={honesty.forensicTrinity} />}

      {honesty?.capApplied && (
        <div className="mb-3 rounded-md border border-rose-500/40 bg-rose-500/10 p-3">
          <p className="flex items-start gap-2 text-13 font-semibold leading-relaxed text-rose-800 dark:text-rose-200">
            <ShieldAlert className="mt-1 h-4 w-4 shrink-0" aria-hidden />
            FATAL-FLAW CAP ACTIVE — consensus capped to {honesty.cappedConsensusScore} (raw average {summary.combinedScore}).
          </p>
          <p className="mt-1 pl-6 text-13 leading-relaxed text-rose-800/90 dark:text-rose-200/90">{honesty.capReason}</p>
        </div>
      )}

      <div className={cn("mb-3 flex flex-wrap items-center gap-3 rounded-md border p-3", scoreTone(shownConsensus))}>
        <div>
          <p className="text-13 font-semibold uppercase tracking-wider opacity-80">Master consensus</p>
          <p className="font-mono text-16 font-bold tabular-nums">
            {shownConsensus === null ? "—" : `${shownConsensus}/100`}
          </p>
          {!honesty?.capApplied &&
            summary.combinedScoreRaw !== null &&
            summary.combinedScore !== null &&
            summary.combinedScoreRaw !== summary.combinedScore && (
              <p
                className="mt-1 font-mono text-12 tabular-nums opacity-75"
                title={`Bayesian shrinkage: the masters' raw average ${summary.combinedScoreRaw} is pulled toward ${
                  summary.consensusPrior?.learned
                    ? `the learned prior ${summary.consensusPrior.priorScore} (fitted from the terminal's own matured outcomes)`
                    : "the neutral 50"
                } (w = n/(n+${summary.consensusPrior?.priorStrength ?? 2})${summary.effectiveMasters ? `, n = ${summary.effectiveMasters.nEff} effective masters (overlap-deflated)` : `, n = ${summary.investorsScored}`}) — a thin crowd's extreme average is over-fitted; the shrunk estimator has lower expected error (Stein). The raw number stays visible so the pull is never silent.`}
              >
                raw {summary.combinedScoreRaw} → Bayesian {summary.combinedScore}
              </p>
            )}
          {!honesty?.capApplied && summary.consensusBootstrap !== null && summary.combinedScore !== null && (
            <p
              className="mt-1 font-mono text-12 tabular-nums opacity-75"
              title={`Score uncertainty from the actual vote spread, not a formula: the ${summary.consensusBootstrap.votes} master votes were resampled with replacement ${summary.consensusBootstrap.seed === 42 ? "2,000" : "many"} times (a seeded, reproducible bootstrap), the full consensus arithmetic recomputed on every draw, and the middle ${Math.round(summary.consensusBootstrap.confidenceLevel * 100)}% of those consensus values spans ${summary.consensusBootstrap.low} to ${summary.consensusBootstrap.high}.`}
            >
              ± {summary.consensusBootstrap.halfWidth} (bootstrap {Math.round(summary.consensusBootstrap.confidenceLevel * 100)}% CI over {summary.consensusBootstrap.votes} master vote{summary.consensusBootstrap.votes === 1 ? "" : "s"})
            </p>
          )}
        </div>
        <p className="min-w-0 flex-1 text-13 leading-relaxed">
          {summary.why}
        </p>
        {summary.consensusWeights && <ConsensusWeightChips weights={summary.consensusWeights} />}
        {shownConsensus !== null && (summary.consensusPrior !== null || summary.effectiveMasters !== null) && (
          <div className="flex w-full flex-col gap-1">
            {summary.consensusPrior !== null && (
              <p
                className="text-12 leading-relaxed text-term-faint"
                title={
                  summary.consensusPrior.learned
                    ? `The Bayesian shrinkage pulls the masters' raw average toward THIS learned prior (score ${summary.consensusPrior.priorScore}, strength ${summary.consensusPrior.priorStrength} master-votes): it was fitted from the terminal's ${summary.consensusPrior.maturedPairs !== null ? `${summary.consensusPrior.maturedPairs} ` : ""}matured outcomes — each one a stock whose 12-month move beat or lagged the market ETF — so the consensus number matches how often such scores actually beat the market afterward.`
                    : `The Bayesian shrinkage pulls the masters' raw average toward the neutral 50 (a "no strong opinion" anchor worth ${summary.consensusPrior.priorStrength} masters' votes). A LEARNED prior replaces it once 100 matured consensus outcomes exist — the ledger has ${summary.consensusPrior.maturedPairs ?? "—"} so far. Nothing is hidden: the hand-set number stays visible until then.`
                }
              >
                {summary.consensusPrior.label}
              </p>
            )}
            {summary.effectiveMasters !== null && (
              <p
                className="text-12 leading-relaxed text-term-faint"
                title={
                  summary.effectiveMasters.measurable
                    ? `Overlapping master votes no longer count as independent: the pairwise correlation of the masters' scores across companies is measured (each pair needs ≥ ${summary.effectiveMasters.minCoScoredCompanies} companies BOTH masters scored), and the crowd's effective size — ${summary.effectiveMasters.nEff} of ${summary.effectiveMasters.scoredMasters} — is what the Bayesian shrinkage weighs. Weight concentration deflates it too (a 40%-dominated crowd is effectively fewer votes).`
                    : `The masters' vote overlap is not measurable yet — a pair needs ≥ ${summary.effectiveMasters.minCoScoredCompanies} companies BOTH masters scored before its correlation can be measured. Until then the votes are treated as independent (the honest default — never a guessed correlation), and the panel says so.`
                }
              >
                {summary.effectiveMasters.label}
              </p>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {summary.precisionWeighted && (
            <span
              className="rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 text-11 font-medium uppercase tracking-wider text-teal-700 dark:text-teal-300"
              title="Precision-weighted: each measured master's weight is scaled by its relative precision (1/score variance vs the measured crowd, clamped ×0.5–×2.0) — a tight, steadily-scoring master outranks a wild one. The measured score dispersions come from the score-evidence study's LEARN pass."
            >
              Precision-weighted
            </span>
          )}
          {masterHistory !== null && <TrendArrow delta={consensusTrend} kindLabel="Master consensus" />}
          {honesty && (
            <span
              className={cn(
                "rounded-md border px-2 py-1 font-mono text-12 font-semibold",
                honesty.confidenceGrade === "A"
                  ? "border-teal-600/50 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                  : honesty.confidenceGrade === "B"
                    ? "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "border-term-border-strong bg-term-inset text-term-faint"
              )}
              title={`Data quality grade ${honesty.confidenceGrade}:\n${honesty.confidenceReasons.join("\n")}`}
            >
              Data quality: {honesty.confidenceGrade}
            </span>
          )}
          {disagreement && (
            <span
              className={cn("rounded-md border px-2 py-1 text-12 font-semibold", disagreementTone)}
              title={`${disagreement.verdict} — ${disagreement.why}`}
            >
              {disagreement.verdict}
              {disagreement.spread !== null && disagreement.stdev !== null
                ? ` · spread ${Math.round(disagreement.spread)} · stdev ${disagreement.stdev.toFixed(1)}`
                : ""}
            </span>
          )}
        </div>
      </div>

      <PeerContextStrip ticker={ticker} />

      <div className="divide-y divide-term-border/60">
        {summary.rows.map((r) => (
          <InvestorRow key={r.id} r={r} trendDelta={masterHistory ? latestMasterDelta(masterHistory.snapshots, r.id) : null} />
        ))}
      </div>

      <div className="mt-3 space-y-2">
        <MasterChecklist
          title={`Peter Lynch — ${lynch.checks.length} rules + ${lynch.principles.length} principles (Peter Lynch AI_Structured.json Long-term slice + the two-book merge of One Up on Wall Street 1989 + Beating the Street 1993)`}
          intro={`Classified: ${lynch.category}. Score = passed ÷ measurable × 100; data gaps abstain, never punish. The JSON canon's unmeasured Long-term items ride as book wisdom (his Mutual-fund side is the separate mf-investor-scores engine).`}
          checks={lynch.checks}
          principles={lynch.principles}
          score={lynch.score}
          verdict={lynch.verdict}
          why={lynch.why}
        />
        {mukherjea && (
          <MasterChecklist
            title={`Saurabh Mukherjea — ${mukherjea.checks.length} checks + ${mukherjea.principles.length} principles (Saurabh Mukherjea AI_Structured.json Long-term slice + the two-book merge of Coffee Can Investing 2018 + The Unusual Billionaires 2016)`}
            intro={`The JSON canon's Long-term slice (${mukherjea.checks.length + mukherjea.principles.length} items) — the measurable rows score, the rest is the displayed canon. The ten-year-filter twin screens (LT-02: 10 straight years revenue ≥ 10% AND ROCE ≥ 15% every year; LT-03 the lender variant) are computed ONCE by the one Mukherjea engine's own twin-filter kernel (the merged Saurabh Mukherjea screen) — never recomputed here.${mukherjea.maxEntryPe !== null ? ` Entry-PE capacity (LT-25): pay at most ~${Math.round(mukherjea.maxEntryPe)}× for the doc's anchors (35% ROCE, 30% payout, exit 20×, 20 years, 11% opportunity cost).` : ""} Score = passed ÷ measurable × 100; data gaps abstain, never punish.`}
            checks={mukherjea.checks}
            principles={mukherjea.principles}
            score={mukherjea.score}
            verdict={mukherjea.verdict}
            why={mukherjea.why}
          />
        )}
        {greenblatt && (
          <div className="space-y-2">
            <p className="pt-1 text-12 font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-300">
              Magic Formula + the Short-term canon
            </p>
            <MasterChecklist
              title={`Joel Greenblatt — ${greenblatt.checks.length} checks + ${greenblatt.principles.length} principles (The Little Book That Beats the Market + You Can Be a Stock Market Genius + The Big Secret — the 375-item ST+LT canon)`}
              intro="The Magic Formula is MEASURED (the owner's 2026-12-02 order): the screen gates (financials and utilities excluded before any leg; the market-cap liquidity floor), the earnings yield EBIT ÷ (market cap + total debt − cash) vs the LIVE 10-year G-sec hurdle, the return on capital EBIT ÷ (net working capital + net fixed assets) vs the 15% India cost-of-capital anchor, and the combined cheap-AND-good read — both legs must pass, because buying only cheap catches bad businesses and buying only good catches expensive ones. The 366-item Short-term canon rides as book wisdom here (36 legacy merger-arbitrage/special-situations items ST-RULE-01..19, ST-FORMULA-01..10, ST-STRATEGY-01..07 plus the 330-item GB-001..330 three-book extraction: spinoffs, parents, partial spinoffs, rights offerings, merger arbitrage, merger securities, bankruptcy orphans, restructurings, recap stubs, LEAPS, warrants, event options, the Magic Formula study, value-weighted indexing, the fixed-allocation plan), while the measurable ST side runs as SIGNALS in the Short-term view — the situations board + the Greenblatt AI rulebook deep read (shortterm-greenblatt-rules.ts + shortterm-ai-engine.ts). The portfolio-execution rules (20–30 stocks, the yearly rebalance with the tax split, the 5–10-year horizon, the discipline premium) ride as principles, never scored per stock."
              checks={greenblatt.checks}
              principles={greenblatt.principles}
              score={greenblatt.score}
              verdict={greenblatt.verdict}
              why={greenblatt.why}
            />
          </div>
        )}
      </div>

      <ScoreChangelogList entries={masterHistory?.changelog ?? []} />

      <p className="mt-3 border-t border-term-border/60 pt-2 text-13 leading-relaxed text-term-faint">
        {summary.disclaimer}
      </p>
    </section>
  );
}
