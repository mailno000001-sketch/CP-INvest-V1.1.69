"use client";

import * as React from "react";
import { SectionCard, Badge } from "./ui-bits";
import { cn } from "@/lib/utils";
import { Trophy, HelpCircle, ThumbsUp, AlertTriangle, RefreshCw, ChevronDown, ChevronRight } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

interface BestFundPick {
  rank: number;
  halanFit?: {
    verdict: string;
    scorePct: number | null;
    cells: string[];
    hardFails: string[];
  } | null;
  fundId: string;
  schemeName: string;
  fundHouse: string | null;
  category: string | null;
  fundScore: number | null;
  masterConsensus: number | null;
  compositeScore: number | null;
  reasons: string[];
  cautions: string[];
}

interface BestFundCategoryResult {
  category: string;
  fundsEvaluated: number;
  picks: BestFundPick[];
  categoryMedian3y: number | null;
  note: string;
}

interface BestFundsPayload {
  ok: boolean;
  fundsEvaluated: number;
  generatedAtKey: string;
  categories: BestFundCategoryResult[];
  overall: BestFundPick[];
  methodology: string;
  honestGaps: string[];
}

const MEDAL_TONE: Record<number, string> = {
  1: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
  2: "border-term-border-strong bg-term-surface text-term-muted",
  3: "border-orange-500/40 bg-orange-500/10 text-orange-700 dark:text-orange-300",
};

