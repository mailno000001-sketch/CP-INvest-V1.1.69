"use client";

import * as React from "react";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { cn } from "@/lib/utils";
import { AlertCircle, RefreshCw, TrendingDown, TrendingUp, Minus } from "lucide-react";

interface RatingRow {
  agency: string;
  rating: string;
  action: string;
  ratingDate: string | null;
  note: string | null;
  sourceUrl: string | null;
  createdAt: string;
}

interface CreditRatingResponse {
  ticker: string;
  companyName?: string;
  history: RatingRow[];
  change: {
    latest: { agency: string; rating: string; action: string; ratingDate: string | null } | null;
    previous: { agency: string; rating: string; action: string; ratingDate: string | null } | null;
    direction: "UPGRADE" | "DOWNGRADE" | "STABLE" | "UNKNOWN";
    daysSince: number | null;
  };
  note?: string | null;
  fetch?: { ok: boolean; status?: string; reason?: string | null; row?: { agency: string; rating: string; action: string; ratingDate: string | null } | null } | null;
  error?: string;
}

function gradeTone(rating: string | null | undefined): string {
  if (!rating) return "border-term-border bg-term-inset text-term-muted";

  const base = rating.trim().toUpperCase().match(/^(AAA|AA[+-]?|A[1-5][+-]?|A[+-]?|BBB[+-]?|BB[+-]?|B[+-]?|C|D|WR)/)?.[1] ?? "";
  if (base === "AAA") return "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
  if (base.startsWith("AA")) return "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (/^A[1-5]/.test(base)) return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  if (base.startsWith("A")) return "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300";
  if (base.startsWith("BBB")) return "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300";
  if (base.startsWith("BB")) return "border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300";
  if (base.startsWith("B") || base === "C" || base === "D") return "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300";
  return "border-term-border bg-term-inset text-term-muted";
}

