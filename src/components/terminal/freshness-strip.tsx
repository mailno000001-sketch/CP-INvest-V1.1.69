"use client";

import * as React from "react";

interface FreshnessSource {
  sourceId: string;
  entityKind: string;
  label: string;
  site: string;
  entities: number;
  completeEntities: number;
  failingFlags: number;
  evictions: number;
  lastServedAt: string | null;
  lastFailedAt: string | null;
}

interface FreshnessPayload {
  ok: boolean;
  generatedAt: string;
  sources: FreshnessSource[];
}

interface SweepLite {
  mode: "off" | "catch-up" | "steady";
  dataComplete: boolean | null;
  probeSummary: string | null;
}

interface SettingsLite {
  continuousSweep?: SweepLite | null;
}

const DAY_MS = 24 * 3_600_000;

type ChipTone = "emerald" | "amber" | "rose" | "muted";

function sourceTone(s: FreshnessSource, nowMs: number): ChipTone {
  const servedMs = s.lastServedAt != null ? Date.parse(s.lastServedAt) : NaN;
  const failedMs = s.lastFailedAt != null ? Date.parse(s.lastFailedAt) : NaN;
  if (Number.isFinite(failedMs) && (!Number.isFinite(servedMs) || failedMs > servedMs)) return "rose";
  if (!Number.isFinite(servedMs)) return "muted";
  const age = nowMs - servedMs;
  if (age <= DAY_MS) return "emerald";
  if (age <= 7 * DAY_MS) return "amber";
  return "muted";
}

const TONE_DOT: Record<ChipTone, string> = {
  emerald: "bg-emerald-500",
  amber: "bg-amber-500",
  rose: "bg-rose-500",
  muted: "bg-term-faint",
};

function relAge(iso: string | null, nowMs: number): string {
  if (iso == null) return "never";
  const then = Date.parse(iso);
  if (!Number.isFinite(then) || !Number.isFinite(nowMs)) return "—";
  const ms = Math.max(0, nowMs - then);
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  if (days < 30) return `${Math.floor(days / 7)}w ago`;
  return `${Math.floor(days / 30)}mo ago`;
}

function kindTag(entityKind: string): string {
  if (entityKind === "stock") return "stocks";
  if (entityKind === "mf") return "mf";
  return entityKind;
}

export function FreshnessStrip() {
  const [fresh, setFresh] = React.useState<FreshnessPayload | null>(null);
  const [failed, setFailed] = React.useState(false);
  const [sweep, setSweep] = React.useState<SweepLite | null>(null);

  const load = React.useCallback(() => {
    fetch("/api/data-freshness", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("data-freshness"))))
      .then((d: FreshnessPayload) => {
        setFailed(false);
        setFresh(d);
      })
      .catch(() => setFailed(true));
    fetch("/api/settings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("settings"))))
      .then((d: SettingsLite) => setSweep(d.continuousSweep ?? null))
      .catch(() => setSweep(null));
  }, []);

  React.useEffect(() => {
    void load();
    const id = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      void load();
    }, 60_000);
    return () => clearInterval(id);
  }, [load]);

  const nowMs = fresh != null ? Date.parse(fresh.generatedAt) : Date.now();
  const sources = fresh?.sources ?? [];

  const dataCompleteNote =
    sweep?.dataComplete === true ? " · data complete" : sweep?.dataComplete === false ? " · data gaps remain" : "";
  const modeChip =
    sweep == null ? null : sweep.mode === "off" ? (
        <span
          title={`Auto-fetch is OFF — nothing sweeps automatically. ${sweep.probeSummary ?? ""}`.trim()}
          className="ml-auto inline-flex items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1 text-12 font-medium text-amber-700 dark:text-amber-300"
        >
          <span className="h-2 w-2 rounded-full bg-amber-500" aria-hidden />
          auto-fetch off{dataCompleteNote}
        </span>
      ) : sweep.mode === "catch-up" ? (
        <span
          title={`Catch-up sweep — sweeping continuously until every dataset is current. ${sweep.probeSummary ?? ""}`.trim()}
          className="ml-auto inline-flex items-center gap-2 rounded-md border border-teal-500/30 bg-teal-500/5 px-2 py-1 text-12 font-medium text-teal-700 dark:text-teal-300"
        >
          <span className="h-2 w-2 animate-pulse rounded-full bg-teal-500" aria-hidden />
          catch-up sweep{dataCompleteNote}
        </span>
      ) : (
        <span
          title={`Steady mode — one full sweep per 30-minute cooldown. ${sweep.probeSummary ?? ""}`.trim()}
          className="ml-auto inline-flex items-center gap-2 rounded-md border border-emerald-500/30 bg-emerald-500/5 px-2 py-1 text-12 font-medium text-emerald-700 dark:text-emerald-300"
        >
          <span className="h-2 w-2 rounded-full bg-emerald-500" aria-hidden />
          steady sweep{dataCompleteNote}
        </span>
      );

  return (
    <section aria-label="Data freshness" className="min-w-0 rounded-lg border border-term-border bg-term-surface px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 className="text-13 font-semibold text-term-fg">Data freshness — last good fetch per source</h3>
        {modeChip}
      </div>
      <div className="mt-2">
        {failed ? (
          <p className="text-13 leading-relaxed text-term-faint">Freshness status unavailable right now.</p>
        ) : fresh == null ? (
          <div className="flex gap-2" aria-hidden>
            <span className="h-5 w-28 animate-pulse rounded-md bg-term-inset" />
            <span className="h-5 w-24 animate-pulse rounded-md bg-term-inset" />
            <span className="h-5 w-32 animate-pulse rounded-md bg-term-inset" />
          </div>
        ) : sources.length === 0 ? (
          <p className="text-13 leading-relaxed text-term-faint">
            No fetch recorded yet — open Settings → FETCH ALL DATA to fill the terminal.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {sources.map((s) => {
              const tone = sourceTone(s, nowMs);
              const title = `last good: ${s.lastServedAt ?? "never"} · last failure: ${
                s.lastFailedAt ?? "never"
              } · ${s.entities} entities (${s.completeEntities} complete) · ${s.failingFlags} failing flag(s) · ${s.evictions} evictions · ${s.site}`;
              return (
                <span
                  key={`${s.sourceId}|${s.entityKind}`}
                  title={title}
                  className="inline-flex items-center gap-2 rounded-md border border-term-border bg-term-inset px-2 py-1 font-mono text-12 text-term-muted"
                >
                  <span className={`h-2 w-2 rounded-full ${TONE_DOT[tone]}`} aria-hidden />
                  <span className="font-medium text-term-fg">{s.label}</span>
                  <span className="text-term-faint">{kindTag(s.entityKind)}</span>
                  <span>{relAge(s.lastServedAt, nowMs)}</span>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
