"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Zap, Loader2, CheckCircle2, XCircle, KeyRound, RefreshCw, Sparkles, Sigma, ShieldCheck, Info, AlertTriangle, CircleDot, Globe, LineChart, ChevronRight, RotateCcw, Activity, ExternalLink, Wrench } from "lucide-react";
import { TabsContent } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { AppLogPanel } from "./app-log-panel";
import { LogsDownloadButton, LogsDownloadHint } from "./logs-download-button";
import { PROVIDER_PRESETS, PLAIN_AREAS, PRIORITY, DIRECTORY, INTEGRATION_LABELS, INTEGRATION_TONES, ROLE_LABELS, ROLE_TONES, LIVE_TONE } from "./settings-dialog-helpers";
import type { SettingsPayload, VerificationStatsLite, SelfHealPayload, RebuildPayload } from "./settings-dialog-types";

const isFail = (m: string) => /fail|error|invalid|cannot|could not/i.test(m);

export function ProviderKeyGuide({ presetId, data }: { presetId: string; data: SettingsPayload | null }) {
                const chosen = PROVIDER_PRESETS.find((p) => p.id === presetId) ?? null;
                const activeP = data?.ai?.provider ?? null;
                const localIds = ["ollama", "lmstudio"];
                const guide = chosen
                  ? { name: chosen.label.split(" — ")[0].split(" (")[0], keyUrl: chosen.keyUrl, keyGuide: chosen.keyGuide, local: !!chosen.local }
                  : activeP
                    ? { name: activeP.label.split(" — ")[0].split(" (")[0], keyUrl: activeP.keyUrl, keyGuide: activeP.keyGuide, local: localIds.includes(activeP.id) }
                    : null;
                if (!guide || guide.keyGuide.length === 0) return null;

                const article = /^[AEIOU]/i.test(guide.name) || guide.name === "LM" ? "an" : "a";
                return (
                  <div className="mt-3 rounded-md border border-teal-500/30 bg-teal-500/5 px-3 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="flex items-center gap-2 text-13 font-semibold text-term-fg">
                        <KeyRound className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
                        {guide.local ? `${guide.name} runs locally — no key to buy` : `How to get ${article} ${guide.name} API key`}
                      </p>
                      {guide.keyUrl && (
                        <a
                          href={guide.keyUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-7 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-2 font-mono text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                          title={guide.keyUrl}
                        >
                          {guide.local ? "Get the app" : "Open the key page"} <ExternalLink className="h-3 w-3" aria-hidden />
                        </a>
                      )}
                    </div>
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-13 leading-relaxed text-term-muted">
                      {guide.keyGuide.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>
                  </div>
                );
}


export function AutoFetchSection({
  data,
  loadFailed,
  loading,
  toggleAuto,
}: {
  data: SettingsPayload | null;
  loadFailed: boolean;
  loading: boolean;
  toggleAuto: (next: boolean) => void;
}) {
  return (
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <Zap className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden /> Auto-fetch engines
              </h3>
              <div className="flex items-start justify-between gap-3 rounded-md border border-term-border bg-term-wash/40 p-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-term-fg">
                    {data != null
                      ? data.autoFetch?.enabled
                        ? "ALL automatic fetching ON"
                        : "ALL automatic fetching OFF"
                      : loadFailed
                        ? "Could not read settings — status unknown"
                        : "Reading settings…"}
                  </p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    The master switch for every scheduled engine (below) — <span className="font-medium text-term-fg">ON by default</span>:
                    the app keeps its own data current (the 2026-10-20 default). When OFF the app keeps showing all saved data
                    — and you fetch exactly what you need manually: AI DEEP RESEARCH per stock, SWEEP THIS FUND per
                    fund, FORCE RE-IMPORT. That is the token-savings lever.
                  </p>
                  <ul className="mt-2 space-y-1">
                    {(data?.autoFetch?.gatedEngines ?? []).map((g) => (
                      <li key={g} className="font-mono text-13 leading-snug text-term-faint">
                        · {g}
                      </li>
                    ))}
                  </ul>
                </div>
                <Switch
                  checked={data?.autoFetch?.enabled ?? false}
                  onCheckedChange={toggleAuto}
                  disabled={data == null || loading}
                  aria-label="Toggle all automatic fetching"
                />
              </div>
              {data?.continuousSweep && (
                <div className="mt-2 rounded-md border border-term-border bg-term-wash/40 px-3 py-3">
                  <p className="flex items-center gap-2 text-13 font-semibold text-term-fg">
                    <Activity
                      className={
                        data.continuousSweep.mode === "catch-up"
                          ? "h-4 w-4 animate-pulse text-amber-600 dark:text-amber-400"
                          : "h-4 w-4 text-emerald-600 dark:text-emerald-400"
                      }
                      aria-hidden
                    />
                    Continuous sweep —{" "}
                    {data.continuousSweep.mode === "off"
                      ? "idle (switch is OFF)"
                      : data.continuousSweep.mode === "catch-up"
                        ? "catching up (no cooldown until every dataset is current through today)"
                        : "steady (one full sweep per 30-minute cooldown)"}
                  </p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    {data.continuousSweep.detail}
                  </p>
                  {data.continuousSweep.mode !== "off" && data.continuousSweep.probeFailures.length > 0 && (
                    <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
                      {data.continuousSweep.probeFailures.map((f) => (
                        <li key={f.id} className="font-mono text-12 leading-snug text-term-faint">
                          · {f.id}: {f.note}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-2 font-mono text-12 text-term-faint">
                    sweeps completed: {data.continuousSweep.sweepsCompleted.toLocaleString("en-IN")} · last: {" "}
                    {data.continuousSweep.lastSweepKind ?? "—"}{" "}
                    {data.continuousSweep.lastSweepEndedAt
                      ? `at ${new Date(data.continuousSweep.lastSweepEndedAt).toLocaleTimeString("en-IN")}`
                      : ""}
                    {data.continuousSweep.sweepInFlight || data.continuousSweep.fetchAllInFlight ? " · RUNNING NOW" : ""}
                  </p>
                </div>
              )}
            </section>
  );
}


export function ReplayTourSection({ replayTour }: { replayTour: () => void }) {
  return (
            <section>
              <div className="flex items-center justify-between gap-3 rounded-md border border-term-border bg-term-wash/40 p-3">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-term-fg">Replay the first-run tour</p>
                  <p className="mt-1 text-13 leading-relaxed text-term-muted">
                    Runs the 5-step welcome walkthrough again — watchlist, fetching data, dossiers, reports and export.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={replayTour}
                  className="inline-flex h-11 shrink-0 items-center gap-2 rounded-md border border-term-border bg-term-surface px-3 text-13 font-medium text-term-subtle transition-colors hover:border-term-border-strong hover:bg-term-inset/60 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden /> Replay
                </button>
              </div>
            </section>
  );
}



export function WebsitesTab() {
  return (
            <TabsContent value="websites" className="space-y-3">
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <LineChart className="h-4 w-4 text-emerald-600 dark:text-emerald-400" aria-hidden /> Source priority chains — every engine's website order
              </h3>
              <p className="mb-3 text-xs leading-relaxed text-term-muted">
                The fetch rule for <span className="font-medium text-term-fg">every data engine</span>: the website with the most
                latest/live data is fetched first; each next website is asked <span className="font-medium text-term-fg">only for the data still missing</span>;
                a filled value is never overwritten (conflicts go to the verification gate); a failing source is skipped honestly — no conflicts, no dead fetches.
                Ranked by live-grade, ties broken by data availability. Live-grades: <span className={LIVE_TONE.A}>A = minutes-fresh</span> ·{" "}
                <span className={LIVE_TONE.B}>B = daily</span> · <span className={LIVE_TONE.C}>C = periodic</span> ·{" "}
                <span className={LIVE_TONE.D}>D = reference</span>. Scan {PRIORITY.scan.date}: {PRIORITY.scan.reachable}/{PRIORITY.scan.total} sites
                reachable from this machine ({PRIORITY.scan.blocked} bot-walled, {PRIORITY.scan.unreachable} timed out — the Windows build runs from a
                residential network where the exchange sites usually answer).
              </p>
              <div className="max-h-[46vh] space-y-2 overflow-y-auto pr-1" style={{ scrollbarWidth: "thin" }}>
                {PRIORITY.chains.map((chain) => (
                  <details key={chain.domain} className="rounded-lg border border-term-border bg-term-surface">
                    <summary className="flex cursor-pointer select-none items-center justify-between px-3 py-2 text-12 font-medium text-term-fg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-sm">
                      <span>
                        <span className="font-mono text-13 uppercase text-teal-600 dark:text-teal-400">{chain.domain}</span>
                        <span className="text-term-faint"> — {chain.delivers}</span>
                      </span>
                      <span className="font-mono text-12 text-term-faint">{chain.entries.length} sources</span>
                    </summary>
                    <div className="space-y-1 border-t border-term-border/50 px-3 py-2">
                      <ol className="space-y-1">
                        {chain.entries.map((e, i) => (
                          <li key={`${e.sourceId}-${i}`} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md bg-term-inset/40 px-2 py-1">
                            <span className="font-mono text-12 font-bold text-term-faint">#{i + 1}</span>
                            <span className="text-12 font-semibold text-term-fg">{e.name}</span>
                            <span
                              className={`rounded-md border px-1.5 py-0.5 font-mono text-12 font-semibold uppercase ${ROLE_TONES[e.role]}`}
                            >
                              {ROLE_LABELS[e.role]}
                            </span>
                            <span className={`font-mono text-12 font-bold ${LIVE_TONE[e.liveGrade]}`}>live {e.liveGrade}</span>
                            <span className="font-mono text-12 text-term-faint">avail {e.availability}</span>
                            {e.scanReachable != null && (
                              <span className={`font-mono text-12 ${e.scanReachable ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500"}`}>
                                scan {e.scanStatus ?? "ERR"}{e.scanLatencyMs != null ? ` · ${e.scanLatencyMs}ms` : ""}
                              </span>
                            )}
                            <p className="w-full text-12 leading-snug text-term-faint">{e.why}</p>
                          </li>
                        ))}
                      </ol>
                      <p className="pt-1 text-12 leading-snug text-term-faint">
                        <span className="font-semibold text-term-faint">Engines on this chain:</span>{" "}
                        {PRIORITY.engines.filter((eng) => eng.domain === chain.domain).map((eng) => eng.engineName).join(" · ") || "—"}
                      </p>
                    </div>
                  </details>
                ))}
              </div>
            </section>

            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <Globe className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Data source directory — {DIRECTORY.total} websites, {DIRECTORY.categories.length} categories
              </h3>
              <p className="mb-3 text-xs leading-relaxed text-term-muted">
                Every website the terminal knows about — what it provides and <span className="font-medium text-term-fg">exactly how the app uses it right now</span>:
                live fetch ("{INTEGRATION_LABELS["LIVE-FETCH"]}"), search angle ("{INTEGRATION_LABELS["SEARCH-ANGLE"]}"),
                AI-sourced ("{INTEGRATION_LABELS["AI-SOURCED"]}"), or documented reference ("{INTEGRATION_LABELS["DOCUMENTED"]}").
                Nothing is claimed as live that isn't. API: <span className="font-mono text-13">/api/data-sources</span>.
              </p>
              <div className="mb-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
                  <p className="font-mono text-lg font-bold tabular-nums text-emerald-600 dark:text-emerald-400">{DIRECTORY.active.live}</p>
                  <p className="text-12 uppercase tracking-wider text-term-faint">live fetch</p>
                </div>
                <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
                  <p className="font-mono text-lg font-bold tabular-nums text-teal-600 dark:text-teal-400">{DIRECTORY.active.search}</p>
                  <p className="text-12 uppercase tracking-wider text-term-faint">search angles</p>
                </div>
                <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
                  <p className="font-mono text-lg font-bold tabular-nums text-amber-600 dark:text-amber-400">{DIRECTORY.active.ai}</p>
                  <p className="text-12 uppercase tracking-wider text-term-faint">AI-sourced</p>
                </div>
                <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
                  <p className="font-mono text-lg font-bold tabular-nums text-term-faint">{DIRECTORY.active.documented}</p>
                  <p className="text-12 uppercase tracking-wider text-term-faint">documented</p>
                </div>
              </div>
              <div className="max-h-[52vh] space-y-2 overflow-y-auto pr-1" style={{ scrollbarWidth: "thin" }}>
                {DIRECTORY.categories.map((cat) => (
                  <details key={cat.category} className="rounded-lg border border-term-border bg-term-surface">
                    <summary className="flex cursor-pointer select-none items-center justify-between px-3 py-2 text-12 font-medium text-term-fg outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-sm">
                      <span>{cat.category}</span>
                      <span className="font-mono text-12 text-term-faint">{cat.count} site{cat.count === 1 ? "" : "s"}</span>
                    </summary>
                    <ul className="space-y-2 border-t border-term-border/50 px-3 py-2">
                      {DIRECTORY.sources
                        .filter((s) => s.category === cat.category)
                        .map((s) => (
                          <li key={s.id} className="rounded-md bg-term-inset/40 px-2 py-2">
                            <p className="flex flex-wrap items-baseline gap-x-2">
                              <span className="text-12 font-semibold text-term-fg">{s.name}</span>
                              <a
                                href={s.url}
                                target="_blank"
                                rel="noreferrer"
                                className="font-mono text-12 text-teal-700 underline decoration-dotted hover:text-teal-600 dark:text-teal-300"
                              >
                                {new URL(s.url).host}
                              </a>
                              <span
                                className={`rounded-md border px-1.5 py-0.5 font-mono text-12 font-semibold uppercase ${INTEGRATION_TONES[s.integration]}`}
                              >
                                {INTEGRATION_LABELS[s.integration]}
                              </span>
                            </p>
                            <p className="mt-1 text-13 leading-snug text-term-muted">{s.provides}</p>
                            <p className="mt-1 text-12 leading-snug text-term-faint">In this app: {s.usage}</p>
                          </li>
                        ))}
                    </ul>
                  </details>
                ))}
              </div>
            </section>

            </TabsContent>
  );
}


export function HealthTab({
  audit,
  verification,
  heal,
  healFailed,
  healBusy,
  healMsg,
  runHeal,
  loadHeal,
}: {
  audit: { allPass: boolean; passed: number; formulas: number; enginesAudited?: number; verdict: string } | null;
  verification: VerificationStatsLite | null;
  heal: SelfHealPayload | null;
  healFailed: boolean;
  healBusy: boolean;
  healMsg: string | null;
  runHeal: () => void;
  loadHeal: () => void;
}) {
  return (
            <TabsContent value="health" className="space-y-5">
            <AppLogPanel />

            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <Sigma className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden /> Formula self-audit — every engine
              </h3>
              <p className="mb-2 text-xs leading-relaxed text-term-muted">
                The numeric kernel (CAGR, averages, percentiles, band scores…) AND every formula-bearing engine (metrics,
                planner, Saurabh Mukherjea thresholds, forward and fund projections, technicals, risk, exit signals, DCF verdicts, scenarios, dividend consistency, the
                Defensive Strength pillars, the Mukherjea and Lynch structures, Greenblatt, Minervini, the Monika Halan fund rows, momentum, shareholder yield, red flags, prediction checkpoints, the compounder
                pillars + poor-business cap, PEAD, promoter behaviour, growth potential, sector benchmark,
                insider tracking, order timeline, score history, the compounder-lab return decomposition, backtest math
                and the composite-score weight tables…) are checked against hand-computed known answers at runtime — a
                wrong formula becomes a visible FAIL instead of silently wrong numbers.
              </p>
              {audit === null ? (
                <p className="font-mono text-13 text-term-subtle">running the audit…</p>
              ) : (
                <p className={cn("flex items-center gap-2 font-mono text-12", audit.allPass ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                  {audit.allPass ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <XCircle className="h-4 w-4" aria-hidden />}
                  {audit.passed}/{audit.formulas} formula checks across {audit.enginesAudited != null ? `${audit.enginesAudited + 1} engine groups` : "all engine groups"} {audit.allPass ? "GREEN" : "FAILED"} ·{" "}
                  <a href="/api/math-audit" target="_blank" rel="noreferrer" className="underline underline-offset-2 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                    full audit
                  </a>
                </p>
              )}
            </section>

            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <ShieldCheck className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Data verification — crosscheck before implement
              </h3>
              <p className="mb-2 text-xs leading-relaxed text-term-muted">
                Every fetched/extracted number passes the verification engine BEFORE it is stored: order values are
                re-parsed from the raw text (words / decimals / mixed units) and crosschecked, live quotes are compared
                between two independent sources (screener.in vs Yahoo), fund facts between websites and NAVs between
                AMFI and MFAPI. A value that cannot be verified as accurate is <span className="font-semibold text-term-fg">never implemented</span> — it is
                dropped and logged here with the reason.
              </p>
              {verification == null ? (
                <p className="font-mono text-13 text-term-subtle">no verification records yet (they accumulate as sweeps run)…</p>
              ) : (
                <>
                  <div className="grid grid-cols-4 gap-3 font-mono text-12 tabular-nums">
                    <div className="rounded-md border border-term-border bg-term-inset/40 px-2 py-2">
                      <p className="text-12 uppercase tracking-wider text-term-faint">Implemented</p>
                      <p className="font-semibold text-emerald-700 dark:text-emerald-300">{verification.verified.toLocaleString("en-IN")}</p>
                      {verification.partial != null && verification.partial > 0 && (
                        <p className="text-12 leading-tight text-term-faint">incl. {verification.partial.toLocaleString("en-IN")} partial (price verified)</p>
                      )}
                    </div>
                    <div className="rounded-md border border-term-border bg-term-inset/40 px-2 py-2">
                      <p className="text-12 uppercase tracking-wider text-term-faint">Rejected</p>
                      <p className="font-semibold text-rose-700 dark:text-rose-300">{verification.rejected.toLocaleString("en-IN")}</p>
                    </div>
                    <div className="rounded-md border border-term-border bg-term-inset/40 px-2 py-2">
                      <p className="text-12 uppercase tracking-wider text-term-faint">Single-source</p>
                      <p className="font-semibold text-amber-700 dark:text-amber-300">{verification.unverified.toLocaleString("en-IN")}</p>
                    </div>
                    <div className="rounded-md border border-term-border bg-term-inset/40 px-2 py-2">
                      <p className="text-12 uppercase tracking-wider text-term-faint">Checks</p>
                      <p className="font-semibold text-term-fg">{verification.total.toLocaleString("en-IN")}</p>
                    </div>
                  </div>
                  {verification.recentRejected && verification.recentRejected.length > 0 && (
                    <div className="mt-2 overflow-hidden rounded-md border border-term-border">
                      <div className="border-b border-term-border bg-term-inset/50 px-3 py-2 text-13 font-semibold uppercase tracking-wider text-term-faint">
                        Most recent rejected data (not implemented)
                      </div>
                      <ul className="max-h-40 overflow-y-auto scrollbar divide-y divide-term-border/60">
                        {verification.recentRejected.slice(0, 10).map((r, i) => (
                          <li key={i} className="px-3 py-2">
                            <p className="font-mono text-13 leading-snug text-term-muted">
                              <span className="font-semibold text-rose-700 dark:text-rose-300">{r.entityKind}</span>
                              {r.field ? ` · ${r.field}` : ""} · {r.entityKey.slice(0, 70)}
                            </p>
                            {r.reason && <p className="text-13 leading-snug text-term-faint">{r.reason.slice(0, 160)}</p>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  <a href="/api/verification" target="_blank" rel="noreferrer" className="mt-2 inline-block font-mono text-13 text-teal-700 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300">
                    full verification log →
                  </a>
                </>
              )}
            </section>

            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <Wrench className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden /> Self-heal engine — problems auto-solved, every change logged
              </h3>
              <p className="mb-3 text-xs leading-relaxed text-term-muted">
                Whenever something actually <span className="font-medium text-term-fg">breaks</span> — a fetch that fails, an engine error,
                a formula drift, a database problem, a company import that gave up after repeated failures — it lands in the{" "}
                <span className="font-medium text-term-fg">problem log</span> below and the engine{" "}
                <span className="font-medium text-term-fg">repairs it automatically</span> (re-queues parked imports, cleans orphans,
                re-runs stalled engines), re-checks, and writes <span className="font-medium text-term-fg">exactly what it changed</span> to
                the permanent change log. Data that is simply not imported yet or paused is shown as an{" "}
                <span className="font-medium text-term-fg">INFO status line</span> — an honest note, never counted as a problem — because
                importing data runs on your schedule. The health score reaches 100 when no real errors remain. It runs every 30
                minutes while auto-fetch is on, in the 18:45 daily pass, and right now with the button below.
              </p>

              {heal === null ? (
                healFailed ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/5 px-3 py-2">
                    <p className="font-mono text-13 text-rose-700 dark:text-rose-300">
                      Could not read the health report (the engine or the server is restarting) — the software keeps running; nothing is lost.
                    </p>
                    <button
                      type="button"
                      onClick={loadHeal}
                      className="ml-auto inline-flex h-8 items-center gap-1 rounded-md border border-rose-600/50 px-3 font-mono text-13 font-semibold text-rose-700 transition-colors hover:bg-rose-500/10 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-rose-300"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden /> Retry
                    </button>
                  </div>
                ) : (
                  <p className="font-mono text-13 text-term-subtle">loading the health report…</p>
                )
              ) : (
                <>
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <div
                      className={cn(
                        "flex items-baseline gap-2 rounded-md border px-3 py-2 font-mono tabular-nums",
                        heal.health.score >= 90
                          ? "border-emerald-600/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : heal.health.score >= 70
                            ? "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : "border-rose-600/50 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                      )}
                    >
                      <span className="text-lg font-semibold leading-none">{heal.health.score}</span>
                      <span className="text-12 text-term-subtle">/100</span>
                      <span className="ml-1 text-12 font-semibold uppercase tracking-wider">{heal.health.verdict}</span>
                    </div>
                    <div className="font-mono text-13 text-term-subtle">
                      {heal.health.passed} pass · {heal.health.warned} warn · {heal.health.failed} fail
                    </div>
                    {heal.rebuilding && (
                      <div className="rounded-md border border-amber-600/50 bg-amber-500/10 px-2 py-1 font-mono text-12 font-semibold uppercase tracking-wider text-amber-700 dark:text-amber-300">
                        rebuild running — gaps are expected right now
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={runHeal}
                      disabled={healBusy}
                      className="ml-auto inline-flex h-8 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 font-mono text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
                    >
                      {healBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Wrench className="h-4 w-4" aria-hidden />}
                      {healBusy ? "Healing…" : "Run health check"}
                    </button>
                  </div>

                  {healMsg && (
                    <p
                      role="status"
                      className={cn(
                        "mb-3 rounded-md border px-3 py-2 font-mono text-13 leading-relaxed",
                        isFail(healMsg)
                          ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                          : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                      )}
                    >
                      {healMsg}
                    </p>
                  )}

                  {heal.history.length > 1 && (
                    <p className="mb-3 font-mono text-13 text-term-subtle">
                      score history:{" "}
                      {heal.history
                        .slice(0, 12)
                        .reverse()
                        .map((h) => h.scoreAfter)
                        .join(" → ")}
                      {" (oldest → newest)"}
                    </p>
                  )}

                  <div className="overflow-hidden rounded-md border border-term-border">
                    <div className="border-b border-term-border bg-term-inset/50 px-3 py-2 text-13 font-semibold uppercase tracking-wider text-term-faint">
                      Health checks ({heal.health.checks.length})
                    </div>
                    <ul className="max-h-56 overflow-y-auto scrollbar divide-y divide-term-border/60">
                      {heal.health.checks.map((c) => (
                        <li key={c.id} className="flex items-start gap-2 px-3 py-2">
                          {c.status === "PASS" ? (
                            <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                          ) : c.status === "INFO" ? (
                            <Info className="mt-1 h-4 w-4 shrink-0 text-term-faint" aria-hidden />
                          ) : c.status === "WARN" ? (
                            <CircleDot className="mt-1 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
                          ) : (
                            <XCircle className="mt-1 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden />
                          )}
                          <div className="min-w-0">
                            <p className="text-13 font-semibold leading-snug text-term-fg">{c.label}</p>
                            <p className="text-13 leading-snug text-term-muted">{c.detail}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>

                  {heal.openProblems.length > 0 && (
                    <div className="mt-3 overflow-hidden rounded-md border border-term-border">
                      <div className="border-b border-term-border bg-term-inset/50 px-3 py-2 text-13 font-semibold uppercase tracking-wider text-term-faint">
                        Open problems ({heal.openProblems.length}) — auto-repair targets
                      </div>
                      <ul className="max-h-40 overflow-y-auto scrollbar divide-y divide-term-border/60">
                        {heal.openProblems.slice(0, 10).map((p) => (
                          <li key={p.id} className="px-3 py-2">
                            <p className="font-mono text-13 leading-snug text-term-muted">
                              <span className={cn("font-semibold", p.severity === "high" ? "text-rose-700 dark:text-rose-300" : "text-amber-700 dark:text-amber-300")}>{p.kind}</span>{" "}
                              · {p.where}
                            </p>
                            {p.detail && <p className="text-13 leading-snug text-term-faint">{p.detail.slice(0, 180)}</p>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {heal.recentActions.length > 0 && (
                    <div className="mt-3 overflow-hidden rounded-md border border-term-border">
                      <div className="border-b border-term-border bg-term-inset/50 px-3 py-2 text-13 font-semibold uppercase tracking-wider text-term-faint">
                        Change log — exactly what the engine changed (newest first)
                      </div>
                      <ul className="max-h-48 overflow-y-auto scrollbar divide-y divide-term-border/60">
                        {heal.recentActions.slice(0, 12).map((a) => (
                          <li key={a.id} className="px-3 py-2">
                            <p className="font-mono text-12 uppercase tracking-wider text-term-faint">
                              {new Date(a.createdAt).toLocaleString("en-IN", { dateStyle: "short", timeStyle: "short", timeZone: "Asia/Kolkata" })} · {a.category} · {a.routine} ·{" "}
                              <span
                                className={cn(
                                  a.outcome === "ok"
                                    ? "text-emerald-700 dark:text-emerald-300"
                                    : a.outcome === "error"
                                      ? "text-rose-700 dark:text-rose-300"
                                      : "text-amber-700 dark:text-amber-300",
                                )}
                              >
                                {a.outcome}
                              </span>
                            </p>
                            <p className="text-13 leading-snug text-term-muted">{a.action}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </>
              )}
            </section>

            </TabsContent>
  );
}


export function ImproveTab({
  improve,
  improveBusy,
  improveMsg,
  showDismissed,
  runImprovementPass,
  dismissImprovement,
  restoreImprovement,
  setShowDismissed,
}: {
  improve: {
    score: number; verdict: string; open: number; autoApplied: number; dismissed: number;
    lastPass: { ranAt: string; reason: string; suggestionsOpen: number; suggestionsNew: number; autoApplied: number; areaSummaries: Array<{ area: string; note: string }> } | null;
    suggestions: Array<{ id: string; area: string; title: string; detail: string; impact: string; effort: string; status: string; updatedAt: string }>;
    dismissedRows?: Array<{ id: string; area: string; title: string; detail: string; impact: string; effort: string; status: string; updatedAt: string }>;
    scheduled: { armed: boolean; intervalMinutes: number; nextRunAt: string | null };
    passRunning?: boolean;
  } | null;
  improveBusy: boolean;
  improveMsg: string | null;
  showDismissed: boolean;
  runImprovementPass: () => void;
  dismissImprovement: (id: string) => void;
  restoreImprovement: (id: string) => void;
  setShowDismissed: React.Dispatch<React.SetStateAction<boolean>>;
}) {
  return (
            <TabsContent value="improve" className="space-y-5">
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <Sparkles className="h-4 w-4 text-violet-600 dark:text-violet-400" aria-hidden /> The app&apos;s own improvement ideas
              </h3>
              <p className="mb-3 text-13 leading-relaxed text-term-muted">
                While you use the app, it quietly checks itself: are all functions working, which parts could be better,
                what could be added. Each finding becomes a suggestion below — <span className="font-medium text-term-fg">you decide</span> what
                happens with it. Dismissed suggestions never come back on their own; they wait in your
                <span className="font-medium text-term-fg"> Dismissed list</span> so you can restore them any time.
              </p>
              <details className="mb-3 rounded-md border border-term-border bg-term-wash/30 px-3 py-2">
                <summary className="cursor-pointer text-13 font-medium text-term-subtle outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-sm">How does this work? (details)</summary>
                <p className="mt-2 text-13 leading-relaxed text-term-muted">
                  Every hour the improvement engine probes the app&apos;s own functions with real calls, reads the database,
                  and checks which websites are wired, which engines run automatically and which have tests. Findings are
                  prioritized by impact and effort. Safe data repairs (like topping up thin fund history) are applied
                  automatically; code-level ideas are only ever suggestions. How much data is imported is shown as honest
                  status — never suggested as an improvement, because importing data is your decision.
                </p>
              </details>
              {improve === null ? (
                <p className="text-13 text-term-subtle">Loading the improvement status…</p>
              ) : (
                <>
                  <div className="mb-3 flex flex-wrap items-center gap-3">
                    <div
                      className={cn(
                        "flex items-baseline gap-2 rounded-md border px-3 py-2 tabular-nums",
                        improve.score >= 95
                          ? "border-emerald-600/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : improve.score >= 80
                            ? "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                            : "border-rose-600/50 bg-rose-500/10 text-rose-700 dark:text-rose-300",
                      )}
                    >
                      <span className="text-lg font-semibold leading-none">{improve.score}</span>
                      <span className="text-13 text-term-subtle">/ 100</span>
                      <span className="ml-1 text-13 font-semibold uppercase tracking-wider">{improve.verdict}</span>
                    </div>
                    <div className="text-13 text-term-subtle">
                      {improve.open} open · {improve.autoApplied} auto-repaired · {improve.dismissed} dismissed
                    </div>
                    <div className="text-13 text-term-faint">
                      {improve.scheduled.armed
                        ? `checks itself every hour${improve.scheduled.nextRunAt ? ` · next ${new Date(improve.scheduled.nextRunAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST` : ""}`
                        : "self-check idle"}
                    </div>
                    <button
                      type="button"
                      onClick={runImprovementPass}
                      disabled={improveBusy}
                      className="ml-auto inline-flex h-8 items-center gap-2 rounded-md border border-violet-600/50 bg-violet-500/10 px-3 font-mono text-13 font-semibold text-violet-700 transition-colors hover:bg-violet-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-violet-300"
                    >
                      {improveBusy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Sparkles className="h-4 w-4" aria-hidden />}
                      {improveBusy ? "Checking…" : "Check for improvements now"}
                    </button>
                    <LogsDownloadButton
                      what="improvements"
                      label="Download suggestions"
                      title="Download the open improvement suggestions (plus the dismissed history) as a JSON file — every area, impact and evidence exactly as stored"
                      variant="violet"
                      className="h-8 px-3 text-13"
                    />
                  </div>
                  <LogsDownloadHint className="mb-3 mt-1" />

                  {improveMsg && (
                    <p
                      role="status"
                      className={cn(
                        "mb-3 rounded-md border px-3 py-2 text-13 leading-relaxed",
                        isFail(improveMsg)
                          ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                          : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                      )}
                    >
                      {improveMsg}
                    </p>
                  )}

                  {improve.lastPass && (
                    <details className="mb-3 overflow-hidden rounded-md border border-term-border">
                      <summary className="cursor-pointer bg-term-inset/50 px-3 py-2 text-13 font-semibold text-term-subtle outline-none focus-visible:ring-3 focus-visible:ring-ring/50 rounded-sm">
                        Last check — {new Date(improve.lastPass.ranAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST — what it looked at
                      </summary>
                      <ul className="divide-y divide-term-border/60">
                        {improve.lastPass.areaSummaries.map((a) => (
                          <li key={a.area} className="flex flex-wrap gap-x-2 gap-y-0.5 px-3 py-2 text-12 leading-relaxed sm:flex-nowrap">
                            <span className="w-40 shrink-0 font-medium text-term-subtle">{PLAIN_AREAS[a.area] ?? a.area.replace(/-/g, " ")}</span>
                            <span className="min-w-0 text-term-muted">{a.note}</span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  {improve.suggestions.length === 0 ? (
                    <p className="text-13 text-term-subtle">
                      No open suggestions — nothing found to improve right now (the hourly check keeps watching).
                    </p>
                  ) : (
                    <div className="overflow-hidden rounded-md border border-term-border">
                      <div className="border-b border-term-border bg-term-inset/50 px-3 py-2 text-13 font-semibold text-term-subtle">
                        Open suggestions — most important first ({improve.suggestions.length})
                      </div>
                      <ul className="max-h-96 divide-y divide-term-border/60 overflow-y-auto scrollbar">
                        {improve.suggestions.map((s) => (
                          <li key={s.id} className="px-3 py-3">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={cn(
                                  "rounded-md border px-2 py-1 text-13 font-semibold",
                                  s.impact === "high"
                                    ? "border-rose-600/50 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                                    : s.impact === "medium"
                                      ? "border-amber-600/50 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                                      : "border-teal-600/50 bg-teal-500/10 text-teal-700 dark:text-teal-300",
                                )}
                              >
                                {s.impact} impact · {s.effort} effort
                              </span>
                              <span className="text-12 text-term-faint">{PLAIN_AREAS[s.area] ?? s.area.replace(/-/g, " ")}</span>
                              <span className="min-w-0 flex-1 text-14 font-semibold leading-snug text-term-fg">{s.title}</span>
                              <button
                                type="button"
                                onClick={() => void dismissImprovement(s.id)}
                                title="Not interested — this moves to your Dismissed list below, and it will not come back on its own. You can restore it there any time."
                                className="inline-flex h-8 shrink-0 items-center rounded-md border border-term-border px-3 font-mono text-13 font-semibold text-term-subtle transition-colors hover:bg-term-wash/40 hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                              >
                                Not interested
                              </button>
                            </div>
                            <p className="mt-1 text-13 leading-relaxed text-term-muted">{s.detail}</p>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="mt-4 overflow-hidden rounded-md border border-term-border">
                    <button
                      type="button"
                      onClick={() => setShowDismissed((v) => !v)}
                      aria-expanded={showDismissed}
                      className="flex w-full items-center gap-2 bg-term-inset/50 px-3 py-2 text-left text-13 font-semibold text-term-subtle transition-colors hover:bg-term-inset focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                    >
                      <span className={cn("transition-transform", showDismissed && "rotate-90")} aria-hidden>
                        <ChevronRight className="h-4 w-4" />
                      </span>
                      Dismissed suggestions ({improve.dismissedRows?.length ?? improve.dismissed})
                      <span className="ml-auto font-normal text-12 text-term-faint">
                        {showDismissed ? "hide" : "show"} — restore any time
                      </span>
                    </button>
                    {showDismissed && (
                      (improve.dismissedRows?.length ?? 0) === 0 ? (
                        <p className="px-3 py-3 text-13 text-term-subtle">
                          Nothing dismissed yet. Suggestions you mark &quot;Not interested&quot; are saved here — they never
                          come back on their own, and you can bring them back whenever you want.
                        </p>
                      ) : (
                        <ul className="max-h-80 divide-y divide-term-border/60 overflow-y-auto scrollbar">
                          {improve.dismissedRows?.map((s) => (
                            <li key={s.id} className="px-3 py-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-12 text-term-faint">{PLAIN_AREAS[s.area] ?? s.area.replace(/-/g, " ")}</span>
                                <span className="min-w-0 flex-1 text-13 font-medium leading-snug text-term-fg">{s.title}</span>
                                <button
                                  type="button"
                                  onClick={() => void restoreImprovement(s.id)}
                                  title="Bring this suggestion back to the open list above"
                                  className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md border border-violet-600/50 bg-violet-500/10 px-3 text-13 font-semibold text-violet-700 transition-colors hover:bg-violet-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-violet-300"
                                >
                                  <RotateCcw className="h-4 w-4" aria-hidden /> Restore
                                </button>
                              </div>
                              <p className="mt-1 text-12 leading-relaxed text-term-faint">
                                {s.detail}
                                <span className="block pt-1 text-12 text-term-faint">
                                  dismissed {new Date(s.updatedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
                                </span>
                              </p>
                            </li>
                          ))}
                        </ul>
                      )
                    )}
                  </div>
                </>
              )}
            </section>
            </TabsContent>
  );
}


export function MaintenanceTab({
  rebuild,
  rebuildMsg,
  rebuildArmed,
  setRebuildArmed,
  runRebuild,
  healBusy,
}: {
  rebuild: RebuildPayload["status"] | null;
  rebuildMsg: string | null;
  rebuildArmed: boolean;
  setRebuildArmed: React.Dispatch<React.SetStateAction<boolean>>;
  runRebuild: () => void;
  healBusy: boolean;
}) {
  return (
            <TabsContent value="maintenance" className="space-y-5">
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-12 font-semibold uppercase tracking-wider text-term-subtle">
                <AlertTriangle className="h-4 w-4 text-rose-600 dark:text-rose-400" aria-hidden /> Rebuild all data — delete everything fetched, re-fetch fresh under the current rules
              </h3>
              <p className="mb-3 text-xs leading-relaxed text-term-muted">
                Old data was collected under older rules — this deletes <span className="font-medium text-term-fg">every fetched market row</span>{" "}
                (companies, statements, funds, NAVs, prices, research, orders, insider, announcements) and re-fetches everything fresh
                under the <span className="font-medium text-term-fg">current</span> rules: the verification engine crosschecks every number between two
                independent sources before it is stored, and conflicting data is rejected — never written.{" "}
                <span className="font-medium text-term-fg">No automatic backup is taken</span> — backups are manual (Settings → Data → BACKUP
                DATABASE, a separate function that already exists), so take one first if you want a safety copy.{" "}
                <span className="font-medium text-term-fg">Deep research is NOT triggered</span> by the rebuild — it runs only from your own
                triggers. Your watchlist, portfolios, holdings, theses and settings are kept. After the rebuild, the background engines keep
                filling coverage to 100% and the self-heal engine keeps repairing gaps.
              </p>

              {rebuildMsg && (
                <p
                  role="status"
                  className={cn(
                    "mb-3 rounded-md border px-3 py-2 font-mono text-13 leading-relaxed",
                    isFail(rebuildMsg)
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                      : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                  )}
                >
                  {rebuildMsg}
                </p>
              )}

              {rebuild && rebuild.status !== "never" && (
                <div className="mb-3 overflow-hidden rounded-md border border-term-border">
                  <div className="border-b border-term-border bg-term-inset/50 px-3 py-2 flex items-center gap-2 text-13 font-semibold uppercase tracking-wider text-term-faint">
                    <span>Rebuild progress</span>
                    <span
                      className={cn(
                        "rounded-md px-2 py-1 text-12 font-semibold",
                        rebuild.status === "running"
                          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                          : rebuild.status === "done"
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-rose-500/15 text-rose-700 dark:text-rose-300",
                      )}
                    >
                      {rebuild.status === "running" ? "RUNNING" : rebuild.status === "done" ? "DONE" : rebuild.status.toUpperCase()}
                    </span>
                    {rebuild.status === "running" && <Loader2 className="ml-auto h-4 w-4 animate-spin text-amber-600" aria-hidden />}
                  </div>
                  <ul className="divide-y divide-term-border/60">
                    {rebuild.stages.map((s) => (
                      <li key={s.id} className="flex items-start gap-2 px-3 py-2">
                        {s.status === "done" ? (
                          <CheckCircle2 className="mt-1 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                        ) : s.status === "running" ? (
                          <Loader2 className="mt-1 h-4 w-4 shrink-0 animate-spin text-amber-600 dark:text-amber-400" aria-hidden />
                        ) : s.status === "error" ? (
                          <XCircle className="mt-1 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden />
                        ) : (
                          <CircleDot className="mt-1 h-4 w-4 shrink-0 text-term-faint" aria-hidden />
                        )}
                        <div className="min-w-0">
                          <p className="text-13 font-semibold leading-snug text-term-fg">{s.label}</p>
                          <p className="text-13 leading-snug text-term-muted">{s.note ?? s.action}</p>
                        </div>
                      </li>
                    ))}
                  </ul>
                  {rebuild.error && (
                    <p className="border-t border-term-border px-3 py-2 font-mono text-13 text-rose-700 dark:text-rose-300">
                      {rebuild.error}
                    </p>
                  )}
                </div>
              )}

              {rebuild?.status === "running" ? (
                <p className="font-mono text-13 text-amber-700 dark:text-amber-300">
                  Rebuild in progress — each stage finishes into the list above; the app stays usable while it runs.
                </p>
              ) : rebuildArmed ? (
                <div className="rounded-md border border-rose-500/30 bg-rose-500/5 p-3">
                  <p className="mb-2 text-13 leading-relaxed text-rose-700 dark:text-rose-300">
                    This will WIPE every fetched market row right now — NO automatic backup is taken (manual backups live in Settings → Data).
                    The universe and funds come back within minutes; company statements re-import in background batches under the verification
                    rules; deep research is NOT triggered. Are you sure?
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={runRebuild}
                      className="inline-flex h-8 items-center gap-2 rounded-md border border-destructive bg-destructive px-3 font-mono text-13 font-semibold text-destructive-foreground transition-colors hover:bg-destructive/90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <AlertTriangle className="h-4 w-4" aria-hidden /> Yes — wipe &amp; re-fetch everything
                    </button>
                    <button
                      type="button"
                      onClick={() => setRebuildArmed(false)}
                      className="inline-flex h-8 items-center rounded-md border border-term-border px-3 font-mono text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setRebuildArmed(true)}
                  disabled={healBusy}
                  className="inline-flex h-8 items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 font-mono text-13 font-semibold text-rose-700 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-rose-300"
                >
                  <AlertTriangle className="h-4 w-4" aria-hidden /> Rebuild all data (delete + fresh fetch)
                </button>
              )}
            </section>
            </TabsContent>
  );
}