const ACTION_TONE: Record<string, string> = {
  UPGRADE: "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  DOWNGRADE: "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300",
  WATCH: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  ASSIGN: "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300",
  REAFFIRM: "border-term-border-strong bg-term-inset text-term-muted",
  UNKNOWN: "border-term-border bg-term-inset text-term-faint",
};

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return "date not stated";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "date not stated";
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function CreditRatingCard({ ticker, className }: { ticker: string; className?: string }) {
  const [data, setData] = React.useState<CreditRatingResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [fetching, setFetching] = React.useState(false);
  const [fetchNote, setFetchNote] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/credit-rating?ticker=${encodeURIComponent(ticker)}`);
      const json = (await res.json()) as CreditRatingResponse;
      if (!res.ok) {
        setError(json.error ?? "The credit rating record could not be read.");
        return;
      }
      setData(json);
    } catch {
      setError("The credit rating record could not be read — the local read failed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, [ticker]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const fetchRating = React.useCallback(async () => {
    setFetching(true);
    setFetchNote(null);
    try {
      const res = await fetch("/api/credit-rating", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticker }),
      });
      const json = (await res.json()) as CreditRatingResponse;
      if (!res.ok) {
        setFetchNote(json.error ?? "The rating search failed.");
        return;
      }
      setData(json);
      const f = json.fetch;
      if (f?.ok && f.row) {
        setFetchNote(`Found: ${f.row.agency} ${f.row.rating} (${f.row.action}) — ${fmtDate(f.row.ratingDate)}.`);
      } else if (f?.status === "duplicate" && f.row) {
        setFetchNote(`Already on record: ${f.row.agency} ${f.row.rating} — nothing re-written.`);
      } else if (f?.status === "rejected") {
        setFetchNote(`The extraction failed the data-verification gates and was NOT stored — ${f.reason ?? "see Settings → Data verification for the logged reason"}.`);
      } else {
        setFetchNote(f?.reason ?? "No rating action found in the latest search results.");
      }
    } catch {
      setFetchNote("The rating search failed — try again in a moment.");
    } finally {
      setFetching(false);
    }
  }, [ticker]);

  const latest = data?.change.latest ?? null;
  const change = data?.change;

  return (
    <SectionCard
      title="Credit Rating Watch"
      subtitle={`Agency actions (CRISIL / ICRA / CARE / India Ratings / Acuité) — ${data?.companyName ?? ticker}`}
      className={className}
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void fetchRating()}
          disabled={fetching}
          className="ml-auto flex h-8 items-center gap-2 rounded-md border border-term-border-strong bg-term-bg px-3 text-xs font-semibold text-term-muted hover:border-teal-500/50 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
        >
          <RefreshCw className={cn("h-4 w-4", fetching && "animate-spin")} />
          {fetching ? "Searching…" : "FETCH RATING"}
        </button>
      </div>

      {loading && <SkeletonRows rows={3} ariaLabel="Loading the credit rating record" />}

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
          <p className="text-13 text-term-muted">No rating on record — click FETCH RATING to search.</p>
          <p className="mt-1 text-12 text-term-faint">
            The search runs one web query + one AI extraction (manual only, your click); every extracted value passes
            sanity gates (known agency · valid grade · parseable date · source URL) before anything is stored.
          </p>
          {fetchNote && <p className="mt-2 text-12 text-amber-700 dark:text-amber-300">{fetchNote}</p>}
        </div>
      )}

      {!loading && !error && latest && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn("rounded-md border px-3 py-1 font-mono text-sm font-bold", gradeTone(latest.rating))}>
              {latest.rating}
            </span>
            <Badge className="border-term-border-strong bg-term-inset text-term-muted">{latest.agency}</Badge>
            <Badge className={cn(ACTION_TONE[latest.action] ?? ACTION_TONE.UNKNOWN)}>{latest.action}</Badge>
            <span className="font-mono text-12 text-term-faint">{fmtDate(latest.ratingDate)}</span>
            {change && change.direction !== "UNKNOWN" && (
              <Badge
                className={
                  change.direction === "UPGRADE"
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                    : change.direction === "DOWNGRADE"
                      ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                      : "border-term-border-strong bg-term-inset text-term-muted"
                }
                title={
                  change.previous
                    ? `Previous stored rating: ${change.previous.agency} ${change.previous.rating} (${fmtDate(change.previous.ratingDate)})`
                    : undefined
                }
              >
                {change.direction === "UPGRADE" ? <TrendingUp className="h-4 w-4" /> : change.direction === "DOWNGRADE" ? <TrendingDown className="h-4 w-4" /> : <Minus className="h-4 w-4" />}
                {change.direction}
                {change.previous ? ` from ${change.previous.rating}` : ""}
              </Badge>
            )}
          </div>
          {change?.previous && (
            <p className="mt-2 text-12 text-term-faint">
              Previous stored row: {change.previous.agency} {change.previous.rating} · {fmtDate(change.previous.ratingDate)}
              {change.daysSince != null && ` · latest action ${change.daysSince} day${change.daysSince === 1 ? "" : "s"} ago`}
            </p>
          )}

          {data!.history.length > 0 && (
            <div className="mt-3 max-h-72 overflow-y-auto">
              <ul className="space-y-2">
                {data!.history.map((r, i) => (
                  <li key={`${r.agency}-${r.ratingDate ?? r.createdAt}`} className="rounded-md border border-term-border/70 bg-term-inset px-3 py-2">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className={cn("rounded-md border px-2 py-1 font-mono text-xs font-bold", gradeTone(r.rating))}>{r.rating}</span>
                      <span className="text-xs font-medium text-term-muted">{r.agency}</span>
                      <span className={cn("rounded-md border px-2 py-1 text-13 font-semibold", ACTION_TONE[r.action] ?? ACTION_TONE.UNKNOWN)}>{r.action}</span>
                      <span className="font-mono text-13 text-term-faint">{fmtDate(r.ratingDate)}</span>
                      {i === 0 && <span className="text-12 uppercase tracking-wider text-teal-600/90 dark:text-teal-400/90">latest</span>}
                    </div>
                    {r.note && <p className="mt-1 text-12 leading-snug text-term-subtle">{r.note}</p>}
                    {r.sourceUrl && (
                      <a href={r.sourceUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block rounded-sm text-13 text-term-faint underline decoration-dotted hover:text-term-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                        source
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <p className="mt-2 text-13 leading-relaxed text-term-faint">
            Rating actions are AI-extracted from public news/press releases and sanity-gated before storage (a failed
            gate is logged to Settings → Data verification and never written). Grades: AAA safest → C/D weakest; short-term
            A1+…A5 sits on its own scale.
          </p>
          {fetchNote && <p className="mt-2 text-12 text-amber-700 dark:text-amber-300">{fetchNote}</p>}
        </>
      )}
    </SectionCard>
  );
}
