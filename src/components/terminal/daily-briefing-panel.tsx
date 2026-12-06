"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Download, Loader2, RefreshCw, Sun } from "lucide-react";
import {
  renderDigestPlainText,
  type DailyDigest,
} from "@/lib/engine/alert-digest";

type StoredDigest = DailyDigest & { generatedAt?: string };

const SIGNAL_TONE: Record<string, string> = {
  HOLD: "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
  "HOLD & ACCUMULATE": "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  "REVIEW SOON": "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "EXIT REVIEW": "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
};

const SEVERITY_TONE: Record<string, string> = {
  URGENT: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  WATCH: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  INFO: "border-term-border-strong bg-term-inset text-term-muted",
};

function fmtPctSigned(v: number): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function fmtGeneratedAt(iso?: string): string | null {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return null;
  }
}

export function DailyBriefingPanel() {
  const [digest, setDigest] = React.useState<StoredDigest | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [regenerating, setRegenerating] = React.useState(false);
  const [note, setNote] = React.useState<string | null>(null);

  const load = React.useCallback(() => {
    fetch("/api/alert-digest")
      .then((r) => r.json())
      .then((d: { digest?: StoredDigest | null; note?: string }) => {
        setDigest(d.digest ?? null);
        setNote(d.digest ? null : d.note ?? null);
      })
      .catch(() => setNote("Briefing unavailable — the digest service could not be reached."))
      .finally(() => setLoading(false));
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const regenerate = async () => {
    if (regenerating) return;
    setRegenerating(true);
    try {
      const res = await fetch("/api/alert-digest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate" }),
      });
      const d = (await res.json()) as { digest?: StoredDigest | null; note?: string; error?: string };
      if (!res.ok || d.error) throw new Error(d.error ?? "generation failed");
      setDigest(d.digest ?? null);
      setNote(d.note ?? null);
    } catch (e) {
      setNote(`Could not regenerate the briefing: ${e instanceof Error ? e.message : "unknown error"}. Nothing was changed.`);
    } finally {
      setRegenerating(false);
    }
  };

  const download = () => {
    if (!digest) return;
    const text = renderDigestPlainText(digest);
    const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cp-invest-daily-briefing-${digest.date}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const generatedAt = fmtGeneratedAt(digest?.generatedAt);

  return (
    <section className="rounded-lg border border-term-border bg-term-surface p-4" aria-label="Daily briefing">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <Sun className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
          <h3 className="text-15 font-semibold text-term-fg">Daily briefing</h3>
          {digest && (
            <span className="text-13 text-term-faint">
              {digest.date} (IST)
              {generatedAt ? ` · generated ${generatedAt} IST` : ""}
            </span>
          )}
          {loading && <span className="text-13 text-term-faint">Loading…</span>}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={download}
            disabled={!digest}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
            title="Save today's briefing as a plain-text file (saved straight from this page — no network call)."
          >
            <Download className="h-4 w-4" aria-hidden /> Download (.txt)
          </button>
          <button
            type="button"
            onClick={() => void regenerate()}
            disabled={regenerating}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
            title="Rebuild today's briefing now from the live local data (your own button — never gated by the auto-fetch switch)."
          >
            {regenerating ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden />
            )}{" "}
            Regenerate now
          </button>
        </div>
      </div>

      {loading ? (
        <div className="mt-3 flex items-center gap-2 text-xs text-term-faint">
          <Loader2 className="h-4 w-4 animate-spin text-teal-700 dark:text-teal-300" aria-hidden /> Loading today&apos;s briefing…
        </div>
      ) : !digest ? (
        <div className="mt-3 rounded-md border border-term-border bg-term-inset px-3 py-3 text-xs leading-relaxed text-term-subtle">
          {note ?? "No briefing stored for today yet."}
        </div>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <HeadlineChip label="Exit review" value={digest.headline.exitReview} tone={digest.headline.exitReview > 0 ? "rose" : "calm"} title="Holdings whose signal says: re-read the reason you bought" />
            <HeadlineChip label="Review soon" value={digest.headline.reviewSoon} tone={digest.headline.reviewSoon > 0 ? "amber" : "calm"} title="Signals approaching a review point" />
            <HeadlineChip label="Hold" value={digest.headline.hold} tone="teal" title="Signals that say: keep holding" />
            <HeadlineChip label="Hold & add" value={digest.headline.holdAndAccumulate} tone="emerald" title="Signals that say: holding is fine and adding may be considered" />
            <HeadlineChip
              label={`New alerts (${digest.headline.urgentAlerts} urgent)`}
              value={digest.headline.newAlerts}
              tone={digest.headline.newAlerts > 0 ? "amber" : "calm"}
              title="New alert-digest alerts since the previous briefing — urgent ones counted separately"
            />
            <HeadlineChip label="Big movers" value={digest.headline.bigMovers} tone={digest.headline.bigMovers > 0 ? "teal" : "calm"} title="Watchlist stocks that moved ≥ 3% in a day" />
          </div>

          {digest.nothingNeedsAttention && (
            <p className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-3 text-xs font-medium text-emerald-700 dark:text-emerald-300">
              {digest.emptyStateText}
            </p>
          )}
          {note && !digest.nothingNeedsAttention && (
            <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-12 leading-relaxed text-term-subtle" role="status">
              {note}
            </p>
          )}

          <div className="grid gap-3 lg:grid-cols-[2fr_1fr]">
            <div className="min-w-0">
              <SectionTitle>Exit / hold signals</SectionTitle>
              {digest.sections.exitSignals.length === 0 ? (
                <p className="rounded-md border border-term-border bg-term-inset px-3 py-3 text-xs text-term-faint">
                  No signals to list — no holdings or watchlist stocks in the briefing inputs.
                </p>
              ) : (
                <ul className="space-y-2">
                  {digest.sections.exitSignals.map((s) => (
                    <li key={`${s.ticker}-${s.signal}`} className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span
                          className={cn(
                            "inline-block rounded-md border px-2 py-1 font-mono text-12 font-semibold whitespace-nowrap",
                            SIGNAL_TONE[s.signal] ?? "",
                          )}
                        >
                          {s.signal}
                        </span>
                        <span className="font-mono text-xs font-semibold text-term-fg">{s.ticker}</span>
                        <span className="truncate text-12 text-term-subtle">{s.name}</span>
                      </div>
                      {s.reason && (
                        <p className="mt-1 line-clamp-2 text-12 leading-relaxed text-term-faint" title={s.reason}>
                          {s.reason}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {digest.totals.exitSignals > digest.sections.exitSignals.length && (
                <p className="mt-2 text-12 text-term-faint">
                  + {digest.totals.exitSignals - digest.sections.exitSignals.length} more signal(s) — severity-ordered top {digest.sections.exitSignals.length} shown.
                </p>
              )}
            </div>

            <div className="min-w-0 space-y-3">
              <div>
                <SectionTitle>New alerts</SectionTitle>
                {digest.sections.newAlerts.length === 0 ? (
                  <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-xs text-term-faint">No new alerts since the previous briefing.</p>
                ) : (
                  <ul className="space-y-2">
                    {digest.sections.newAlerts.map((a) => (
                      <li key={`${a.type}-${a.ticker}`} className="rounded-md border border-term-border bg-term-inset px-3 py-2">
                        <div className="flex items-center gap-2">
                          <span className={cn("inline-block rounded-md border px-2 py-1 text-12 font-semibold whitespace-nowrap", SEVERITY_TONE[a.severity] ?? "")} title={`Alert severity: ${a.severity}`}>
                            {a.severity}
                          </span>
                          <span className="font-mono text-13 font-semibold text-term-fg">{a.ticker}</span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-13 leading-relaxed text-term-faint" title={a.title}>
                          {a.title}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <SectionTitle>Big movers (watchlist)</SectionTitle>
                {digest.sections.bigMovers.length === 0 ? (
                  <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-xs text-term-faint">No watchlist day moves ≥ 3%.</p>
                ) : (
                  <ul className="flex flex-wrap gap-2">
                    {digest.sections.bigMovers.map((m) => (
                      <li
                        key={m.ticker}
                        className={cn(
                          "inline-flex items-center gap-2 rounded-md border px-2 py-1 font-mono text-xs",
                          m.changePct >= 0
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                            : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                        )}
                      >
                        {m.ticker} <span className="font-semibold tabular-nums">{fmtPctSigned(m.changePct)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <SectionTitle>{digest.comparedToDate ? `Vs yesterday (${digest.comparedToDate})` : "Vs yesterday"}</SectionTitle>
                {digest.sections.deltasVsYesterday.length === 0 ? (
                  <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-xs text-term-faint">
                    {digest.comparedToDate ? "No count changes vs the previous briefing." : "First briefing — no previous day to compare yet."}
                  </p>
                ) : (
                  <ul className="space-y-1">
                    {digest.sections.deltasVsYesterday.map((d) => (
                      <li key={d} className="flex items-start gap-2 text-12 leading-relaxed text-term-subtle">
                        <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-teal-500/70" aria-hidden />
                        {d}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>

          <p className="border-t border-term-border pt-2 text-12 leading-relaxed text-term-faint">
            The briefing is pure notification — it never auto-sells; every decision stays with you. Signals suggest REVIEW points (thesis is the verdict; price is information).
          </p>
        </div>
      )}
    </section>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h4 className="mb-2 text-13 font-medium text-term-faint">{children}</h4>;
}

function HeadlineChip({ label, value, tone, title }: { label: string; value: number; tone: "rose" | "amber" | "teal" | "emerald" | "calm"; title?: string }) {
  const TONE: Record<string, string> = {
    rose: "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
    amber: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    teal: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
    emerald: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    calm: "border-term-border-strong bg-term-inset text-term-muted",
  };
  return (
    <span title={title} className={cn("inline-flex items-center gap-2 rounded-md border px-2 py-1 text-13 font-medium whitespace-nowrap", TONE[tone])}>
      <span className="font-mono text-13 font-semibold tabular-nums">{value}</span> {label}
    </span>
  );
}
