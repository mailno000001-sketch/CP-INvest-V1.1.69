"use client";

import * as React from "react";
import { MomentumCard } from "./momentum-card";
import type { MomentumResult } from "@/lib/engine/momentum-score";

export function MomentumSection({ ticker }: { ticker: string }) {
  const [result, setResult] = React.useState<MomentumResult | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    setError(null);
    setResult(null);
    fetch(`/api/momentum?ticker=${encodeURIComponent(ticker)}`, { signal: ac.signal })
      .then(async (r) => {
        if (!r.ok) {
          const body = (await r.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error ?? `HTTP ${r.status}`);
        }
        return r.json() as Promise<{ result: MomentumResult }>;
      })
      .then((d) => {
        if (ac.signal.aborted) return;
        setResult(d.result);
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
        Computing momentum from stored closes…
      </div>
    );
  }
  if (error !== null || result === null) {
    return (
      <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
        Momentum unavailable — {error ?? "no computable result"}. The engine never guesses; it will populate once the 5-year price backfill has stored ~1 year of closes.
      </div>
    );
  }
  return <MomentumCard result={result} ticker={ticker} />;
}
