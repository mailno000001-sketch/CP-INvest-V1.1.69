"use client";

import * as React from "react";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { fmtDateKey, PanelErrorNote as ErrorNote, PanelEmptyNote as EmptyNote } from "./panel-bits";
import { cn } from "@/lib/utils";
import { RefreshCw, PhoneCall, UserRound, ArrowLeftRight, Radar, Sigma } from "lucide-react";

export function SweepButton({
  onClick,
  busy,
  label,
  title,
}: {
  onClick: () => void;
  busy: boolean;
  label: string;
  title: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      title={title}
      className="inline-flex h-8 items-center gap-2 rounded-md border border-term-border-strong bg-term-surface px-3 text-12 font-medium text-term-subtle transition-colors hover:border-teal-500/50 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:border-teal-500/50 dark:hover:text-teal-300"
    >
      <RefreshCw className={cn("h-4 w-4", busy && "animate-spin")} aria-hidden="true" />
      {label}
    </button>
  );
}

interface ConcallRow {
  id: string;
  ticker: string;
  quarterLabel: string;
  heldOnKey: string | null;
  sourceName: string;
  sourceUrl: string | null;
  summary: string;
  toneNote: string | null;
  verified: boolean;
  createdAt: string;
}

interface ConcallResponse {
  transcripts: ConcallRow[];
  stats: { total: number; verified: number; companies: number };
  sources: string[];
  schedule: { dailyPass: string; lastRunAt: string | null };
  error?: string;
}

