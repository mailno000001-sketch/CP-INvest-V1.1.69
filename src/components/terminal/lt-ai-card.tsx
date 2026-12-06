"use client";

import * as React from "react";
import { Brain, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { confirmationTone } from "@/lib/engine/ai-signal-confirmation";

export interface LtAiConfirmationLite {
  action: string;
  automatedSignal: string;
  aiSignal: string | null;
  finalSignal: string;
  reason: string;
  ruleIds: string[];
  conviction: string | null;
}

export interface LtAiFindingLite {
  ruleId: string;
  family: string;
  verdict: string;
  evidence: string;
}

export interface LtAiVerdictLite {
  ticker: string;
  aiSignal: string;
  aiConviction: string | null;
  scorePct: number | null;
  lynchCategoryRead: string | null;
  mukherjeaFilterRead: string | null;
  valuationRead: string | null;
  findings: LtAiFindingLite[];
  confirmation: LtAiConfirmationLite | null;
  riskFlags: string[];
  summary: string;
  model: string | null;
  degraded: boolean;
  degradedNote: string | null;
}

export interface LtAiCandidateReadLite {
  ticker: string;
  aiRank: number | null;
  verdict: string;
  scorePct: number | null;
  keyStrengths: string[];
  keyConcerns: string[];
}

export interface LtAiBestPickLite {
  bestTicker: string | null;
  bestWhy: string | null;
  runnerUpTicker: string | null;
  candidates: LtAiCandidateReadLite[];
  automatedPick: { ticker: string; listName: string; rank: number; score: number | null } | null;
  confirmation: LtAiConfirmationLite | null;
  riskFlags: string[];
  summary: string;
  model: string | null;
  degraded: boolean;
  degradedNote: string | null;
}

function LtAiConfirmationBlock({ c }: { c: LtAiConfirmationLite | null }) {
  if (c == null) return null;
  const headline =
    c.action === "CONFIRM"
      ? `AI CONFIRMS the automated pick — final signal ${c.finalSignal}`
      : c.action === "UPGRADE"
        ? `AI UPGRADES the automated ${c.automatedSignal} → ${c.finalSignal}`
        : c.action === "DOWNGRADE"
          ? `AI DOWNGRADES the automated ${c.automatedSignal} → ${c.finalSignal}`
          : c.action === "REJECT"
            ? `AI REJECTS the automated ${c.automatedSignal} — final signal ${c.finalSignal}`
            : `AI abstains on the automated ${c.automatedSignal}`;
  return (
    <div className={cn("rounded-md border p-2.5", confirmationTone(c.action))}>
      <div className="flex flex-wrap items-center gap-1.5 font-mono text-11 font-bold">
        <span className={cn("rounded-md border px-2 py-1", confirmationTone(c.action))}>{c.action}</span>
        <span className="rounded-md border border-term-border bg-term-surface px-2 py-1 text-term-faint">automated {c.automatedSignal}</span>
        <span className="rounded-md border border-term-border-strong bg-term-surface px-2 py-1 text-term-fg">AI final {c.finalSignal}</span>
        {c.conviction != null && <span className="rounded-md border border-term-border bg-term-surface px-2 py-1 text-term-faint">{c.conviction}</span>}
      </div>
      <p className="mt-2 text-12 font-semibold leading-relaxed">{headline}</p>
      <p className="mt-1 text-12 leading-relaxed text-term-subtle"><span className="font-semibold">Why:</span> {c.reason}</p>
      {c.ruleIds.length > 0 && <p className="mt-1 font-mono text-11 text-term-faint">decided by {c.ruleIds.join(" · ")}</p>}
    </div>
  );
}

function verdictToneClass(v: string): string {
  if (v === "STRONG") return "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (v === "QUALIFIED") return "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300";
  if (v === "WATCH") return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  if (v === "AVOID") return "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  return "border-term-border bg-term-inset text-term-faint";
}

export function LtAiDeepReadCard({ ticker }: { ticker: string }) {
  const [state, setState] = React.useState<"idle" | "loading" | "done" | "error">("idle");
  const [verdict, setVerdict] = React.useState<LtAiVerdictLite | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const run = async () => {
    setState("loading");
    setError(null);
    try {
      const res = await fetch(`/api/longterm-ai?ticker=${encodeURIComponent(ticker)}`);
      const json = (await res.json()) as { ok?: boolean; ai?: LtAiVerdictLite; error?: string };
      if (!res.ok || json.ok !== true || json.ai == null) {
        setState("error");
        setError(json.error ?? `HTTP ${res.status}`);
        return;
      }
      setVerdict(json.ai);
      setState("done");
    } catch (err) {
      setState("error");
      setError(err instanceof Error ? err.message : "the deep read failed");
    }
  };
  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Brain className="h-4 w-4 text-teal-600 dark:text-teal-300" aria-hidden />
        <h4 className="text-13 font-semibold">Long-Term AI Rulebook — the Lynch + Mukherjea judgment layer</h4>
        <span className="min-w-0 flex-1" />
        {state !== "done" && (
          <button
            type="button"
            onClick={run}
            disabled={state === "loading"}
            className="inline-flex items-center gap-1.5 rounded-md border border-teal-500/40 bg-teal-500/10 px-2.5 py-1.5 text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 disabled:opacity-50 dark:text-teal-300"
          >
            {state === "loading" ? <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Studying the 320-item rulebook…</> : "Run the AI rulebook deep read"}
          </button>
        )}
      </div>
      <p className="mt-1.5 text-11 leading-relaxed text-term-faint">
        The deterministic engines have already measured 48 items (the 34 Lynch checks, the Mukherjea twin filter and its legs, the ranker, the gates). This deep read sends the COMPLETE two-master rulebook — every rule, formula and strategy from One Up on Wall Street, Beating the Street, Coffee Can Investing and The Unusual Billionaires, including the judgment items that cannot be automated — plus this name&apos;s deterministic readings to the configured AI, which returns a rule-cited verdict and confirms the automated long-term read. Runs on demand, cached 12h; BUY/WATCH verdicts are recorded to the signal ledger and graded at 3/6/12 months. Never investment advice.
      </p>
      {state === "error" && <p className="mt-2 text-12 text-rose-600 dark:text-rose-400">The deep read failed: {error}</p>}
      {state === "done" && verdict != null && (
        <div className="mt-2.5 space-y-2 rounded-md border border-term-border bg-term-inset/40 p-2.5">
          {verdict.degraded ? (
            <p className="text-12 leading-relaxed text-amber-700 dark:text-amber-300">{verdict.degradedNote ?? verdict.summary}</p>
          ) : (
            <>
              <LtAiConfirmationBlock c={verdict.confirmation} />
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-11">
                <span className={cn("rounded-md border px-2 py-1 font-bold", verdict.aiSignal === "BUY" ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : verdict.aiSignal === "WATCH" ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" : "border-term-border bg-term-inset text-term-faint")}>
                  AI {verdict.aiSignal}
                </span>
                {verdict.aiConviction != null && <span className="rounded-md border border-term-border bg-term-inset px-2 py-1">{verdict.aiConviction}</span>}
                {verdict.scorePct != null && <span className="rounded-md border border-term-border bg-term-inset px-2 py-1">rulebook score {verdict.scorePct}/100</span>}
                {verdict.model != null && <span className="text-term-faint">via {verdict.model}</span>}
              </div>
              {verdict.lynchCategoryRead != null && (
                <p className="text-12 leading-relaxed text-term-subtle"><span className="font-semibold">Lynch category:</span> {verdict.lynchCategoryRead}</p>
              )}
              {verdict.mukherjeaFilterRead != null && (
                <p className="text-12 leading-relaxed text-term-subtle"><span className="font-semibold">Mukherjea twin filter:</span> {verdict.mukherjeaFilterRead}</p>
              )}
              {verdict.valuationRead != null && (
                <p className="text-12 leading-relaxed text-term-subtle"><span className="font-semibold">Valuation:</span> {verdict.valuationRead}</p>
              )}
              <p className="text-12 leading-relaxed text-term-subtle">{verdict.summary}</p>
              {verdict.findings.length > 0 && (
                <ul className="max-h-64 space-y-1 overflow-y-auto border-t border-term-border/50 pt-2 font-mono text-11 text-term-subtle [scrollbar-width:thin]">
                  {verdict.findings.map((f, i) => (
                    <li key={i} className={f.verdict === "FAIL" ? "text-rose-600 dark:text-rose-400" : f.verdict === "PASS" ? "text-emerald-700 dark:text-emerald-400" : ""}>
                      {f.ruleId} [{f.verdict}] {f.evidence}
                    </li>
                  ))}
                </ul>
              )}
              {verdict.riskFlags.length > 0 && (
                <p className="text-12 text-amber-700 dark:text-amber-300"><span className="font-semibold">Risk flags:</span> {verdict.riskFlags.join(" · ")}</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function LtAiCrosscheckCard({ limit = 6 }: { limit?: number }) {
  const [state, setState] = React.useState<"idle" | "loading" | "done" | "error">("idle");
  const [pick, setPick] = React.useState<LtAiBestPickLite | null>(null);
  const [board, setBoard] = React.useState<{ scanned: number; candidates: Array<{ ticker: string; rank: number; longTermScore: number | null; coffeeCanStatus: string; gated: boolean }> } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const run = async () => {
    setState("loading");
    setError(null);
    try {
      const res = await fetch(`/api/longterm-ai?limit=${limit}`);
      const json = (await res.json()) as {
        ok?: boolean;
        ai?: LtAiBestPickLite;
        board?: { scanned: number; candidates: Array<{ ticker: string; rank: number; longTermScore: number | null; coffeeCanStatus: string; gated: boolean }> };
        error?: string;
      };
      if (!res.ok || json.ok !== true || json.ai == null) {
        setState("error");
        setError(json.error ?? `HTTP ${res.status}`);
        return;
      }
      setPick(json.ai);
      setBoard(json.board ?? null);
      setState("done");
    } catch (err) {
      setState("error");
      setError(err instanceof Error ? err.message : "the crosscheck failed");
    }
  };
  return (
    <div className="rounded-lg border border-term-border bg-term-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Brain className="h-4 w-4 text-teal-600 dark:text-teal-300" aria-hidden />
        <h4 className="text-13 font-semibold">Long-Term AI crosscheck — the best-stock pick over the automated board</h4>
        <span className="min-w-0 flex-1" />
        {state !== "done" && (
          <button
            type="button"
            onClick={run}
            disabled={state === "loading"}
            className="inline-flex items-center gap-1.5 rounded-md border border-teal-500/40 bg-teal-500/10 px-2.5 py-1.5 text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 disabled:opacity-50 dark:text-teal-300"
          >
            {state === "loading" ? <><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Crosschecking the board…</> : "Run the AI best-stock crosscheck"}
          </button>
        )}
      </div>
      <p className="mt-1.5 text-11 leading-relaxed text-term-faint">
        The automated engines (the Long-Term Investment Score ranker, the three master engines, the hard gates and the red-flag scan) score the whole universe. This crosscheck sends the top automated candidates — with every master score, the twin-filter status, the gates and the flags — to the configured AI together with the COMPLETE two-master rulebook (320 items: Lynch + Mukherjea, both books each), and asks two questions: which single stock is the BEST long-term investment and why, and does the automated #1 pick stand. Runs on demand, cached 12h. Never investment advice.
      </p>
      {state === "error" && <p className="mt-2 text-12 text-rose-600 dark:text-rose-400">The crosscheck failed: {error}</p>}
      {state === "done" && pick != null && (
        <div className="mt-2.5 space-y-2.5 rounded-md border border-term-border bg-term-inset/40 p-2.5">
          {pick.degraded ? (
            <p className="text-12 leading-relaxed text-amber-700 dark:text-amber-300">{pick.degradedNote ?? pick.summary}</p>
          ) : (
            <>
              <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-2.5">
                <p className="font-mono text-12 font-bold text-emerald-700 dark:text-emerald-300">
                  BEST LONG-TERM INVESTMENT{pick.bestTicker != null ? ` — ${pick.bestTicker}` : " — none of the candidates deserves the label"}
                  {pick.runnerUpTicker != null && <span className="ml-2 font-normal text-term-faint">runner-up {pick.runnerUpTicker}</span>}
                </p>
                {pick.bestWhy != null && <p className="mt-1.5 text-12 leading-relaxed text-term-subtle">{pick.bestWhy}</p>}
              </div>
              <LtAiConfirmationBlock c={pick.confirmation} />
              {board != null && (
                <p className="text-11 text-term-faint">
                  The automated board: {board.scanned} scored names, top {board.candidates.length} crosschecked
                  {pick.automatedPick != null && ` · the automated #1 was ${pick.automatedPick.ticker}${pick.automatedPick.score != null ? ` (score ${pick.automatedPick.score}/100)` : ""}`}
                  {pick.model != null && ` · via ${pick.model}`}
                </p>
              )}
              {pick.candidates.length > 0 && (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-160 border-collapse text-12">
                    <thead>
                      <tr className="border-b border-term-border text-left font-mono text-11 text-term-faint">
                        <th className="py-1.5 pr-2">ticker</th>
                        <th className="py-1.5 pr-2">AI verdict</th>
                        <th className="py-1.5 pr-2">score</th>
                        <th className="py-1.5 pr-2">strengths (rule-cited)</th>
                        <th className="py-1.5">concerns (rule-cited)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pick.candidates.map((c) => (
                        <tr key={c.ticker} className="border-b border-term-border/50 align-top">
                          <td className="py-1.5 pr-2 font-mono font-bold">{c.ticker}{c.aiRank != null && <span className="ml-1 font-normal text-term-faint">#{c.aiRank}</span>}</td>
                          <td className="py-1.5 pr-2"><span className={cn("rounded-md border px-1.5 py-0.5 font-mono text-11 font-bold", verdictToneClass(c.verdict))}>{c.verdict}</span></td>
                          <td className="py-1.5 pr-2 font-mono tabular-nums">{c.scorePct != null ? `${c.scorePct}/100` : "—"}</td>
                          <td className="py-1.5 pr-2 text-11 leading-relaxed text-term-subtle">{c.keyStrengths.length > 0 ? c.keyStrengths.join(" · ") : "—"}</td>
                          <td className="py-1.5 text-11 leading-relaxed text-term-subtle">{c.keyConcerns.length > 0 ? c.keyConcerns.join(" · ") : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="text-12 leading-relaxed text-term-subtle">{pick.summary}</p>
              {pick.riskFlags.length > 0 && (
                <p className="text-12 text-amber-700 dark:text-amber-300"><span className="font-semibold">Risk flags:</span> {pick.riskFlags.join(" · ")}</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
