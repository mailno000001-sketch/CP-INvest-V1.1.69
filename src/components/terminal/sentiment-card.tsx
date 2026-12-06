"use client";

import * as React from "react";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { fmtDateKey } from "./panel-bits";
import { cn } from "@/lib/utils";
import { AlertCircle, RefreshCw } from "lucide-react";

interface SentimentDriver {
  quote: string;
  score: number;
  date: string | null;
  source: string;
}

interface SnapshotEcho {
  dateKey: string;
  asOfDate: string;
  scorePct: number;
  label: string;
  drivers: SentimentDriver[];
  itemCount: number;
}

interface SentimentResponse {
  ticker: string;
  companyName?: string;
  latest: SnapshotEcho | null;
  history: SnapshotEcho[];
  fresh: boolean;
  note?: string | null;
  score?: { ok: boolean; status?: string; itemCount?: number; reason?: string | null } | null;
  error?: string;
}

function scoreTone(label: string | null | undefined): string {
  if (label === "POSITIVE") return "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (label === "NEGATIVE") return "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300";
  return "border-term-border-strong bg-term-inset text-term-muted";
}

export function SentimentCard({ ticker, className }: { ticker: string; className?: string }) {
  const [data, setData] = React.useState<SentimentResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [scoring, setScoring] = React.useState(false);
  const [scoreNote, setScoreNote] = React.useState<string | null>(null);

  const loadAcRef = React.useRef<AbortController | null>(null);

  const load = React.useCallback(async () => {
    loadAcRef.current?.abort();
    const ac = new AbortController();
    loadAcRef.current = ac;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/sentiment?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal });
      const json = (await res.json()) as SentimentResponse;
      if (ac.signal.aborted) return;
      if (!res.ok) {
        setError(json.error ?? "The sentiment record could not be read.");
        return;
      }
      setData(json);
    } catch (e) {
      if (ac.signal.aborted || (e as Error)?.name === "AbortError") return;
      setError("The sentiment record could not be read — the local read failed. Try again in a moment.");
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, [ticker]);

  React.useEffect(() => {
    void load();
    return () => loadAcRef.current?.abort();
  }, [load]);

  const scoreNow = React.useCallback(async () => {
    setScoring(true);
    setScoreNote(null);
    try {
      const res = await fetch("/api/sentiment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker }),
      });
      const json = (await res.json()) as SentimentResponse;
      if (!res.ok) {
        setScoreNote(json.error ?? "The scoring run failed.");
        return;
      }
      setData(json);
      const s = json.score;
      if (s?.ok && json.latest) {
        setScoreNote(`Scored ${s.itemCount ?? json.latest.itemCount} stored item(s) — ${json.latest.label} ${json.latest.scorePct > 0 ? "+" : ""}${json.latest.scorePct.toFixed(1)}.`);
      } else if (s?.status === "no stored news") {
        setScoreNote(s.reason ?? "No stored news to score — run a news/order sweep first, then score.");
      } else {
        setScoreNote(s?.reason ?? "The scoring run produced no snapshot — retry in a moment.");
      }
    } catch {
      setScoreNote("The scoring run failed — try again in a moment.");
    } finally {
      setScoring(false);
    }
  }, [ticker]);

  const latest = data?.latest ?? null;

  return (
    <SectionCard
      title="News Sentiment"
      subtitle={`Scored on the news the terminal already stores — ${data?.companyName ?? ticker}`}
      className={className}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void scoreNow()}
          disabled={scoring}
          className="ml-auto flex h-8 items-center gap-2 rounded-md border border-term-border-strong bg-term-bg px-3 text-xs font-semibold text-term-muted hover:border-teal-500/50 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
        >
          <RefreshCw className={cn("h-4 w-4", scoring && "animate-spin")} />
          {scoring ? "Scoring…" : "SCORE NOW"}
        </button>
      </div>

      {loading && <SkeletonRows rows={3} ariaLabel="Loading the stored sentiment snapshot" />}

      {!loading && error && (
        <div className="flex flex-wrap items-start gap-2">
          <p className="flex items-start gap-2 text-13 leading-relaxed text-rose-700 dark:text-rose-300">
            <AlertCircle className="mt-1 h-4 w-4 shrink-0" />
            {error}
          </p>
          <button
            type="button"
            onClick={() => void load()}
            className="flex h-8 items-center gap-2 rounded-md border border-term-border-strong bg-term-bg px-3 text-xs font-semibold text-term-muted hover:border-teal-500/50 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <RefreshCw className="h-4 w-4" />
            Retry
          </button>
        </div>
      )}

      {!loading && !error && !latest && (
        <div className="rounded-md border border-dashed border-term-border-strong bg-term-inset px-4 py-5 text-center">
          <p className="text-13 text-term-muted">No sentiment scored yet — click SCORE NOW.</p>
          <p className="mt-1 text-12 text-term-faint">
            Scoring reads ONLY what the app already stores (this company&apos;s announcements from the last 90 days) — no
            new fetching. If nothing is stored, the honest answer is &quot;no stored news&quot;: run a news or order sweep
            first.
          </p>
          {scoreNote && <p className="mt-2 text-12 text-amber-700 dark:text-amber-300">{scoreNote}</p>}
        </div>
      )}

      {!loading && !error && latest && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("rounded-md border px-3 py-1 font-mono text-sm font-bold tabular-nums", scoreTone(latest.label))}>
              {latest.scorePct > 0 ? "+" : ""}
              {latest.scorePct.toFixed(1)}
            </span>
            <Badge className={cn("text-13 font-semibold", scoreTone(latest.label))}>{latest.label}</Badge>
            <span className="font-mono text-12 text-term-faint">
              as of {fmtDateKey(latest.dateKey)} · {latest.itemCount} stored item(s) read
            </span>
            {!data?.fresh && (
              <Badge className="border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300">
                stale — rescore
              </Badge>
            )}
          </div>
          <p className="mt-2 text-13 text-term-faint">
            Scale −100 (very negative) … +100 (very positive) · POSITIVE ≥ +15 · NEGATIVE ≤ −15. Snapshots older than 30
            days are flagged stale for the prediction wiring.
          </p>

          {latest.drivers.length > 0 && (
            <div className="mt-3 max-h-72 overflow-y-auto">
              <ul className="space-y-2">
                {latest.drivers.map((d, i) => (
                  <li key={`${i}-${d.quote.slice(0, 40)}`} className="rounded-md border border-term-border/70 bg-term-inset px-3 py-2">
                    <p className="text-12 leading-snug text-term-fg">
                      <span className="text-term-faint">&ldquo;</span>
                      {d.quote}
                      <span className="text-term-faint">&rdquo;</span>
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 font-mono text-13 text-term-faint">
                      <span className={d.score >= 15 ? "text-emerald-600 dark:text-emerald-400" : d.score <= -15 ? "text-rose-600 dark:text-rose-400" : "text-term-faint"}>
                        {d.score > 0 ? "+" : ""}
                        {d.score.toFixed(1)}
                      </span>
                      <span>{fmtDateKey(d.date)}</span>
                      <span className="truncate">{d.source}</span>
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="mt-2 text-13 leading-relaxed text-term-faint">
            Every stored item is scored individually (−100…+100) by the AI on the terminal&apos;s own stored headlines; the
            overall score is the mean of the per-item scores and the drivers are the five strongest movers. A measurement,
            not a recommendation.
          </p>
          {scoreNote && <p className="mt-2 text-12 text-amber-700 dark:text-amber-300">{scoreNote}</p>}
        </>
      )}
    </SectionCard>
  );
}