export function ConcallPanel({ ticker, className }: { ticker: string; className?: string }) {
  const [data, setData] = React.useState<ConcallResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);
  const loadAcRef = React.useRef<AbortController | null>(null);

  const load = React.useCallback(async () => {
    loadAcRef.current?.abort();
    const ac = new AbortController();
    loadAcRef.current = ac;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/concall-transcripts?ticker=${encodeURIComponent(ticker)}&limit=12`, { signal: ac.signal });
      const json = (await res.json()) as ConcallResponse;
      if (ac.signal.aborted) return;
      if (!res.ok) {
        setError(json.error ?? "The transcript record could not be read.");
        return;
      }
      setData(json);
    } catch (e) {
      if (ac.signal.aborted || (e as Error)?.name === "AbortError") return;
      setError("The transcript record could not be read — the local read failed. Try again in a moment.");
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, [ticker]);

  React.useEffect(() => {
    void load();
    return () => loadAcRef.current?.abort();
  }, [load]);

  const sweepNow = React.useCallback(async () => {
    setSweeping(true);
    setSweepNote(null);
    try {
      const res = await fetch("/api/concall-transcripts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tickers: [ticker] }),
      });
      const json = (await res.json()) as { ok?: boolean; started?: boolean; error?: string };
      if (!res.ok || json.error) {
        setSweepNote(json.error ?? "The sweep failed to start.");
      } else {
        setSweepNote("Sweep started — transcripts land in this card as the AI extracts them (refresh in a minute).");
      }
    } catch {
      setSweepNote("The sweep failed to start — the request failed. Try again in a moment.");
    } finally {
      setSweeping(false);
    }
  }, [ticker]);

  const rows = data?.transcripts ?? [];

  return (
    <SectionCard
      title="Earnings-call transcripts — management's own words"
      subtitle="the AI-extracted key points from the free transcript sources (AlphaStreet · ResearchBytes · Trendlyne · BSE filings), quote-evidenced and verification-gated — the strongest qualitative signal this dossier can carry"
      className={className}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-12 text-term-faint" title="Sweeping the free transcript sources for this company's latest earnings call">
          <PhoneCall className="h-4 w-4" aria-hidden="true" />
          {rows.length > 0 ? `${rows.length} transcript summary(ies) stored` : "no transcripts stored yet"}
        </span>
        <SweepButton
          onClick={() => void sweepNow()}
          busy={sweeping}
          label="SWEEP NOW"
          title="Run the AI transcript sweep for this company now (free sources; quote-evidenced extraction)"
        />
      </div>
      {sweepNote && <div className="mb-2 text-12 text-term-faint">{sweepNote}</div>}
      {loading && <SkeletonRows rows={3} ariaLabel="Reading the transcript record" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!loading && !error && rows.length === 0 && (
        <EmptyNote>
          No earnings-call transcript stored for {ticker} yet — press SWEEP NOW (the AI sweeps the free transcript
          sources for the latest quarter) or wait for the daily 21:15 IST auto slot (auto-fetch gated).
        </EmptyNote>
      )}
      {!loading && !error && rows.length > 0 && (
        <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
          {rows.map((r) => (
            <article key={r.id} className="rounded-lg border border-term-border bg-term-surface p-3">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <span className="font-mono text-12 font-semibold text-term-fg">{r.quarterLabel}</span>
                {r.verified ? (
                  <Badge className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" title="The literal-evidence gate passed — the quarter/date figure literally appears in the source text">
                    verified
                  </Badge>
                ) : (
                  <Badge className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300" title="Single-source extraction — the literal-evidence gate could not locate the quarter/date figure in the raw text; read with the label in mind">
                    single-source
                  </Badge>
                )}
                <span className="text-11 text-term-faint">
                  {r.heldOnKey ? `call held ${fmtDateKey(r.heldOnKey)} · ` : ""}
                  source {r.sourceName}
                </span>
                {r.sourceUrl && (
                  <a
                    href={r.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-sm text-11 text-teal-700 underline decoration-dotted hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                  >
                    open source
                  </a>
                )}
              </div>
              <p className="whitespace-pre-line text-13 leading-relaxed text-term-subtle">{r.summary}</p>
              {r.toneNote && (
                <p className="mt-2 border-l-2 border-teal-500/40 pl-2 text-12 italic text-term-faint">{r.toneNote}</p>
              )}
            </article>
          ))}
        </div>
      )}
    </SectionCard>
  );
}

interface ManagerEventRow {
  id: string;
  fundId: string;
  schemeName: string;
  managerName: string;
  eventType: string;
  effectiveDateKey: string;
  note: string | null;
  createdAt: string;
}

interface FundManagerResponse {
  events: ManagerEventRow[];
  stats: { funds: number; events: number; joined: number; left: number; firstSeen: number };
  schedule: { dailyPass: string; lastRunAt: string | null };
  error?: string;
}

export function FundManagerTimeline({ fundId, className }: { fundId: string; className?: string }) {
  const [data, setData] = React.useState<FundManagerResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);
  const loadAcRef = React.useRef<AbortController | null>(null);

  const load = React.useCallback(async () => {
    loadAcRef.current?.abort();
    const ac = new AbortController();
    loadAcRef.current = ac;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/fund-managers?fundId=${encodeURIComponent(fundId)}&limit=30`, { signal: ac.signal });
      const json = (await res.json()) as FundManagerResponse;
      if (ac.signal.aborted) return;
      if (!res.ok) {
        setError(json.error ?? "The manager timeline could not be read.");
        return;
      }
      setData(json);
    } catch (e) {
      if (ac.signal.aborted || (e as Error)?.name === "AbortError") return;
      setError("The manager timeline could not be read — the local read failed. Try again in a moment.");
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, [fundId]);

  React.useEffect(() => {
    void load();
    return () => loadAcRef.current?.abort();
  }, [load]);

  const sweepNow = React.useCallback(async () => {
    setSweeping(true);
    setSweepNote(null);
    try {
      const res = await fetch("/api/fund-managers", { method: "POST" });
      const json = (await res.json()) as { ok?: boolean; started?: boolean; error?: string };
      if (!res.ok || json.error) {
        setSweepNote(json.error ?? "The diff failed to start.");
      } else {
        setSweepNote("Manager diff started — it reads the stored fund pages' manager column and records every join/leave (local compute, lands in seconds).");
      }
    } catch {
      setSweepNote("The diff failed to start — the request failed. Try again in a moment.");
    } finally {
      setSweeping(false);
    }
  }, []);

  const rows = data?.events ?? [];

  return (
    <section aria-label="Fund manager timeline" className={className}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-13 font-semibold text-term-subtle">
          <UserRound className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden="true" />
          Who has run your money — the manager timeline
        </h3>
        <SweepButton
          onClick={() => void sweepNow()}
          busy={sweeping}
          label="DIFF NOW"
          title="Run the manager-column diff now (local compute over the stored fund pages)"
        />
      </div>
      {sweepNote && <div className="mb-2 text-12 text-term-faint">{sweepNote}</div>}
      {loading && <SkeletonRows rows={3} ariaLabel="Reading the manager timeline" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!loading && !error && rows.length === 0 && (
        <EmptyNote>
          No manager history recorded for this fund yet — the tracker seeds the FIRST_SEEN baseline on its next diff
          (daily 21:05 IST, auto-fetch gated) and records every join/leave from then on. Manager drift is a silent
          fund-killer; this timeline is its honest record.
        </EmptyNote>
      )}
      {!loading && !error && rows.length > 0 && (
        <ol className="max-h-72 space-y-2 overflow-y-auto pr-1">
          {rows.map((r) => (
            <li key={r.id} className="flex items-baseline gap-2 rounded-lg border border-term-border bg-term-surface px-3 py-2 text-13">
              <span
                className={cn(
                  "shrink-0 rounded-md border px-2 py-1 font-mono text-11",
                  r.eventType === "JOINED"
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : r.eventType === "LEFT"
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      : "border-term-border-strong bg-term-inset text-term-faint",
                )}
                title={r.eventType === "JOINED" ? "The manager appeared in the fund page's manager column" : r.eventType === "LEFT" ? "The manager no longer appears in the fund page's manager column" : "The baseline seed — the manager was already running the fund when the tracker first looked"}
              >
                {r.eventType === "FIRST_SEEN" ? "baseline" : r.eventType.toLowerCase()}
              </span>
              <span className="font-medium text-term-fg">{r.managerName}</span>
              <span className="ml-auto shrink-0 font-mono text-11 text-term-faint">{fmtDateKey(r.effectiveDateKey)}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

interface RebalanceRow {
  id: string;
  indexName: string;
  symbol: string;
  eventName: string;
  effectiveDateKey: string;
  sourceNote: string;
}

interface RebalanceResponse {
  events: RebalanceRow[];
  stats: { indexes: number; events: number; added: number; removed: number };
  schedule: { dailyPass: string; lastRunAt: string | null };
  error?: string;
}

export function IndexRebalancePanel({ onOpenTicker, className }: { onOpenTicker: (t: string) => void; className?: string }) {
  const [data, setData] = React.useState<RebalanceResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/index-rebalances?limit=120");
      const json = (await res.json()) as RebalanceResponse;
      if (!res.ok) {
        setError(json.error ?? "The rebalance feed could not be read.");
        return;
      }
      setData(json);
    } catch {
      setError("The rebalance feed could not be read — the local read failed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const sweepNow = React.useCallback(async () => {
    setSweeping(true);
    setSweepNote(null);
    try {
      const res = await fetch("/api/index-rebalances", { method: "POST" });
      const json = (await res.json()) as { ok?: boolean; started?: boolean; error?: string };
      if (!res.ok || json.error) {
        setSweepNote(json.error ?? "The diff failed to start.");
      } else {
        setSweepNote("Snapshot diff started — it compares the two newest stored weekly constituent sets (local compute, lands in seconds).");
      }
    } catch {
      setSweepNote("The diff failed to start — the request failed. Try again in a moment.");
    } finally {
      setSweeping(false);
    }
  }, []);

  const rows = data?.events ?? [];

  return (
    <SectionCard
      title="Index rebalances — the forced-flow feed"
      subtitle="constituent additions and removals detected by diffing the app's own weekly index-membership snapshots — when an index adds a stock, every index fund tracking it must buy, and vice versa: the cleanest event-study window the app can measure"
      className={className}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-12 text-term-faint" title="Detected from the stored weekly snapshots of NIFTY 50/100/500, MIDCAP 150, SMALLCAP 250">
          <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
          {rows.length > 0
            ? `${data?.stats.added ?? 0} added · ${data?.stats.removed ?? 0} removed across ${data?.stats.indexes ?? 0} index(es)`
            : "no rebalance events recorded yet"}
        </span>
        <SweepButton
          onClick={() => void sweepNow()}
          busy={sweeping}
          label="DIFF NOW"
          title="Diff the two newest stored weekly constituent snapshots now (local compute)"
        />
      </div>
      {sweepNote && <div className="mb-2 text-12 text-term-faint">{sweepNote}</div>}
      {loading && <SkeletonRows rows={4} ariaLabel="Reading the rebalance feed" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!loading && !error && rows.length === 0 && (
        <EmptyNote>
          No rebalance events yet — the tracker needs at least two weekly index-membership snapshots to diff (the
          snapshots land weekly from the index-membership tracker; the NSE constituent CSVs answer on the desktop
          runtime). The Monday 20:40 IST diff records every addition and removal from then on.
        </EmptyNote>
      )}
      {!loading && !error && rows.length > 0 && (
        <div className="max-h-96 overflow-y-auto pr-1">
          <table className="w-full text-left">
            <thead className="sticky top-0 bg-term-surface text-12 text-term-faint">
              <tr>
                <th className="px-2 py-3 font-medium">Index</th>
                <th className="px-2 py-3 font-medium">Event</th>
                <th className="px-2 py-3 font-medium">Stock</th>
                <th className="px-2 py-3 text-right font-medium">Effective</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-term-border/60">
              {rows.map((r) => (
                <tr key={r.id} className="text-13 transition-colors hover:bg-term-inset/40">
                  <td className="px-2 py-3 font-mono text-12 text-term-faint">{r.indexName}</td>
                  <td className="px-2 py-3">
                    <span
                      className={cn(
                        "rounded-md border px-2 py-1 font-mono text-11",
                        r.eventName === "ADDED"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                      )}
                      title={r.sourceNote}
                    >
                      {r.eventName}
                    </span>
                  </td>
                  <td className="px-2 py-3">
                    <button
                      type="button"
                      onClick={() => onOpenTicker(r.symbol)}
                      className="rounded-sm font-mono text-12 font-semibold text-teal-700 hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                      title="Open this stock's dossier"
                    >
                      {r.symbol}
                    </button>
                  </td>
                  <td className="px-2 py-3 text-right font-mono text-11 text-term-faint">{fmtDateKey(r.effectiveDateKey)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}

interface RegulatorMetricView {
  regulator: string;
  metricKey: string;
  label: string;
  unit: string;
  pointsStored: number;
  latest: { periodLabel: string; value: number; asOfKey: string; sourceName: string; note: string | null } | null;
}

interface RegulatorResponse {
  metrics: RegulatorMetricView[];
  points: Array<{
    id: string;
    regulator: string;
    metricKey: string;
    periodLabel: string;
    value: number;
    unit: string;
    sourceName: string;
  }>;
  schedule: { dailyPass: string; lastRunAt: string | null };
  error?: string;
}

export function RegulatorRadarPanel({ className }: { className?: string }) {
  const [data, setData] = React.useState<RegulatorResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/regulator-data");
      const json = (await res.json()) as RegulatorResponse;
      if (!res.ok) {
        setError(json.error ?? "The regulator radar could not be read.");
        return;
      }
      setData(json);
    } catch {
      setError("The regulator radar could not be read — the local read failed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const sweepNow = React.useCallback(async () => {
    setSweeping(true);
    setSweepNote(null);
    try {
      const res = await fetch("/api/regulator-data", { method: "POST" });
      const json = (await res.json()) as { ok?: boolean; started?: boolean; error?: string };
      if (!res.ok || json.error) {
        setSweepNote(json.error ?? "The sweep failed to start.");
      } else {
        setSweepNote("Regulator sweep started — the AI reads the free regulator sites for the latest period of each metric (lands in a minute or two).");
      }
    } catch {
      setSweepNote("The sweep failed to start — the request failed. Try again in a moment.");
    } finally {
      setSweeping(false);
    }
  }, []);

  const metrics = data?.metrics ?? [];
  const withLatest = metrics.filter((m) => m.latest !== null);

  return (
    <SectionCard
      title="Regulator radar — the sector leading-indicators"
      subtitle="the free regulator series (SIAM dispatches · TRAI subscribers · IRDAI premiums · CEA power demand & PLF · USFDA inspections · NPCI UPI volumes · AMFI SIP/net flows · IMD monsoon · PPAC fuel prices) — AI-swept plus the deterministic official legs, the demand signals the quarterly results only confirm later"
      className={className}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-12 text-term-faint" title="Each metric's latest stored period value, sanity-banded, figure-evidenced">
          <Radar className="h-4 w-4" aria-hidden="true" />
          {withLatest.length > 0
            ? `${withLatest.length} of ${metrics.length} metric(s) carry a stored reading`
            : "no regulator readings stored yet"}
        </span>
        <SweepButton
          onClick={() => void sweepNow()}
          busy={sweeping}
          label="SWEEP NOW"
          title="Run the regulator sweep now (free regulator sites, AI extraction, figure-evidenced)"
        />
      </div>
      {sweepNote && <div className="mb-2 text-12 text-term-faint">{sweepNote}</div>}
      {loading && <SkeletonRows rows={4} ariaLabel="Reading the regulator radar" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!loading && !error && metrics.length === 0 && (
        <EmptyNote>The regulator metric registry could not be read — this is an internal error, not an empty dataset.</EmptyNote>
      )}
      {!loading && !error && metrics.length > 0 && (
        <div className="max-h-96 overflow-y-auto pr-1">
          <div className="grid gap-2 sm:grid-cols-2">
            {metrics.map((m) => (
              <div key={`${m.regulator}/${m.metricKey}`} className="rounded-lg border border-term-border bg-term-surface p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-12 font-medium text-term-fg">{m.label}</span>
                  <span className="font-mono text-10 uppercase tracking-wider text-term-faint">{m.regulator}</span>
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  {m.latest !== null ? (
                    <>
                      <span className="font-mono text-lg font-semibold tabular-nums text-term-fg">
                        {m.latest.value.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                      </span>
                      <span className="text-11 text-term-faint">{m.unit}</span>
                      <span className="ml-auto font-mono text-11 text-term-faint">{m.latest.periodLabel}</span>
                    </>
                  ) : (
                    <span className="text-12 text-term-faint">
                      no reading yet — {m.pointsStored > 0 ? `${m.pointsStored} older point(s) stored` : "never swept"}
                    </span>
                  )}
                </div>
                {m.latest?.note && <p className="mt-1 text-11 text-term-faint">{m.latest.note}</p>}
              </div>
            ))}
          </div>
        </div>
      )}
    </SectionCard>
  );
}

interface GoogleTrendsResponse {
  days: Array<{ dateKey: string; items: Array<{ rank: number; query: string; score: number | null }> }>;
  latestDateKey: string | null;
  firstDateKey: string | null;
  note?: string;
  error?: string;
}

export function GoogleTrendsPanel({ className }: { className?: string }) {
  const [data, setData] = React.useState<GoogleTrendsResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [syncing, setSyncing] = React.useState(false);
  const [syncNote, setSyncNote] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/google-trends?days=3");
      const json = (await res.json()) as GoogleTrendsResponse;
      if (!res.ok) {
        setError(json.error ?? "The Google Trends leg could not be read.");
        return;
      }
      setData(json);
    } catch {
      setError("The Google Trends leg could not be read — the local read failed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const syncNow = React.useCallback(async () => {
    setSyncing(true);
    setSyncNote(null);
    try {
      const res = await fetch("/api/google-trends", { method: "POST" });
      const json = (await res.json()) as { ok?: boolean; note?: string; rowsWritten?: number };
      setSyncNote(json.ok ? `Stored ${json.rowsWritten ?? 0} trending quer(ies) — the day's list is in.` : (json.note ?? "The sync failed."));
      await load();
    } catch {
      setSyncNote("The sync failed — the request failed. Try again in a moment.");
    } finally {
      setSyncing(false);
    }
  }, [load]);

  const days = data?.days ?? [];

  return (
    <SectionCard
      title="Google Trends — what India is searching today"
      subtitle="the free daily India trending-searches feed (Google's own RSS, zero AI tokens) — the cheapest retail-interest leading indicator there is"
      className={className}
    >
      <div className="mb-2 flex justify-end">
        <SweepButton
          onClick={() => void syncNow()}
          busy={syncing || loading}
          label={syncing ? "SYNCING…" : "SYNC NOW"}
          title="Run the deterministic sync now (the same leg FETCH ALL runs)"
        />
      </div>
      {loading ? (

        <EmptyNote>Reading the stored trending searches…</EmptyNote>
      ) : error ? (

        <ErrorNote>{error}</ErrorNote>
      ) : days.length === 0 ? (
        <EmptyNote>
          No trending searches stored yet — press SYNC NOW (or FETCH ALL DATA) and today&apos;s India list lands in seconds. Stored history: {data?.firstDateKey ? `${data.firstDateKey} → ${data?.latestDateKey ?? data.firstDateKey}` : "none yet"}.
          {data?.note ? ` ${data.note}` : ""}
        </EmptyNote>
      ) : (
        <div className="space-y-3">
          {days.map((d) => (
            <div key={d.dateKey}>
              <div className="mb-2 flex items-center gap-2">
                <Badge>{fmtDateKey(d.dateKey)}</Badge>
                <span className="text-12 text-term-muted">{d.items.length} trending quer(ies)</span>
              </div>
              <ol className="grid gap-1 sm:grid-cols-2">
                {d.items.slice(0, 10).map((it) => (
                  <li
                    key={`${d.dateKey}-${it.rank}`}
                    className="flex min-w-0 items-center gap-2 rounded-md border border-term-border/70 bg-term-inset/50 px-2 py-1"
                    title={it.score ? `approximate traffic ${it.score.toLocaleString("en-IN")}+ searches` : "approximate traffic not stated"}
                  >
                    <span className="w-5 shrink-0 text-right font-mono text-11 text-term-faint">{it.rank}</span>
                    <span className="truncate text-13 text-term-fg">{it.query}</span>
                    {it.score ? <span className="ml-auto shrink-0 font-mono text-11 text-term-muted">{(it.score / 1000).toFixed(0)}k+</span> : null}
                  </li>
                ))}
              </ol>
            </div>
          ))}
          {syncNote ? <p className="text-12 leading-relaxed text-term-subtle">{syncNote}</p> : null}
        </div>
      )}
    </SectionCard>
  );
}

interface ShortInterestResponse {
  latestDateKey: string | null;
  latestRows: Array<{ symbol: string; shortQty: string; shortValueCr: number | null; pctOfEquity: number | null }>;
  accumulated: Array<{ symbol: string; daysSeen: number; totalQty: string; avgDailyQty: string; lastValueCr: number | null }>;
  daysCovered?: number;
  note?: string;
  error?: string;
}

export function ShortInterestPanel({ className }: { className?: string }) {
  const [data, setData] = React.useState<ShortInterestResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [syncing, setSyncing] = React.useState(false);
  const [syncNote, setSyncNote] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/short-interest?days=5");
      const json = (await res.json()) as ShortInterestResponse;
      if (!res.ok) {
        setError(json.error ?? "The short-interest leg could not be read.");
        return;
      }
      setData(json);
    } catch {
      setError("The short-interest leg could not be read — the local read failed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const syncNow = React.useCallback(async () => {
    setSyncing(true);
    setSyncNote(null);
    try {
      const res = await fetch("/api/short-interest", { method: "POST" });
      const json = (await res.json()) as { ok?: boolean; note?: string; rowsWritten?: number };
      setSyncNote(json.ok ? `Stored ${json.rowsWritten ?? 0} symbol-day row(s).` : (json.note ?? "The sync failed."));
      await load();
    } catch {
      setSyncNote("The sync failed — the request failed. Try again in a moment.");
    } finally {
      setSyncing(false);
    }
  }, [load]);

  const rows = data?.latestRows ?? [];
  const acc = data?.accumulated ?? [];

  return (
    <SectionCard
      title="Short interest — the NSE's settled-shorts disclosure"
      subtitle="shares sold short & outstanding at day end, per symbol (the exchange's own daily file) — the classic bearish-positioning reading; a READING only, no derivatives features"
      className={className}
    >
      <div className="mb-2 flex justify-end">
        <SweepButton
          onClick={() => void syncNow()}
          busy={syncing || loading}
          label={syncing ? "SYNCING…" : "SYNC NOW"}
          title="Run the deterministic sync now (the same leg FETCH ALL runs)"
        />
      </div>
      {loading ? (

        <EmptyNote>Reading the stored short-interest rows…</EmptyNote>
      ) : error ? (

        <ErrorNote>{error}</ErrorNote>
      ) : rows.length === 0 && acc.length === 0 ? (
        <EmptyNote>
          {data?.note ??
            "No short-selling rows stored yet — run FETCH ALL DATA (or SYNC NOW) and the NSE's daily file lands."}
        </EmptyNote>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge>{fmtDateKey(data?.latestDateKey ?? "")}</Badge>
            <span className="text-12 text-term-muted">top 25 symbols by shares short at day end</span>
          </div>
          <ol className="grid gap-1 sm:grid-cols-2">
            {rows.slice(0, 12).map((r) => (
              <li
                key={r.symbol}
                className="flex min-w-0 items-center gap-2 rounded-md border border-term-border/70 bg-term-inset/50 px-2 py-1"
                title={r.pctOfEquity != null ? `${r.pctOfEquity}% of equity short` : (r.shortValueCr != null ? `₹${r.shortValueCr.toLocaleString("en-IN")} Cr short at day end` : "value not stated")}
              >
                <span className="truncate font-mono text-12 font-medium text-term-fg">{r.symbol}</span>
                <span className="ml-auto shrink-0 font-mono text-11 text-term-muted">{Number(r.shortQty).toLocaleString("en-IN")} sh</span>
              </li>
            ))}
          </ol>
          {acc.length > 0 ? (
            <p className="text-12 leading-relaxed text-term-subtle" title="the same symbols accumulated over the newest stored days — a repeated large short is the positioning signal">
              {data?.daysCovered ?? 0}-day accumulation: {acc.slice(0, 6).map((s) => `${s.symbol} (${Number(s.avgDailyQty).toLocaleString("en-IN")}/d)`).join(" · ")}
            </p>
          ) : null}
          {syncNote ? <p className="text-12 leading-relaxed text-term-subtle">{syncNote}</p> : null}
        </div>
      )}
    </SectionCard>
  );
}

interface CointPairsResponse {
  ok: boolean;
  pairs: Array<{
    tickerA: string;
    nameA: string;
    tickerB: string;
    nameB: string;
    sector: string;
    hedgeRatio: number;
    adfStat: number;
    halfLifeDays: number;
    spreadZ: number;
    laggingTicker: string;
    entryNote: string;
  }>;
  nTested: number;
  capHit: boolean;
  note: string;
}

export function CointegrationPairsPanel({ className }: { className?: string }) {
  const [data, setData] = React.useState<CointPairsResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [rereading, setRereading] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/pairs");
      const json = (await res.json()) as CointPairsResponse;
      if (!res.ok) {
        setError(json.note ?? "The cointegration pairs read could not be completed.");
        return;
      }
      setData(json);
    } catch {
      setError("The cointegration pairs read failed — the local read failed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const rereadNow = React.useCallback(async () => {
    setRereading(true);
    try {
      await load();
    } finally {
      setRereading(false);
    }
  }, [load]);

  const rows = data?.pairs ?? [];

  return (
    <SectionCard
      title="Cointegrated pairs — the stretched-spread swing reads"
      subtitle="Engle-Granger over same-sector log-price pairs (top 120 by market cap): when the spread between two drift-together names stretches, the LAGGING side is the delivery-based swing candidate — both legs real demat shares, no shorting, no derivatives (Rule 8)"
      className={className}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-12 text-term-faint" title="Each row's tooltip is the full entry note — the drift read, the z, and the delivery constraint">
          <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
          {rows.length > 0 ? `${rows.length} stretched pair(s) — the lagging ticker leads each row` : "no stretched pairs to show"}
        </span>
        <SweepButton
          onClick={() => void rereadNow()}
          busy={rereading || loading}
          label={rereading ? "RE-READING…" : "RE-READ"}
          title="Re-read the pairs sweep (the server memoises a real sweep for 15 minutes — a fresh FETCH ALL DATA feeds it)"
        />
      </div>
      {loading && <SkeletonRows rows={4} ariaLabel="Reading the cointegrated pairs" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!loading && !error && (!data || !data.ok) && (
        <EmptyNote>{data?.note ?? "The pairs read needs stored daily closes — run FETCH ALL DATA first."}</EmptyNote>
      )}
      {!loading && !error && data?.ok && rows.length === 0 && <EmptyNote>No cointegrated pairs right now — {data.note}</EmptyNote>}
      {!loading && !error && data?.ok && rows.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-13">
            <thead>
              <tr className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                <th className="px-2 py-3 font-medium">Pair (lagging ↔ leader)</th>
                <th className="px-2 py-3 font-medium">Sector</th>
                <th className="px-2 py-3 text-right font-medium" title="Where the spread stands now, in its own standard-deviation units — the stretch in the rubber band">z</th>
                <th className="px-2 py-3 text-right font-medium" title="The spread's half-life in trading days (the OU clock on the residuals)">Half-life</th>
                <th className="px-2 py-3 text-right font-medium" title="The ADF t-statistic on the spread (MacKinnon (1996) Engle-Granger 5% rail −3.34 — below it, the spread is stationary)">ADF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-term-border/60">
              {rows.map((p) => {
                const lag = p.laggingTicker;
                const leader = lag === p.tickerA ? p.tickerB : p.tickerA;
                return (
                  <tr key={`${p.tickerA}-${p.tickerB}`} className="transition-colors hover:bg-term-inset/40" title={p.entryNote}>
                    <td className="px-2 py-3 whitespace-nowrap">
                      <span className="font-mono text-12 font-semibold text-teal-700 dark:text-teal-300" title="The LAGGING side — the delivery-based swing candidate">
                        {lag}
                      </span>
                      <span className="mx-2 text-term-faint" aria-hidden="true">↔</span>
                      <span className="font-mono text-12 text-term-muted" title="The leader — the reference the laggard's cheapness is measured against">
                        {leader}
                      </span>
                    </td>
                    <td className="px-2 py-3">
                      <Badge>{p.sector}</Badge>
                    </td>
                    <td className="px-2 py-3 text-right">
                      <span
                        className={cn(
                          "font-mono text-13 font-bold tabular-nums",
                          Math.abs(p.spreadZ) >= 2 ? "text-amber-700 dark:text-amber-300" : "text-term-fg",
                        )}
                        title={Math.abs(p.spreadZ) >= 2 ? "Stretched — |z| ≥ 2 of the spread's own sd" : "Within 2 sd of the relationship"}
                      >
                        {p.spreadZ >= 0 ? "+" : ""}
                        {p.spreadZ.toFixed(2)}
                      </span>
                    </td>
                    <td className="px-2 py-3 text-right font-mono text-12 tabular-nums text-term-muted">{p.halfLifeDays.toFixed(1)} d</td>
                    <td className="px-2 py-3 text-right font-mono text-12 tabular-nums text-term-muted">{p.adfStat.toFixed(2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="mt-2 text-12 leading-relaxed text-term-subtle" title={data.note}>
            {data.nTested.toLocaleString("en-IN")} pair{data.nTested === 1 ? "" : "s"} tested, cap hit: {data.capHit ? "yes" : "no"} — the swing is the LAGGING side only, never a short.
          </p>
        </div>
      )}
    </SectionCard>
  );
}

interface FactorMathResponse {
  ok: boolean;
  granger: Array<{
    seriesKey: string;
    label: string;
    verdict: "insufficient-data" | "no-evidence" | "causes";
    pValue: number | null;
    fStat: number | null;
    n: number;
    significant: boolean | null;
    note: string;
  }>;
  premia: Array<{
    factor: string;
    mean: number | null;
    se: number | null;
    tStat: number | null;
    pValue: number | null;
    nPeriodsUsed: number;
  }>;
  fm: { r2Mean: number | null; nPeriodsUsed: number; nPeriods: number; note: string } | null;
  meta: { monthsTested: number; seriesTested: number; note: string };
}

function fmFmt(x: number | null | undefined, dp: number): string {
  return x === null || x === undefined || !Number.isFinite(x) ? "—" : x.toFixed(dp);
}

function fmFmtSigned(x: number | null | undefined, dp: number): string {
  return x === null || x === undefined || !Number.isFinite(x) ? "—" : `${x >= 0 ? "+" : ""}${x.toFixed(dp)}`;
}

export function FactorMathPanel({ className }: { className?: string }) {
  const [data, setData] = React.useState<FactorMathResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [rereading, setRereading] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/factor-math");
      const json = (await res.json()) as FactorMathResponse;
      if (!res.ok) {
        setError(json.meta?.note ?? "The factor-math read could not be completed.");
        return;
      }
      setData(json);
    } catch {
      setError("The factor-math read failed — the local read failed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  const rereadNow = React.useCallback(async () => {
    setRereading(true);
    try {
      await load();
    } finally {
      setRereading(false);
    }
  }, [load]);

  const granger = data?.granger ?? [];
  const premia = data?.premia ?? [];

  return (
    <SectionCard
      title="What the cross-section paid & what leads the market"
      subtitle="Fama-MacBeth rolling premia + the Granger macro-tilt honesty gate — two pure engines, honest abstentions, zero fabricated numbers"
      className={className}
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 text-12 text-term-faint" title="Section A prices the factors; Section B gates the macro tilts — together they keep the terminal's predictions honest about what actually got paid and what actually leads">
          <Sigma className="h-4 w-4" aria-hidden="true" />
          {granger.length > 0 || premia.length > 0
            ? `${premia.length} premium row(s) · ${granger.length} series screened`
            : "both legs abstain until the data lands"}
        </span>
        <SweepButton
          onClick={() => void rereadNow()}
          busy={rereading || loading}
          label={rereading ? "RE-READING…" : "RE-READ"}
          title="Re-read the factor-math leg (the server memoises a real read for 30 minutes — a fresh FETCH ALL DATA feeds it)"
        />
      </div>

      {loading && <SkeletonRows rows={5} ariaLabel="Reading the factor math" />}
      {error && <ErrorNote>{error}</ErrorNote>}

      {!loading && !error && (
        <div className="space-y-4">
          <div>
            <h4
              className="mb-2 text-14 font-semibold text-term-fg"
              title="What the market actually paid per unit of each factor over the window, with honest error bars — the time-series average of per-period cross-sectional regressions (every period votes once; the dispersion of the votes is the standard error)"
            >
              A · What the cross-section paid — Fama-MacBeth premia
            </h4>
            {premia.length === 0 ? (
              <EmptyNote>
                No premia yet — {data?.fm?.note ?? "the outcome ledger must mature first."} The table fills the moment the
                ledger carries ≥ 8 monthly cross-sections of ≥ 10 graded rows each.
              </EmptyNote>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-13">
                  <thead>
                    <tr className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                      <th className="px-2 py-3 font-medium">Factor</th>
                      <th className="px-2 py-3 text-right font-medium" title="The per-period mean premium ± its standard error — in whatever unit the forward return carried (NOT annualized; multiply by the period count yourself only if the periods are truly homogeneous)">Premium (mean ± se)</th>
                      <th className="px-2 py-3 text-right font-medium" title="t = mean / se — how many error bars the premium sits from zero">t</th>
                      <th className="px-2 py-3 text-right font-medium" title="|t| ≥ 2 — the rough 95% rail; anything below is noise-shaped, not evidence">Sig?</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-term-border/60">
                    {premia.map((p) => {
                      const sig = p.tStat !== null && Math.abs(p.tStat) >= 2;
                      return (
                        <tr key={p.factor} className="transition-colors hover:bg-term-inset/40" title={`factor ${p.factor}: mean ${fmFmtSigned(p.mean, 4)} ± ${fmFmt(p.se, 4)} per period · t = ${fmFmtSigned(p.tStat, 2)} · p ≈ ${fmFmt(p.pValue, 4)} (two-sided Student-t, ν = periods − 1) over ${p.nPeriodsUsed} usable period(s)`}>
                          <td className="px-2 py-3 font-mono text-12 font-medium text-term-fg">{p.factor}</td>
                          <td className="px-2 py-3 text-right font-mono text-13 tabular-nums text-term-fg">
                            {fmFmtSigned(p.mean, 4)} <span className="text-term-faint">±</span> {fmFmt(p.se, 4)}
                          </td>
                          <td className={cn("px-2 py-3 text-right font-mono text-13 font-bold tabular-nums", sig ? "text-teal-700 dark:text-teal-300" : "text-term-muted")}>
                            {fmFmtSigned(p.tStat, 2)}
                          </td>
                          <td className="px-2 py-3 text-right">
                            {sig ? (
                              <Badge className="border-teal-500/40 bg-teal-500/10 text-teal-700 dark:text-teal-300" title="|t| ≥ 2 — the premium clears the rough 95% rail (still an association, never a promise)">
                                significant
                              </Badge>
                            ) : (
                              <span className="font-mono text-12 text-term-faint" title="|t| < 2 — indistinguishable from zero at the rough 95% rail">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <p className="mt-2 text-12 leading-relaxed text-term-subtle" title={data?.fm?.note}>
                  mean per-period R²: {data?.fm?.r2Mean != null ? `${(data.fm.r2Mean * 100).toFixed(1)}%` : "—"} · {data?.fm?.nPeriodsUsed ?? 0} usable period(s) — {data?.fm?.note}
                </p>
              </div>
            )}
          </div>

          <div>
            <h4
              className="mb-2 text-14 font-semibold text-term-fg"
              title="Predictive precedence, not causation — a series that fails this test never earns a prediction tilt"
            >
              B · What leads the market — the Granger screen (macro → NIFTY returns)
            </h4>
            {granger.length === 0 ? (
              <EmptyNote>
                No stored macro series carries the ≥ 30 aligned monthly observations the screen needs yet — run FETCH ALL
                DATA and let the daily macro sweeps accumulate. A series that fails to lead never earns a tilt; a series
                with no history earns nothing at all.
              </EmptyNote>
            ) : (
              <ul className="grid gap-1 sm:grid-cols-2">
                {granger.map((g) => (
                  <li
                    key={g.seriesKey}
                    className="flex min-w-0 items-center gap-2 rounded-md border border-term-border/70 bg-term-inset/50 px-2 py-1"
                    title={`p = ${fmFmt(g.pValue, 4)} · F = ${fmFmt(g.fStat, 2)} · ${g.n} aligned month(s) — ${g.note}`}
                  >
                    <span className="truncate text-13 text-term-fg" title={g.label}>{g.label}</span>
                    {g.verdict === "causes" ? (
                      <span
                        className="ml-auto shrink-0 rounded-md border border-teal-500/40 bg-teal-500/10 px-2 py-1 text-11 font-semibold text-teal-700 dark:text-teal-300"
                        title={`p = ${fmFmt(g.pValue, 4)} < 0.05 — the series' lagged level improves the NIFTY return's prediction beyond the index's own lags`}
                      >
                        leads NIFTY returns
                      </span>
                    ) : g.verdict === "no-evidence" ? (
                      <span
                        className="ml-auto shrink-0 rounded-md border border-term-border-strong bg-term-inset px-2 py-1 text-11 font-medium text-term-faint"
                        title={`p = ${fmFmt(g.pValue, 4)} ≥ 0.05 — no measurable lead beyond the index's own lags; no lead, no tilt`}
                      >
                        no evidence
                      </span>
                    ) : (
                      <span
                        className="ml-auto shrink-0 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-11 font-semibold text-amber-700 dark:text-amber-300"
                        title={`the screen did not run — ${g.note}`}
                      >
                        insufficient
                      </span>
                    )}
                    <span className="shrink-0 font-mono text-11 tabular-nums text-term-muted" title={`p-value of the Granger F-test (lag 2) — predictive precedence, not causation`}>
                      p={fmFmt(g.pValue, 3)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-12 leading-relaxed text-term-subtle" title={data?.meta.note}>
            {data?.meta.monthsTested ?? 0} month(s) tested · {data?.meta.seriesTested ?? 0} series screened — {data?.meta.note}
          </p>
        </div>
      )}
    </SectionCard>
  );
}