function PickRow({ pick, showCategory }: { pick: BestFundPick; showCategory?: boolean }) {
  const [open, setOpen] = React.useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <div
        className={cn(
          "rounded-lg border bg-term-surface transition-colors",
          open ? "border-teal-500/40" : "border-term-border",
        )}
      >
        <CollapsibleTrigger
          className={cn(
            "flex w-full items-center gap-2.5 rounded-t-lg px-3 py-2.5 text-left transition-colors hover:bg-term-inset/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            open && "rounded-b-none",
          )}
          aria-expanded={open}
          title={open ? "Close the details" : "Open the details — reasons, cautions and scores"}
        >
          {open ? (
            <ChevronDown className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
          ) : (
            <ChevronRight className="h-4 w-4 shrink-0 text-term-faint" aria-hidden />
          )}
          <span
            className={cn(
              "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-12 font-bold tabular-nums",
              MEDAL_TONE[pick.rank] ?? "border-term-border bg-term-inset text-term-faint",
            )}
            title={`Ranked #${pick.rank}`}
          >
            {pick.rank}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-13 font-semibold text-term-fg" title={pick.schemeName}>
              {pick.schemeName}
            </span>
            <span className="block truncate text-12 text-term-subtle">
              {pick.fundHouse ?? "—"}
              {showCategory && pick.category ? ` · ${pick.category}` : ""}
            </span>
          </span>
          <span className="shrink-0 text-right">
            <span className="block font-mono text-15 font-bold tabular-nums text-term-fg">
              {pick.compositeScore != null ? pick.compositeScore : "—"}
            </span>
            <span className="block text-10 uppercase tracking-wider text-term-faint">composite</span>
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="border-t border-term-border px-3 py-2.5">
            <div className="flex flex-wrap gap-1.5">
              {pick.fundScore != null && (
                <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300">Fund score {pick.fundScore}/100</Badge>
              )}
              {pick.masterConsensus != null && (
                <Badge className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">Masters {pick.masterConsensus}/100</Badge>
              )}
              {pick.halanFit != null && (
                <Badge
                  className={
                    pick.halanFit.verdict === "STRONG FIT"
                      ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : pick.halanFit.verdict === "FIT"
                        ? "border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300"
                        : pick.halanFit.verdict === "WATCH"
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                          : "border-rose-500/30 bg-rose-500/5 text-rose-700 dark:text-rose-300"
                  }
                  title={`The full two-book Halan rulebook fit${pick.halanFit.cells.length > 0 ? ` — money-box cells: ${pick.halanFit.cells.join(", ")}` : ""}`}
                >
                  Halan rulebook: {pick.halanFit.verdict}
                  {pick.halanFit.scorePct != null ? ` (${pick.halanFit.scorePct}/100)` : ""}
                </Badge>
              )}
            </div>
            {pick.reasons.length > 0 && (
              <div className="mt-2 space-y-1.5">
                {pick.reasons.map((r, i) => (
                  <p key={i} className="flex gap-1.5 text-xs leading-relaxed text-term-muted">
                    <ThumbsUp className="mt-0.5 h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden /> {r}
                  </p>
                ))}
              </div>
            )}
            {pick.cautions.length > 0 && (
              <div className="mt-2 space-y-1.5">
                {pick.cautions.map((c, i) => (
                  <p key={i} className="flex gap-1.5 text-xs leading-relaxed text-term-muted">
                    <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden /> {c}
                  </p>
                ))}
              </div>
            )}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

export function BestFundsPanel() {
  const [data, setData] = React.useState<BestFundsPayload | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(() => {
    setLoading(true);
    setError(null);
    fetch("/api/mutual-funds/best")
      .then(async (r) => {
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${r.status}`);
        }
        return r.json() as Promise<BestFundsPayload>;
      })
      .then((d) => {
        setData(d);
        setLoading(false);
      })
      .catch((e: unknown) => {
        setError((e as Error)?.message || "request failed");
        setLoading(false);
      });
  }, []);

  React.useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <div className="rounded-lg border border-term-border bg-term-surface p-4 text-xs text-term-muted">
        Ranking the deep-studied funds for the best-fund list…
      </div>
    );
  }
  if (error !== null || data === null) {
    return (
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
        Best-fund recommendations unavailable — {error ?? "no computable result"}. Run a deep sweep first: the recommender only ranks funds the engine has actually studied.
      </div>
    );
  }

  const withPicks = data.categories.filter((c) => c.picks.length > 0);

  if (withPicks.length === 0) {
    return (
      <div className="rounded-lg border border-term-border bg-term-surface p-4 text-xs leading-relaxed text-term-muted">
        <p className="font-semibold text-term-fg">No best-fund list yet.</p>
        <p className="mt-1">
          {data.fundsEvaluated} deep-tier fund(s) stored, but none carries enough measured data to rank honestly. Press DEEP SWEEP to fill the facts
          (AUM, expense ratio, returns, holdings) — the recommender never ranks on guesses.
        </p>
      </div>
    );
  }

  return (
    <SectionCard
      title="Best funds to invest in now"
      subtitle={`A ranked list — click any fund to open its dropdown and read the details · ${data.fundsEvaluated} deep-studied fund(s) ranked as of ${data.generatedAtKey}`}
      actions={
        <button
          type="button"
          onClick={load}
          className="inline-flex h-8 items-center gap-1.5 rounded-md border border-term-border bg-term-surface px-2 text-12 font-medium text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:hover:text-teal-300"
          title="Re-run the best-fund ranking from the latest stored data"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Re-rank
        </button>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" title={data.methodology}>
          <Trophy className="mr-1 h-3 w-3" aria-hidden /> Composite ranking · methodology
        </Badge>
        <span className="text-11 text-term-faint">Rank = fund score + masters' consensus + returns vs category + risk-adjusted returns (upside Sharpe and downside Sortino) + costs + age; the overall list caps at two funds per category; missing data drops out, never guessed.</span>
      </div>

      {data.overall.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-13 font-semibold text-term-subtle">Best overall — any category (ranked)</p>
          <ol className="space-y-2">
            {data.overall.map((p) => (
              <li key={p.fundId}>
                <PickRow pick={p} showCategory />
              </li>
            ))}
          </ol>
        </div>
      )}

      <div className="mt-4 space-y-4">
        {withPicks.map((c) => (
          <div key={c.category}>
            <div className="mb-2 flex flex-wrap items-baseline gap-2">
              <p className="text-13 font-semibold text-term-fg">{c.category}</p>
              <span className="text-11 text-term-faint">{c.note}</span>
            </div>
            <ol className="space-y-2">
              {c.picks.map((p) => (
                <li key={p.fundId}>
                  <PickRow pick={p} />
                </li>
              ))}
            </ol>
          </div>
        ))}
      </div>

      {data.honestGaps.length > 0 && (
        <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          {data.honestGaps.map((g, i) => (
            <p key={i} className="flex items-start gap-1.5 text-11 leading-relaxed text-amber-800 dark:text-amber-200">
              <HelpCircle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden /> {g}
            </p>
          ))}
        </div>
      )}

      <p className="mt-3 text-11 leading-relaxed text-term-faint">
        A list seat is a reading of stored, measured facts — not investment advice. Categories with too little data are listed honestly empty rather than guessed.
      </p>
    </SectionCard>
  );
}
