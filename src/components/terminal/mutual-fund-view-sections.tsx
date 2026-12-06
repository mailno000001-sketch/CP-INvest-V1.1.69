"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { safeExternalHref } from "@/lib/safe-url";
import { fmtCr, fmtPct, fmtPrice, fmtScore, scoreTone, scoreBg, pctTone } from "@/lib/format";
import {
  PieChart,
  RefreshCw,
  TrendingUp,
  ArrowUpRight,
  ChevronRight,
  Info,
  Layers,
  ShieldCheck,
  History,
  Activity,
  AlertTriangle,
  Globe,
  BookOpen,
  UserCog,
  GitCompare,
  Gauge,
  Wallet,
} from "lucide-react";
import { SkeletonRows, Stat, Badge, ScoreBar, WhyExpander, MetricCell, SectionCard, DetailMetric, fmtSweep } from "./ui-bits";
import { FundManagerTimeline } from "./wave-a-panels";
import { PriceChart } from "./live-price-chart";
import { DonutChart } from "./charts";
import { toast } from "sonner";
import { describeStyleDays } from "@/lib/engine/fund-style-drift";
import type { FundStyleSnapshotLite, FundStyleWatch } from "@/lib/engine/fund-style-drift";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { FundProjectionPanel, PredictionButton } from "./prediction-dialog";
import { OVERLAP_HEAVY_THRESHOLD, OVERLAP_TWINS_THRESHOLD } from "@/lib/engine/fund-overlap";
import type {
  FundRow,
  FundSourceSummaryLite,
  RegistryStatsLite,
  FundSourceDetailLite,
  Pillar,
  MfInvestorScoreRowJson,
  MfInvestorScoresJson,
  FundListResponse,
  NavPoint,
  NavStats,
  ReturnBasis,
  FundDetailResponse,
  FundSweepResponse,
  FundHoldingSectorSlice,
  FundPositionLite,
  FundPositionsResponse,
  FundSellResultLite,
  FundBuyResultLite,
  ScenarioOutcomeLite,
  FundScenariosResponse,
  FundRiskMetricsResponse,
  FundToolsResponse,
  FundOverlapResponse,
  FundOverlapMultiResponse,
} from "./mutual-fund-view-types";
import {
  fmtAgo,
  hostnameOf,
  msSweepNote,
  scoreBarTone,
  OUTLOOK_TONE,
  CONVICTION_TONE,
  vsMedian,
  fmtInr,
  fmtInrSigned,
  pnlTone,
  TAB_TRIGGER_BASE,
  MASTER_KIND_BG,
  masterBarTone,
  MASTER_RULE_COVERAGE,
  styleWatchStatusTone,
  MIN_SCORE_COVERAGE,
} from "./mutual-fund-view-helpers";

function EmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-lg border border-dashed border-term-border-strong bg-term-surface px-3 py-3 text-13 leading-relaxed text-term-faint">
      {children}
    </p>
  );
}

function PillarRow({ p }: { p: Pillar }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-13 font-semibold text-term-subtle">{p.label}</span>
        <span
          className={cn("font-mono text-xs font-bold tabular-nums", p.score != null ? scoreTone((p.score / p.max) * 100) : "text-term-faint")}
          title={p.score == null ? "Insufficient data — pillar not scored, never estimated" : `${p.score}/${p.max}`}
        >
          {p.score != null ? `${p.score}/${p.max}` : `—/${p.max}`}
        </span>
      </div>
      {p.score != null && (
        <div className="mt-1">
          <ScoreBar score={p.score} max={p.max} toneClass={scoreBarTone((p.score / p.max) * 100)} />
        </div>
      )}
      <WhyExpander why={p.why} />
    </div>
  );
}

export function AmfiCodeChip({ code, className }: { code: string | null; className?: string }) {
  if (!code) return null;
  return (
    <span
      title="AMFI scheme code — the fund's unique ID (funds can share names; the code is always distinct)"
      className={cn(
        "shrink-0 rounded-md border border-term-border-strong bg-term-inset/60 px-1 font-mono text-12 font-medium tabular-nums text-term-faint",
        className,
      )}
    >
      code {code}
    </span>
  );
}

function SourceChip({ s }: { s: FundSourceSummaryLite }) {
  const tip = [
    `${s.label} served ${s.fields}/10 engine fields`,
    s.complete ? "COMPLETE — this site alone; future sweeps consult only it (no other site, no AI search)" : null,
    `served ${fmtAgo(s.lastServedAt)}`,
    s.evictions > 0 ? `${s.evictions} eviction${s.evictions === 1 ? "" : "s"}` : null,
    s.missing.length > 0 ? `missing everywhere: ${s.missing.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <span
      title={tip}
      className={cn(
        "inline-flex max-w-full items-center gap-1 rounded-md border px-1 py-1 text-12 font-semibold leading-none tabular-nums whitespace-nowrap",
        s.complete
          ? "border-emerald-600/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
          : "border-term-border-strong bg-term-inset/60 text-term-faint",
      )}
    >
      {s.label} {s.fields}/10
    </span>
  );
}

export function FundSourceChips({ sources }: { sources: FundSourceSummaryLite[] | null | undefined }) {
  if (!sources || sources.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1" aria-label="Websites serving this fund's data">
      {sources.map((s) => (
        <SourceChip key={s.sourceId} s={s} />
      ))}
    </div>
  );
}

function SourceStat({ label, value, sub, tone, title }: { label: string; value: string; sub?: string; tone?: string; title?: string }) {
  return (
    <div
      title={title}
      className="min-w-23 max-w-full rounded-md border border-term-border bg-term-inset/60 px-2 py-2"
    >
      <div className="text-12 font-semibold text-term-faint">{label}</div>
      <div className={cn("font-mono text-sm font-bold tabular-nums", tone ?? "text-term-fg")}>{value}</div>
      {sub && <div className="text-12 leading-tight text-term-faint">{sub}</div>}
    </div>
  );
}

export function UniverseWatchSection({ changes }: { changes: NonNullable<FundListResponse["universeChanges"]> | null }) {
  const [open, setOpen] = React.useState(false);
  const added = changes?.added ?? [];
  const removed = changes?.removed ?? [];
  return (
    <SectionCard
      title="AMFI universe watch"
      subtitle={
        changes == null
          ? "no diff yet — the composition diff starts from the second AMFI import (the first import is the anchor)"
          : `master list as of ${changes.dateKey}: ${added.length} scheme${added.length === 1 ? "" : "s"} added · ${removed.length} removed`
      }
    >
      <p className="text-13 leading-relaxed text-term-faint">
        Deep-research sweep coverage: the 12 equity categories (Large Cap · Large & Mid · Mid Cap · Small Cap · Multi Cap · Flexi Cap · ELSS · Value · Focused · Dividend Yield · Sectoral/Thematic · Equity).
        Index, Hybrid and Debt funds are IMPORTED and NAV-tracked but EXCLUDED from the deep holdings sweep — their rows carry NAV history and scores from the light tier, never a holdings-based deep analysis (stated, not hidden).
      </p>
      {changes != null && (added.length > 0 || removed.length > 0) && (
        <>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            className="mt-2 inline-flex items-center gap-1 text-12 font-medium text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
          >
            {open ? "Hide the changed schemes" : `Show the ${added.length + removed.length} changed scheme${added.length + removed.length === 1 ? "" : "s"} →`}
          </button>
          {open && (
            <div className="mt-2 max-h-64 space-y-2 overflow-y-auto pr-1">
              {removed.length > 0 && (
                <div>
                  <p className="text-12 font-semibold text-rose-700 dark:text-rose-300">Removed from the master list ({removed.length}) — their stored NAV is now frozen:</p>
                  <ul className="mt-1 space-y-1">
                    {removed.slice(0, 60).map((r) => (
                      <li key={`rm-${r.schemeName}`} className="text-13 leading-snug text-term-subtle" title={r.amfiCode ?? undefined}>
                        · {r.schemeName}{r.amfiCode != null ? ` (code ${r.amfiCode})` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {added.length > 0 && (
                <div>
                  <p className="text-12 font-semibold text-emerald-700 dark:text-emerald-300">New in the master list ({added.length}):</p>
                  <ul className="mt-1 space-y-1">
                    {added.slice(0, 60).map((r) => (
                      <li key={`add-${r.schemeName}`} className="text-13 leading-snug text-term-subtle" title={r.amfiCode ?? undefined}>
                        · {r.schemeName}{r.amfiCode != null ? ` (code ${r.amfiCode})` : ""}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </SectionCard>
  );
}

export function SourceMapSection({ sourceMap }: { sourceMap: RegistryStatsLite | null }) {

  const [open, setOpen] = React.useState(false);
  const empty = sourceMap == null || (sourceMap.entities ?? 0) === 0;
  if (empty) {
    return (
      <SectionCard title="Data sources" subtitle="which website serves which fund's data — summary counts and the per-website registry">
        <p className="text-13 text-term-faint">No website flags yet — run a deep sweep and every website consulted is flagged here.</p>
      </SectionCard>
    );
  }
  const live = sourceMap.perSource.filter((s) => s.entities > 0);

  const withGaps = sourceMap.fundsWithGaps ?? Math.max(0, sourceMap.entities - sourceMap.completeEntities);
  const missing = (sourceMap.missingFieldCounts ?? []).slice(0, 6);
  return (
    <SectionCard
      title="Data sources"
      subtitle={`${sourceMap.completeEntities.toLocaleString("en-IN")} of ${sourceMap.entities.toLocaleString("en-IN")} flagged funds complete on one website · ${withGaps.toLocaleString("en-IN")} with gaps being filled`}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mb-2 inline-flex items-center gap-1 text-12 font-medium text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
      >
        {open ? "Hide the per-website registry" : "Show the per-website registry →"}
      </button>
      {open && (
      <>
      <div className="flex flex-wrap items-stretch gap-2">
        <SourceStat label="Flagged" value={sourceMap.entities.toLocaleString("en-IN")} sub="funds in the registry" title="Funds with at least one website availability flag" />
        <SourceStat
          label="Complete"
          value={sourceMap.completeEntities.toLocaleString("en-IN")}
          sub="funds the engine never re-searches"
          tone="text-emerald-700 dark:text-emerald-300"
          title="Funds whose FULL data one single website served — future sweeps consult ONLY that site (no other site, no AI search)"
        />
        <SourceStat
          label="With gaps"
          value={withGaps.toLocaleString("en-IN")}
          sub="fields still missing somewhere"
          tone={withGaps > 0 ? "text-amber-700 dark:text-amber-300" : undefined}
          title="Funds with a non-empty still-missing ledger — the next sweep searches ONLY those fields, on the next websites in priority order"
        />
        <SourceStat label="Evictions" value={sourceMap.evictions.toLocaleString("en-IN")} sub="stale flags re-found" title="Times fields a website stopped serving were evicted and re-found elsewhere" />
      </div>
      {live.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {live.map((s) => (
            <span
              key={s.sourceId}
              title={[
                `${s.label} (${s.site})`,
                `${s.entities.toLocaleString("en-IN")} flagged fund${s.entities === 1 ? "" : "s"}`,
                `${s.completeEntities} complete on this site alone`,
                `${s.fieldsServed} field-instance${s.fieldsServed === 1 ? "" : "s"} served`,
                s.failures > 0 ? `${s.failures} failed row${s.failures === 1 ? "" : "s"}` : null,
                s.evictions > 0 ? `${s.evictions} eviction${s.evictions === 1 ? "" : "s"}` : null,
                s.structured ? "structured fetch (zero AI tokens)" : "AI layer — consulted last, field-targeted",
              ]
                .filter(Boolean)
                .join(" · ")}
              className={cn(
                "inline-flex max-w-full flex-wrap items-center rounded-md border px-2 py-1 text-12 font-medium leading-tight",
                s.completeEntities > 0
                  ? "border-emerald-600/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                  : "border-term-border-strong bg-term-inset/60 text-term-muted",
              )}
            >
              {s.label} — {s.entities.toLocaleString("en-IN")} {s.entities === 1 ? "fund" : "funds"} · {s.completeEntities} complete
            </span>
          ))}
        </div>
      )}
      {missing.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-12 font-medium text-term-faint" title="Fields no website serves for any flagged fund — the next sweep searches only these">Still missing everywhere</span>
          {missing.map((m) => (
            <span
              key={m.field}
              title={`${m.entities} fund${m.entities === 1 ? "" : "s"} still miss${m.entities === 1 ? "es" : ""} this field on every website — the next sweep searches only these`}
              className="rounded-md border border-amber-600/50 bg-amber-500/10 px-1 py-1 font-mono text-12 font-medium tabular-nums text-amber-700 dark:text-amber-300"
            >
              {m.field} ×{m.entities}
            </span>
          ))}
        </div>
      )}
      </>
      )}
    </SectionCard>
  );
}

function SourceFlagsSection({ flags }: { flags: FundSourceDetailLite[] }) {
  const ledger = flags.length > 0 ? flags[0]?.missing ?? [] : [];
  return (
    <section aria-labelledby="mf-src-flags">
      <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
        <Globe className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
        <span id="mf-src-flags">Data sources — which website serves which field</span>
      </h3>
      {flags.length === 0 ? (
        <EmptyNote>
          No website flags yet — this fund has not been swept (AMFI import rows carry only NAV, code and category). Run a
          deep sweep and every website consulted is flagged here.
        </EmptyNote>
      ) : (
        <div className="space-y-2">
          {flags.map((fl) => {
            const host = hostnameOf(fl.sourceUrl);
            return (
              <div key={fl.sourceId} className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-xs font-semibold text-term-fg">{fl.label}</span>
                  {host && (
                    <a
                      href={safeExternalHref(fl.sourceUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={fl.sourceUrl as string}
                      className="inline-flex items-center gap-1 rounded-md text-12 text-teal-700 underline decoration-dotted underline-offset-2 transition-colors hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                    >
                      {host} <ArrowUpRight className="h-3 w-3" aria-hidden />
                    </a>
                  )}
                  {fl.complete ? (
                    <Badge
                      className="border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                      title="This ONE website served every engine field — future sweeps consult only it (no other site, no AI search)"
                    >
                      Complete
                    </Badge>
                  ) : (
                    <Badge title={`this site serves ${fl.fields.length} of the 10 engine fields — the rest are searched on other sites`}>
                      {fl.fields.length}/10 fields
                    </Badge>
                  )}
                  <span className="text-12 text-term-faint" title={`last served ${fmtSweep(fl.lastServedAt)}`}>
                    served {fmtAgo(fl.lastServedAt)}
                  </span>
                  {fl.evictions > 0 && (
                    <span
                      className="text-12 text-amber-700/80 dark:text-amber-300/80"
                      title={`times fields this site stopped serving were evicted and re-found elsewhere`}
                    >
                      {fl.evictions} eviction{fl.evictions === 1 ? "" : "s"}
                    </span>
                  )}
                  {fl.failCount > 0 && (
                    <span
                      className="text-12 text-rose-700/80 dark:text-rose-300/80"
                      title={`last failed ${fl.lastFailedAt ? fmtAgo(fl.lastFailedAt) : "—"} — recently-failed sites are skipped for this fund for a while`}
                    >
                      {fl.failCount} fail{fl.failCount === 1 ? "" : "s"}
                    </span>
                  )}
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {fl.fields.map((f) => (
                    <span key={f} className="rounded-md border border-term-border bg-term-inset/60 px-1 py-1 font-mono text-12 leading-none text-term-faint">
                      {f}
                    </span>
                  ))}
                  {fl.fields.length === 0 && (
                    <span className="text-12 text-term-faint" title="a negative marker row — this site failed; it is retried only after the retry window">
                      no fields served yet (failure marker)
                    </span>
                  )}
                </div>
              </div>
            );
          })}
          {ledger.length > 0 ? (
            <p
              className="rounded-lg border border-amber-600/50 bg-amber-500/10 px-3 py-2 text-13 leading-relaxed text-amber-800 dark:text-amber-300"
              role="note"
              title="The still-missing ledger — saved per fund; the exact target list for the next sweep"
            >
              Still missing everywhere: {ledger.join(", ")} — the next sweep searches only these.
            </p>
          ) : (
            <p
              className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-3 py-2 text-13 text-emerald-700 dark:text-emerald-300"
              role="note"
              title="No field is missing on every website — the engine's field vocabulary is fully served for this fund"
            >
              All engine fields served.
            </p>
          )}
        </div>
      )}
    </section>
  );
}

function TrackedNavSection({ navHistory, navStats, returnBasis }: { navHistory: NavPoint[]; navStats: NavStats; returnBasis?: ReturnBasis | null }) {
  const clean = React.useMemo(
    () => navHistory.filter((p) => p.nav > 0 && /^\d{4}-\d{2}-\d{2}$/.test(p.dateKey)),
    [navHistory],
  );
  return (
    <section aria-labelledby="mf-nav">
      <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
        <Activity className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
        <span id="mf-nav" title="AMFI publishes every scheme's NAV daily; this terminal records it and also backfills the older history">Real NAV history — AMFI-published (tracked daily + backfilled from AMFI records)</span>
      </h3>
      {navStats.points < 2 || clean.length < 2 ? (
        <EmptyNote>
          {navStats.points <= 0
            ? "No NAV point recorded yet — the first point arrives with the next AMFI import (20:30 IST)."
            : navStats.points === 1
              ? `Tracking started ${navStats.firstDateKey ?? "—"} — 1 NAV point recorded. Points accrue with every daily import (20:30 IST); returns appear from the 2nd point, annualised after 30 days.`
              : `Only ${navStats.points} NAV points recorded so far — returns appear from the 2nd point, annualised after 30 days (never from short spans).`}
        </EmptyNote>
      ) : (
        <>
          <div className="rounded-lg border border-term-border bg-term-surface p-2">
            <PriceChart points={clean.map((p) => ({ date: p.dateKey, close: p.nav }))} height={180} />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-12 tabular-nums">
            <span className="rounded-md border border-term-border bg-term-inset/60 px-2 py-1 text-term-faint" title="Real AMFI NAV points — daily tracking + backfilled AMFI history (row-level provenance in the database)">
              Points {navStats.points.toLocaleString("en-IN")}
            </span>
            <span className="rounded-md border border-term-border bg-term-inset/60 px-2 py-1 text-term-faint" title="Calendar days between the first and last available NAV">
              Days {navStats.days != null ? navStats.days.toLocaleString("en-IN") : "—"}
            </span>
            <span className="rounded-md border border-term-border bg-term-inset/60 px-2 py-1 text-term-faint" title="Point-to-point return over the tracked span (NOT annualised)">
              Total <MetricCell v={navStats.absReturnPct}>{fmtPct(navStats.absReturnPct, 1, true)}</MetricCell>
            </span>
            <span
              className="rounded-md border border-term-border bg-term-inset/60 px-2 py-1 text-term-faint"
              title="CAGR — annualised only when the tracked span is ≥ 30 days (never from short spans)"
            >
              CAGR <MetricCell v={navStats.cagrPct}>{fmtPct(navStats.cagrPct, 1, true)}</MetricCell>
            </span>
            {returnBasis != null && returnBasis.basis === "total-return" && (
              <span
                className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-semibold text-emerald-700 dark:text-emerald-300"
                title={returnBasis.note}
              >
                IDCW total return — {returnBasis.reinvestedPayouts} payout(s) reinvested
              </span>
            )}
          </div>
          {returnBasis != null && returnBasis.basis === "total-return" && (
            <p className="mt-1 text-11 leading-relaxed text-term-faint">{returnBasis.note}</p>
          )}
        </>
      )}
    </section>
  );
}

export function PageJump({ page, pageCount, onPage }: { page: number; pageCount: number; onPage: (p: number) => void }) {
  const [text, setText] = React.useState(String(page));
  React.useEffect(() => setText(String(page)), [page]);

  const commit = () => {
    const parsed = Number.parseInt(text, 10);
    if (Number.isNaN(parsed)) {
      setText(String(page));
      return;
    }
    const n = Math.max(1, Math.min(pageCount, parsed));
    setText(String(n));
    if (n !== page) onPage(n);
  };

  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="number"
        inputMode="numeric"
        min={1}
        max={pageCount}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
        aria-label="Jump to page"
        title={`Jump to page (1–${pageCount.toLocaleString("en-IN")})`}
        className="h-8 w-19 rounded-md border border-input bg-term-surface px-2 text-center font-mono text-12 tabular-nums text-term-fg [appearance:textfield] focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
      <span className="font-mono text-12 text-term-faint">of {pageCount.toLocaleString("en-IN")}</span>
    </span>
  );
}

function MasterAuthorRow({ r }: { r: MfInvestorScoreRowJson }) {
  const coverage = MASTER_RULE_COVERAGE[r.id];
  return (
    <div className="py-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <p className="text-13 font-semibold text-term-fg" title={r.book}>
            {r.investor}
          </p>
          <p className="text-12 leading-snug text-term-faint">{r.approach}</p>
        </div>
        <div className="flex items-center gap-2">
          {r.rulesMeasured !== null && (
            <span className="font-mono text-12 text-term-faint" title="rules passed · rules measured (of the book's fund rules)">
              {r.rulesPassed ?? 0}/{r.rulesMeasured}
            </span>
          )}
          <span
            className={cn("rounded-md border px-2 py-1 font-mono text-13 font-semibold tabular-nums", MASTER_KIND_BG[r.verdictKind] ?? MASTER_KIND_BG.neutral)}
            title={r.verdict}
          >
            {r.score === null ? "—" : r.score}
          </span>
        </div>
      </div>
      <div className="mt-2">
        <ScoreBar score={r.score ?? 0} max={100} toneClass={masterBarTone(r.score)} />
      </div>
      <p className="mt-1 text-13 text-term-subtle">{r.verdict}</p>
      {coverage && (
        <details className="mt-1 rounded-md border border-term-border/60 bg-term-inset/40">
          <summary className="cursor-pointer select-none px-2 py-1 text-12 font-medium text-term-subtle">
            This author's fund rules — what was measured, the honest data gaps, the never-scored principles
          </summary>
          <div className="space-y-1 border-t border-term-border/50 px-2 py-2 text-12 leading-snug">
            <p>
              <span className="font-semibold text-term-subtle">Measured:</span> <span className="text-term-muted">{coverage.measured}</span>
            </p>
            <p>
              <span className="font-semibold text-term-subtle">Data gaps (abstain, never guessed):</span> <span className="text-term-muted">{coverage.gaps}</span>
            </p>
            <p>
              <span className="font-semibold text-term-subtle">Principles (displayed, never scored):</span> <span className="text-term-muted">{coverage.principles}</span>
            </p>
          </div>
        </details>
      )}
    </div>
  );
}

function BookMastersSection({ investorScores, tier }: { investorScores: MfInvestorScoresJson | null | undefined; tier: string }) {
  return (
    <section aria-labelledby="mf-masters">
      <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
        <BookOpen className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
        <span id="mf-masters" title="Monika Halan's own fund rules from her book — one 0–100 score, her verdict alone (the sole whitelisted Funds author)">Book master's verdict — Monika Halan, sole Funds author</span>
      </h3>
      {!investorScores ? (
        <EmptyNote>
          {tier === "deep"
            ? "Not yet scored — this fund's stored analysis predates the book-master scores (they are built with the fund's next deep sweep or the Sweep this fund button). Nothing is guessed in the meantime."
            : "Not yet scored — book-master fund scores are built by the deep sweep (holdings, costs, plan and option facts); listed-tier funds carry none. Nothing is guessed."}
        </EmptyNote>
      ) : (
        <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
          <div className={cn("mb-2 flex flex-wrap items-center gap-3 rounded-md border p-3", MASTER_KIND_BG[investorScores.combinedKind] ?? MASTER_KIND_BG.neutral)}>
            <div>
              <p className="text-12 font-semibold opacity-80">Fund-master consensus</p>
              <p className="font-mono text-15 font-bold tabular-nums">
                {investorScores.combinedScore === null ? "—" : `${investorScores.combinedScore}/100`}
              </p>
              {investorScores.combinedScoreRaw !== null &&
                investorScores.combinedScoreRaw !== undefined &&
                investorScores.combinedScore !== null &&
                investorScores.combinedScoreRaw !== investorScores.combinedScore && (
                  <p
                    className="mt-1 font-mono text-11 tabular-nums opacity-75"
                    title={`Bayesian shrinkage: the author's raw average ${investorScores.combinedScoreRaw} is pulled toward the neutral 50 by the scored-author count (w = n/(n+2)) — a thin crowd's extreme average is over-fitted (Stein). The raw number stays visible so the pull is never silent.`}
                  >
                    raw {investorScores.combinedScoreRaw} → Bayesian {investorScores.combinedScore}
                  </p>
                )}
            </div>
            <p className="min-w-0 flex-1 text-13 leading-relaxed">{investorScores.why}</p>
          </div>

          <div className="divide-y divide-term-border/60">
            {investorScores.rows.map((r) => (
              <MasterAuthorRow key={r.id} r={r} />
            ))}
          </div>

          <p className="mt-2 border-t border-term-border/60 pt-2 text-12 leading-relaxed text-term-faint">{investorScores.disclaimer}</p>
        </div>
      )}
    </section>
  );
}

function ManagerStyleWatchCard({
  styleHistory,
  styleWatch,
  managerName,
}: {
  styleHistory: FundStyleSnapshotLite[];
  styleWatch: FundStyleWatch | null;

  managerName: string | null;
}) {
  const snapshots = styleHistory.length;
  const latest = snapshots > 0 ? styleHistory[snapshots - 1]! : null;
  const currentManager = latest?.managerName ?? null;
  const lastChange =
    styleWatch && styleWatch.managerChanges.length > 0
      ? styleWatch.managerChanges[styleWatch.managerChanges.length - 1]!
      : null;

  return (
    <section aria-labelledby="mf-style-watch">
      <h3 className="mb-2 flex flex-wrap items-center gap-2 text-13 font-semibold text-term-subtle">
        <UserCog className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
        <span id="mf-style-watch" title="Every fund sweep snapshots the disclosed manager + four style facts; this watch compares them over time">
          Manager &amp; style watch
        </span>
        {styleWatch && (
          <span
            className={cn("rounded-md border px-2 py-1 text-12 font-semibold", styleWatchStatusTone(styleWatch.status))}
            title="The watch's verdict over the fund's snapshot history"
          >
            {styleWatch.status}
          </span>
        )}
        <span className="ml-auto font-mono text-12 text-term-faint" title="One row per fund sweep day (the watch starts with the second)">
          {snapshots} snapshot{snapshots === 1 ? "" : "s"}
        </span>
      </h3>

      <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
        {styleWatch == null ? (
          <EmptyNote>
            Style history is unreadable right now — a read failure, never a guess. The watch returns with the next fund
            read.
          </EmptyNote>
        ) : styleWatch.status === "NO HISTORY YET" ? (
          <div className="space-y-2">
            <p className="text-13 leading-relaxed text-term-muted">
              NO HISTORY YET — style snapshots are written by each fund sweep (the SWEEP THIS FUND button and the daily
              deep pass); the watch starts with the second snapshot.
            </p>
            {managerName && (
              <p className="text-13 leading-relaxed text-term-faint">
                Disclosed manager today: <span className="font-semibold text-term-subtle">{managerName}</span> (as
                disclosed — the manager line of the watch begins with the first sweep that snapshots it).
              </p>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-13 leading-relaxed text-term-fg">
              {currentManager == null ? (
                <>
                  The latest snapshot discloses no manager name —{" "}
                  <span className="text-term-faint">the manager line stays honest (—), never guessed.</span>
                </>
              ) : lastChange != null && lastChange.to === currentManager ? (
                <>
                  CHANGED {lastChange.onKey}:{" "}
                  <span className="text-rose-700 dark:text-rose-300">was {lastChange.from}</span>
                  {styleWatch.managerTenureDays != null && styleWatch.managerSinceKey != null && (
                    <span className="text-term-faint"> — since {styleWatch.managerSinceKey} ({describeStyleDays(styleWatch.managerTenureDays)})</span>
                  )}
                </>
              ) : (
                <>
                  Manager: <span className="font-semibold">{currentManager}</span>
                  {styleWatch.managerSinceKey != null && styleWatch.managerTenureDays != null && (
                    <span className="text-term-faint"> — since first sweep {styleWatch.managerSinceKey} ({describeStyleDays(styleWatch.managerTenureDays)})</span>
                  )}
                </>
              )}
            </p>

            {styleWatch.managerChanges.length > 0 && (
              <div>
                <p className="mb-1 text-12 font-medium text-term-faint">Manager change history</p>
                <ul className="max-h-24 overflow-y-auto scrollbar space-y-1">
                  {styleWatch.managerChanges.map((c, i) => (
                    <li key={`${c.onKey}-${i}`} className="font-mono text-12 leading-relaxed text-term-muted">
                      {c.onKey} · {c.from} → <span className="font-semibold text-term-fg">{c.to}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {styleWatch.driftFindings.length > 0 && (
              <div>
                <p className="mb-1 text-12 font-medium text-term-faint">Style drift findings (latest two snapshots)</p>
                <ul className="space-y-1">
                  {styleWatch.driftFindings.map((f, i) => (
                    <li key={`${f.metric}-${i}`} className="flex items-start justify-between gap-2">
                      <span className="min-w-0 text-13 leading-relaxed text-term-muted">
                        <span className="font-medium text-term-subtle">{f.metric}:</span> {f.deltaNote}
                      </span>
                      <span
                        className={cn(
                          "shrink-0 rounded-md border px-2 py-1 text-12 font-semibold",
                          f.verdict === "DRIFT"
                            ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
                            : "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300",
                        )}
                      >
                        {f.verdict}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {styleWatch.bandWideningPp > 0 && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-13 leading-relaxed text-amber-800 dark:text-amber-200">
                The 5–50-year projection below widens its bear/bull bands +{styleWatch.bandWideningPp}pp while the watch
                says {styleWatch.status} — style risk is one-sided uncertainty, so BOTH edges widen.
              </p>
            )}

            {styleWatch.notes.length > 0 && (
              <ul className="max-h-40 space-y-1 overflow-y-auto scrollbar border-t border-term-border/60 pt-2">
                {styleWatch.notes.map((n, i) => (
                  <li key={i} className="text-12 leading-relaxed text-term-faint">
                    · {n}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function FundScenarioDistributionCard({ fundId }: { fundId: string }) {
  const [data, setData] = React.useState<FundScenariosResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [horizon, setHorizon] = React.useState<number | null>(null);

  const reqRef = React.useRef(0);

  React.useEffect(() => {
    const my = ++reqRef.current;
    setLoading(true);
    setError(null);
    fetch(`/api/mutual-funds/${encodeURIComponent(fundId)}/scenarios`)
      .then((r) => r.json())
      .then((d: FundScenariosResponse & { error?: string }) => {
        if (reqRef.current !== my) return;
        if (d.error) throw new Error(d.error);
        setData(d);

        const yearsAvailable = [...new Set(d.outcomes.map((o) => o.horizonYears))].sort((a, b) => a - b);
        setHorizon(yearsAvailable.includes(10) ? 10 : (yearsAvailable[0] ?? null));
      })
      .catch(() => {
        if (reqRef.current !== my) return;
        setError("Outcome distribution failed — network error");
        setData(null);
      })
      .finally(() => {
        if (reqRef.current === my) setLoading(false);
      });
  }, [fundId]);

  const years = React.useMemo(
    () => [...new Set((data?.outcomes ?? []).map((o) => o.horizonYears))].sort((a, b) => a - b),
    [data],
  );
  const rows = React.useMemo(
    () => (data?.outcomes ?? []).filter((o) => o.horizonYears === horizon),
    [data, horizon],
  );
  const lump = rows.find((r) => r.mode === "LUMPSUM") ?? null;
  const sip = rows.find((r) => r.mode === "SIP") ?? null;
  const goalShown = lump?.successProbPct != null || sip?.successProbPct != null;

  const modeRow = (label: string, sub: string, row: ScenarioOutcomeLite | null): React.ReactNode => (
    <div className="rounded-md border border-term-border bg-term-surface px-3 py-2">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1">
        <span className="text-12 font-semibold text-term-fg">{label}</span>
        <span className="text-11 text-term-faint">{sub}</span>
      </div>
      {row ? (
        <>
          <div className="grid grid-cols-3 gap-3">
            <DetailMetric label="p10" value={fmtPct(row.p10FinalPct, 1)} sub="of base" tone={pctTone(row.p10FinalPct, "low")} />
            <DetailMetric label="median" value={fmtPct(row.p50FinalPct, 1)} sub="of base" tone={pctTone(row.p50FinalPct, "low")} />
            <DetailMetric label="p90" value={fmtPct(row.p90FinalPct, 1)} sub="of base" tone={pctTone(row.p90FinalPct, "low")} />
          </div>
          {row.successProbPct != null && (
            <p className="mt-2 text-12 leading-relaxed text-term-faint">
              Reaches the goal: <span className="font-mono font-semibold text-term-subtle">{fmtPct(row.successProbPct, 0)}</span> of futures.
            </p>
          )}
        </>
      ) : (
        <p className="text-12 leading-relaxed text-term-faint">Not computed for this mode at this horizon.</p>
      )}
    </div>
  );

  return (
    <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Activity className="h-4 w-4 text-amber-600 dark:text-amber-400" aria-hidden />
        <span className="text-12 font-semibold text-term-subtle">
          Monte-Carlo outcome distribution (regime-switching)
        </span>
        {data?.method && (
          <span
            className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-11 text-term-faint"
            title={
              data.method === "regime-mc-pooled"
                ? "Method stored with every row — this run's regime model is the same-category POOLED composite (the fund's own history is under the 3-year floor; the pool is named, never dressed as the fund's own fit)"
                : "Method stored with every row — the regime-switching Monte Carlo engine on the fund's OWN history"
            }
          >
            {data.method}
          </span>
        )}
        {data?.asOfKey && (
          <span className="ml-auto font-mono text-11 text-term-faint" title="The IST day this distribution was computed for">
            as of {data.asOfKey}
          </span>
        )}
      </div>

      {loading && !data && (
        <p className="animate-pulse text-13 text-term-muted">Reading the stored outcome distribution…</p>
      )}
      {error && <p className="text-13 leading-relaxed text-rose-700 dark:text-rose-300">{error}.</p>}
      {!loading && !error && (!data || data.asOfKey == null || data.outcomes.length === 0) && (
        <p className="text-13 leading-relaxed text-term-muted">
          Monte-Carlo distribution not computed yet — it appears after the daily pass (needs the fund&apos;s stored
          projection and about 3 years of NAV history — or, for a younger fund, a qualifying same-category peer pool;
          nothing is guessed in the meantime).
        </p>
      )}
      {data?.asOfKey != null && data.outcomes.length > 0 && !error && (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-1" role="group" aria-label="Distribution horizon">
            {years.map((y) => (
              <button
                key={y}
                type="button"
                onClick={() => setHorizon(y)}
                aria-pressed={horizon === y}
                className={cn(
                  "rounded-md border px-2 py-1 font-mono text-11 font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  horizon === y
                    ? "border-amber-500/40 bg-amber-500/20 text-amber-700 dark:text-amber-300"
                    : "border-term-border bg-term-surface text-term-faint hover:text-term-subtle",
                )}
              >
                {y}y
              </button>
            ))}
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {modeRow("Lumpsum ₹1,00,000", "p10 · median · p90", lump)}
            {modeRow("SIP ₹10,000/month", "p10 · median · p90", sip)}
          </div>
          <p className="mt-2 text-12 leading-relaxed text-term-faint">
            How thousands of seeded, reproducible futures spread around the projection&apos;s base case above — roughly 1
            in 10 ends below p10 and 1 in 10 above p90. A scenario distribution, not a forecast
            {goalShown ? "; goal probabilities count the futures that reach the goal." : "."}
          </p>
        </>
      )}
    </div>
  );
}

function FundRiskMetricsSection({ fundId }: { fundId: string }) {
  const [data, setData] = React.useState<FundRiskMetricsResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const reqRef = React.useRef(0);

  React.useEffect(() => {
    const my = ++reqRef.current;
    setLoading(true);
    setError(null);
    fetch(`/api/mutual-funds/${encodeURIComponent(fundId)}/risk-metrics`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: FundRiskMetricsResponse & { error?: string }) => {
        if (reqRef.current !== my) return;
        if (d.error || d.ok !== true) throw new Error(d.error ?? "read failed");
        setData(d);
      })
      .catch(() => {
        if (reqRef.current !== my) return;
        setError("Risk metrics read failed — network error");
        setData(null);
      })
      .finally(() => {
        if (reqRef.current === my) setLoading(false);
      });
  }, [fundId]);

  const m = data?.metrics ?? null;
  const cov = data?.coverage ?? null;

  return (
    <section aria-labelledby="mf-risk-metrics">
      <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
        <Gauge className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
        <span id="mf-risk-metrics" title="The fund's own stored NAV history measured against the stored NIFTY 50 TRI proxy on matching dates — evidence, not an estimate">
          Risk metrics — NAV vs benchmark (evidence)
        </span>
      </h3>

      {loading && !data && <p className="animate-pulse text-13 text-term-muted">Reading the fund&apos;s own risk record…</p>}
      {error && <p className="text-13 leading-relaxed text-rose-700 dark:text-rose-300">{error}.</p>}
      {!loading && !error && data && m && cov && (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-12 tabular-nums">
            <span className="rounded-md border border-term-border bg-term-inset/60 px-2 py-1 text-term-faint" title="Clean stored NAV points for this scheme (positive NAVs on real dates)">
              NAV pts {cov.fundPoints.toLocaleString("en-IN")}
            </span>
            <span className="rounded-md border border-term-border bg-term-inset/60 px-2 py-1 text-term-faint" title="Stored benchmark points (the NIFTYBEES adj-close proxy series)">
              Bench pts {cov.benchPoints.toLocaleString("en-IN")}
            </span>
            <span
              className="rounded-md border border-term-border bg-term-inset/60 px-2 py-1 text-term-faint"
              title="Dates present on BOTH sides — the joined window every metric below is computed on (needs ≥ 250, ≈ 1 trading year)"
            >
              Common {cov.commonPoints.toLocaleString("en-IN")}
            </span>
            <span className="rounded-md border border-term-border bg-term-inset/60 px-2 py-1 text-term-faint" title="Calendar years between the first and last joined date">
              Window {cov.windowYears != null ? `${cov.windowYears.toFixed(2)}y` : "—"}
            </span>
            <span className="rounded-md border border-term-border bg-term-inset/60 px-2 py-1 text-term-faint" title={data.benchmarkLabel}>
              vs {data.benchmarkLabel.split(" (")[0]}
            </span>
            <span
              className="rounded-md border border-term-border bg-term-inset/60 px-2 py-1 text-term-faint"
              title="The risk-free leg: the latest stored 10Y G-sec yield (MarketIndicatorPoint GSEC_10Y) — Sharpe needs it and abstains without it"
            >
              rf {data.riskFreePct != null ? fmtPct(data.riskFreePct, 2) : "— (G-sec not fetched)"}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <DetailMetric label="Total return" value={fmtPct(m.totalReturnPct, 1, true)} sub="over the joined window" tone={pctTone(m.totalReturnPct)} />
            <DetailMetric label="CAGR" value={fmtPct(m.cagrPct, 1, true)} sub="annualised, same window" tone={pctTone(m.cagrPct)} />
            <DetailMetric label="Volatility" value={fmtPct(m.volPct, 1)} sub="annualised NAV-return stdev" />
            <DetailMetric label="Max drawdown" value={fmtPct(m.maxDrawdownPct, 1, true)} sub="worst peak-to-trough" tone={pctTone(m.maxDrawdownPct)} />
            <DetailMetric label="Sharpe" value={m.sharpe != null ? m.sharpe.toFixed(2) : "—"} sub={`(CAGR − rf)/vol${data.riskFreePct == null ? " · rf not fetched" : ""}`} />
            <DetailMetric label="Sortino" value={m.sortino != null ? m.sortino.toFixed(2) : "—"} sub="downside-only denominator" />
            <DetailMetric label="Beta" value={m.betaPct != null ? `${(m.betaPct / 100).toFixed(2)}×` : "—"} sub="OLS daily returns vs bench" />
            <DetailMetric label="Alpha" value={fmtPct(m.alphaPct, 1, true)} sub="OLS intercept ×252" tone={pctTone(m.alphaPct)} />
            <DetailMetric label="Tracking error" value={fmtPct(m.trackingErrorPct, 1)} sub="annualised active-return stdev" />
            <DetailMetric label="Tracking diff." value={fmtPct(m.trackingDifferencePct, 1, true)} sub="fund CAGR − bench CAGR" tone={pctTone(m.trackingDifferencePct)} />
            <DetailMetric
              label="Information ratio"
              value={m.informationRatio != null ? m.informationRatio.toFixed(2) : "—"}
              sub="active return ÷ tracking error"
              tone={m.informationRatio != null ? (m.informationRatio > 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300") : undefined}
            />
            <DetailMetric
              label="Months underwater"
              value={m.monthsUnderwater != null ? String(m.monthsUnderwater) : "—"}
              sub={m.monthsUnderwater != null ? (m.monthsUnderwater === 0 ? "at a new high — not underwater" : "consecutive months below peak NAV") : "fewer than 2 month-end marks"}
              tone={m.monthsUnderwater != null && m.monthsUnderwater > 6 ? "text-rose-700 dark:text-rose-300" : undefined}
            />
            <DetailMetric label="Downside capture" value={m.downsideCapturePct != null ? fmtPct(m.downsideCapturePct, 0) : "—"} sub="fund vs bench, bench-down days" />
            <DetailMetric label="Upside capture" value={m.upsideCapturePct != null ? fmtPct(m.upsideCapturePct, 0) : "—"} sub="fund vs bench, bench-up days" />
          </div>

          {m.notes.length > 0 && (
            <ul className="mt-2 space-y-1" aria-label="Why each missing metric is not said">
              {m.notes.map((n, i) => (
                <li key={i} className="text-12 leading-relaxed text-term-faint">
                  — {n}.
                </li>
              ))}
            </ul>
          )}
          <p className="mt-2 text-12 leading-relaxed text-term-faint">
            Computed on the dates the fund&apos;s NAV and the benchmark series share — {data.benchmarkLabel}. Metrics need ≥ 250 common points (≈ 1 year), ≥ 30 benchmark-down days for
            the beta/alpha read, and ≥ 30 benchmark up/down days for the captures; every &quot;—&quot; carries its reason above. Past risk measured, not a promise.
          </p>
        </>
      )}
    </section>
  );
}

function FundPickerInput({
  onPick,
  excludeId,
}: {
  onPick: (id: string, label: string) => void;
  excludeId?: string;
}) {
  const [q, setQ] = React.useState("");
  const [results, setResults] = React.useState<Array<{ id: string; schemeName: string; fundHouse: string | null }>>([]);
  const [open, setOpen] = React.useState(false);
  const [pickedLabel, setPickedLabel] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const reqRef = React.useRef(0);
  const boxRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    const t =
      q.trim().length < 2
        ? null
        : setTimeout(() => {
            const my = ++reqRef.current;
            setLoading(true);
            fetch(`/api/mutual-funds?search=${encodeURIComponent(q.trim())}&tier=deep&limit=8&sort=score`, { cache: "no-store" })
              .then((r) => r.json())
              .then((d: { rows?: Array<{ id: string; schemeName: string; fundHouse: string | null }> }) => {
                if (reqRef.current !== my) return;
                setResults((d.rows ?? []).filter((r) => r.id !== excludeId));
                setOpen(true);
              })
              .catch(() => {
                if (reqRef.current === my) setResults([]);
              })
              .finally(() => {
                if (reqRef.current === my) setLoading(false);
              });
          }, 250);
    if (t == null) {
      setResults([]);
      setOpen(false);
    }
    return () => {
      if (t) clearTimeout(t);
    };
  }, [q, excludeId]);

  React.useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  return (
    <div ref={boxRef} className="relative w-64 max-w-full">
      <input
        type="search"
        value={pickedLabel ?? q}
        onChange={(e) => {
          setPickedLabel(null);
          setQ(e.target.value);
        }}
        onFocus={() => q.trim().length >= 2 && setOpen(true)}
        placeholder="search a fund by name…"
        aria-label="Search the other fund for the overlap read"
        className="w-full rounded-md border border-input bg-term-surface px-2 py-1 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      {open && (loading || results.length > 0) && (
        <div className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-md border border-term-border bg-term-surface shadow-lg">
          <ul className="max-h-56 overflow-y-auto scrollbar" role="listbox" aria-label="Fund search results">
            {results.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={() => {
                    setPickedLabel(r.schemeName);
                    setOpen(false);
                    setQ("");
                    onPick(r.id, r.schemeName);
                  }}
                  className="flex w-full flex-col items-start px-2 py-2 text-left transition-colors hover:bg-term-inset/60 focus:bg-term-inset/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                >
                  <span className="w-full truncate text-13 text-term-fg">{r.schemeName}</span>
                  {r.fundHouse && <span className="w-full truncate text-11 text-term-faint">{r.fundHouse}</span>}
                </button>
              </li>
            ))}
            {loading && <li className="px-2 py-2 text-12 text-term-faint">searching…</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function FundToolsPanel({ fundId, expenseRatioPct }: { fundId: string; expenseRatioPct: number | null }) {
  const [tools, setTools] = React.useState<FundToolsResponse | null>(null);
  const [toolsLoading, setToolsLoading] = React.useState(true);
  const [otherFundId, setOtherFundId] = React.useState("");
  const [otherFundLabel, setOtherFundLabel] = React.useState<string | null>(null);
  const [overlap, setOverlap] = React.useState<FundOverlapResponse | null>(null);
  const [overlapLoading, setOverlapLoading] = React.useState(false);

  const [swValue, setSwValue] = React.useState("100000");
  const [swCost, setSwCost] = React.useState("80000");
  const [swMonths, setSwMonths] = React.useState("24");
  const [swTargetExp, setSwTargetExp] = React.useState("0.5");
  const [swReturnDelta, setSwReturnDelta] = React.useState("0");
  const [swExitLoad, setSwExitLoad] = React.useState("0");
  const [swResult, setSwResult] = React.useState<{ usable: boolean; reason: string | null; isLongTerm: boolean; taxRupees: number; exitLoadRupees: number; switchingCostRupees: number; annualBenefitPct: number; breakEvenYears: number | null; notes: string[] } | null>(null);
  const [swLoading, setSwLoading] = React.useState(false);

  const [termsLoading, setTermsLoading] = React.useState(false);
  const reqRef = React.useRef(0);

  React.useEffect(() => {
    const my = ++reqRef.current;
    setToolsLoading(true);
    fetch(`/api/fund-tools?id=${encodeURIComponent(fundId)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: FundToolsResponse & { error?: string }) => {
        if (reqRef.current !== my) return;
        if (!d.error) setTools(d);
      })
      .catch(() => {

      })
      .finally(() => {
        if (reqRef.current === my) setToolsLoading(false);
      });
  }, [fundId]);

  const runOverlap = async () => {
    if (!otherFundId || otherFundId === fundId) return;
    setOverlapLoading(true);
    setOverlap(null);
    try {
      const r = await fetch(`/api/fund-overlap?a=${encodeURIComponent(fundId)}&b=${encodeURIComponent(otherFundId)}`, { cache: "no-store" });
      setOverlap((await r.json()) as FundOverlapResponse);
    } catch {
      setOverlap(null);
    } finally {
      setOverlapLoading(false);
    }
  };

  const runTermsFetch = async () => {
    setTermsLoading(true);
    try {
      await fetch("/api/fund-tools", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fundId }),
      });
      const r = await fetch(`/api/fund-tools?id=${encodeURIComponent(fundId)}`, { cache: "no-store" });
      const d = (await r.json()) as FundToolsResponse & { error?: string };
      if (!d.error) setTools(d);
    } catch {
    } finally {
      setTermsLoading(false);
    }
  };

  const runSwitch = async () => {
    setSwLoading(true);
    setSwResult(null);
    try {
      const r = await fetch("/api/fund-switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentValueRupees: Number(swValue) || 0,
          costRupees: Number(swCost) || 0,
          holdingMonths: Number(swMonths) || 0,
          currentExpensePct: expenseRatioPct ?? 0,
          targetExpensePct: Number(swTargetExp) || 0,
          expectedReturnDeltaPct: Number(swReturnDelta) || 0,
          exitLoadPct: Number(swExitLoad) || 0,
        }),
      });
      setSwResult(await r.json());
    } catch {
      setSwResult(null);
    } finally {
      setSwLoading(false);
    }
  };

  const numField = (label: string, value: string, set: (v: string) => void, hint: string) => (
    <label className="flex flex-col gap-1">
      <span className="text-11 font-medium uppercase tracking-wider text-term-faint" title={hint}>{label}</span>
      <input
        type="number"
        value={value}
        onChange={(e) => set(e.target.value)}
        className="w-24 rounded-md border border-input bg-term-surface px-2 py-1 font-mono text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      />
    </label>
  );

  return (
    <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <span className="text-13 font-semibold text-amber-700 dark:text-amber-300">Fund tools — Sankalp Wave 5</span>
        <span className="text-11 text-term-faint">persistence · manager effects · plan type · overlap · the switch advisor</span>
      </div>

      {toolsLoading ? (
        <p className="animate-pulse text-13 text-term-muted">Reading the fund&apos;s own history…</p>
      ) : !tools ? (
        <p className="text-13 text-term-muted">The tools read failed — every leg stays unsaid.</p>
      ) : (
        <div className="space-y-3">
          <p className={cn("text-13 leading-relaxed", tools.planType.type === "IDCW" ? "text-amber-700 dark:text-amber-300" : "text-term-subtle")}>
            <span className="font-semibold">Plan: {tools.planType.type}.</span> {tools.planType.note}
          </p>

          <div className="rounded-md border border-term-border bg-term-surface p-3">
            <p className="text-13 leading-relaxed text-term-subtle">
              <span className="font-semibold">Terms:</span>{" "}
              {tools.terms.exitLoadNote || tools.terms.benchmarkLabel ? (
                <>
                  exit load <span className="text-term-fg">{tools.terms.exitLoadNote ?? "not found in the extraction"}</span>
                  {" · "}benchmark <span className="text-term-fg">{tools.terms.benchmarkLabel ?? "not found in the extraction"}</span>
                  {tools.terms.updatedAt ? ` (fetched ${new Date(tools.terms.updatedAt).toLocaleDateString("en-IN")})` : null}
                  {tools.terms.sourceUrl ? (
                    <>
                      {" · "}
                      <a href={tools.terms.sourceUrl} target="_blank" rel="noreferrer" className="rounded-sm text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400">source</a>
                    </>
                  ) : null}
                </>
              ) : (
                tools.terms.note
              )}
            </p>
            <button
              type="button"
              onClick={runTermsFetch}
              disabled={termsLoading}
              className="mt-2 rounded-md border border-term-border px-2 py-1 text-12 text-term-subtle transition-colors hover:bg-term-inset focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            >
              {termsLoading ? "Fetching…" : tools.terms.exitLoadNote || tools.terms.benchmarkLabel ? "Re-fetch terms" : "Fetch terms (1 search)"}
            </button>
          </div>

          <div className="rounded-md border border-term-border bg-term-surface p-3">
            <div className="mb-1 flex flex-wrap items-baseline gap-2">
              <span className="text-12 font-semibold text-term-subtle">Rolling 3-year persistence</span>
              {tools.persistence.usable && (
                <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-11 text-term-faint" title="The trailing→forward correlation across paired windows">
                  ρ {tools.persistence.correlation?.toFixed(2)} · top−bottom {tools.persistence.topMinusBottomPp !== null ? `${tools.persistence.topMinusBottomPp >= 0 ? "+" : ""}${tools.persistence.topMinusBottomPp.toFixed(1)}pp` : "—"}
                </span>
              )}
            </div>
            {tools.persistence.usable ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-80 text-left text-13">
                  <thead>
                    <tr className="border-b border-term-border text-12 text-term-faint">
                      <th className="py-1 pr-3 font-medium">Trailing-3y quintile</th>
                      <th className="py-1 pr-3 text-right font-medium">Windows</th>
                      <th className="py-1 pr-3 text-right font-medium">Median trailing</th>
                      <th className="py-1 text-right font-medium">Median NEXT 3y</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tools.persistence.rows.map((r) => (
                      <tr key={r.quintile} className="border-b border-term-border/40">
                        <td className="py-1 pr-3 text-term-muted">Q{r.quintile}{r.quintile === 1 ? " (worst)" : r.quintile === 5 ? " (best)" : ""}</td>
                        <td className="py-1 pr-3 text-right font-mono text-term-faint">{r.windows}</td>
                        <td className="py-1 pr-3 text-right font-mono text-term-muted">{r.medianTrailingPct !== null ? `${r.medianTrailingPct.toFixed(1)}%` : "—"}</td>
                        <td className="py-1 text-right font-mono text-term-fg">{r.medianForwardPct !== null ? `${r.medianForwardPct.toFixed(1)}%` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-12 leading-relaxed text-term-muted">{tools.persistence.reason}</p>
            )}
            <p className="mt-1 text-12 leading-relaxed text-term-faint">{tools.persistence.note}</p>
          </div>

          {tools.managerEffects.length > 0 && (
            <div className="rounded-md border border-term-border bg-term-surface p-3">
              <span className="text-12 font-semibold text-term-subtle">Manager-change effects (measured, caveats verbatim)</span>
              <ul className="mt-1 space-y-2">
                {tools.managerEffects.map((m, i) => (
                  <li key={i} className="text-12 leading-relaxed text-term-subtle">
                    · <span className="font-medium text-term-fg">{m.fromManager} → {m.toManager}</span> ({m.changeDateKey}):{" "}
                    {m.beforeCagrPct !== null && m.afterCagrPct !== null
                      ? `${m.beforeCagrPct.toFixed(1)}%/yr → ${m.afterCagrPct.toFixed(1)}%/yr (${m.deltaPp !== null && m.deltaPp >= 0 ? "+" : ""}${m.deltaPp?.toFixed(1) ?? "—"}pp).`
                      : ""}{" "}
                    <span className="text-term-faint">{m.note}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="rounded-md border border-term-border bg-term-surface p-3">
            <span className="text-12 font-semibold text-term-subtle">Stock-level overlap vs another fund</span>
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1">
                <span className="text-11 font-medium uppercase tracking-wider text-term-faint">Other fund (deep-studied)</span>
                <FundPickerInput
                  excludeId={fundId}
                  onPick={(id, label) => {
                    setOtherFundId(id);
                    setOtherFundLabel(label);
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => void runOverlap()}
                disabled={!otherFundId || otherFundId === fundId || overlapLoading}
                className="h-8 rounded-md border border-teal-600/50 bg-teal-500/15 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
              >
                {overlapLoading ? "Comparing…" : "Compare"}
              </button>
            </div>
            {otherFundLabel && !overlap && !overlapLoading && (
              <p className="mt-1 text-12 text-term-faint">picked: {otherFundLabel}</p>
            )}
            {overlap && (
              overlap.error ? (
                <p className="mt-2 text-13 text-rose-700 dark:text-rose-300">{overlap.error}</p>
              ) : overlap.overlap ? (
                <div className="mt-2">
                  <p className="text-13 leading-relaxed text-term-fg">
                    <span className="font-semibold">{overlap.overlap.verdict}</span> — overlap coefficient{" "}
                    <span className="font-mono font-semibold">{overlap.overlap.overlapCoefficient.toFixed(2)}</span> ({overlap.overlap.common.length} common names of {overlap.overlap.positionsCountA} vs {overlap.overlap.positionsCountB}).
                  </p>
                  {overlap.overlap.common.length > 0 && (
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full min-w-80 text-left text-13">
                        <thead>
                          <tr className="border-b border-term-border text-12 text-term-faint">
                            <th className="py-1 pr-3 font-medium">Common name</th>
                            <th className="py-1 pr-3 text-right font-medium">Fund A %</th>
                            <th className="py-1 text-right font-medium">Fund B %</th>
                          </tr>
                        </thead>
                        <tbody>
                          {overlap.overlap.common.slice(0, 10).map((cm) => (
                            <tr key={cm.key} className="border-b border-term-border/40">
                              <td className="py-1 pr-3 text-term-fg">{cm.key}{!cm.byTicker && <span className="ml-1 text-10 text-term-faint" title="Matched on the normalized disclosed name, not a resolved ticker">name-match</span>}</td>
                              <td className="py-1 pr-3 text-right font-mono text-term-muted">{cm.weightPctA.toFixed(2)}</td>
                              <td className="py-1 text-right font-mono text-term-muted">{cm.weightPctB.toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="mt-1 text-12 leading-relaxed text-term-faint">{overlap.overlap.note}</p>
                </div>
              ) : (
                <p className="mt-2 text-13 leading-relaxed text-term-muted">{overlap.note}</p>
              )
            )}
          </div>

          <div className="rounded-md border border-term-border bg-term-surface p-3">
            <span className="text-12 font-semibold text-term-subtle">The tax-aware switch advisor (advisory-only)</span>
            <p className="mt-1 text-12 leading-relaxed text-term-faint">Your numbers, the engine&apos;s arithmetic: the switching cost (exit load + the realized-gain tax) vs the expense/return benefit, with the break-even year.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {numField("Value ₹", swValue, setSwValue, "the current holding value")}
              {numField("Cost ₹", swCost, setSwCost, "the holding's cost basis")}
              {numField("Months held", swMonths, setSwMonths, "the STCG/LTCG classification")}
              {numField("Target expense %", swTargetExp, setSwTargetExp, "the target fund's expense ratio")}
              {numField("Your return delta pp", swReturnDelta, setSwReturnDelta, "YOUR assumed return delta — labelled as your assumption")}
              {numField("Exit load %", swExitLoad, setSwExitLoad, "the load if switched in the load period")}
              {tools.terms.exitLoadSuggestedPct != null && Number(swExitLoad) !== tools.terms.exitLoadSuggestedPct && (
                <button
                  type="button"
                  onClick={() => setSwExitLoad(String(tools.terms.exitLoadSuggestedPct))}
                  className="h-8 rounded-md border border-teal-600/50 bg-teal-500/10 px-2 text-12 font-medium text-teal-700 hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                  title={`The stored exit-load note parses to ${tools.terms.exitLoadSuggestedPct}% (the first/shortest-window band — check YOUR holding period against the note's bands before applying).`}
                >
                  use {tools.terms.exitLoadSuggestedPct}% from the note
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => void runSwitch()}
              disabled={swLoading}
              className="mt-2 h-8 rounded-md border border-teal-600/50 bg-teal-500/15 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-teal-300"
            >
              {swLoading ? "Computing…" : `Run the arithmetic (this fund: ${expenseRatioPct !== null ? `${expenseRatioPct}%` : "expense n/a"})`}
            </button>
            {swResult && (
              swResult.usable ? (
                <div className="mt-2">
                  <p className="text-13 leading-relaxed text-term-fg">
                    Switching costs{" "}
                    <span className="font-mono font-semibold text-rose-700 dark:text-rose-300">₹{swResult.switchingCostRupees.toLocaleString("en-IN")}</span>{" "}
                    (tax ₹{swResult.taxRupees.toLocaleString("en-IN")} {swResult.isLongTerm ? "LTCG" : "STCG"} + load ₹{swResult.exitLoadRupees.toLocaleString("en-IN")}) for a{" "}
                    <span className="font-mono font-semibold">{swResult.annualBenefitPct >= 0 ? "+" : ""}{swResult.annualBenefitPct.toFixed(2)}pp/yr</span> benefit —{" "}
                    {swResult.breakEvenYears !== null
                      ? `break-even from year ${swResult.breakEvenYears} onward.`
                      : "it never catches up within 40 years at these assumptions."}
                  </p>
                  <ul className="mt-1 space-y-1">
                    {swResult.notes.map((n, i) => (
                      <li key={i} className="text-12 leading-relaxed text-term-faint">· {n}</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="mt-2 text-13 text-term-muted">{swResult.reason ?? "the arithmetic abstains"}</p>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function FundSectorDonut({ sectors }: { sectors: FundHoldingSectorSlice[] }) {
  const linkedCount = sectors.reduce((s, x) => s + x.linked, 0);
  const unlinkedCount = sectors.reduce((s, x) => s + x.unlinked, 0);
  const unlinkedSlice = sectors.find((s) => s.sector === "Unlinked");
  const linkedWeight = sectors.filter((s) => s.sector !== "Unlinked").reduce((s, x) => s + x.weightPct, 0);
  return (
    <div>
      <DonutChart
        slices={sectors.map((s) => ({ label: s.sector, value: s.weightPct, tone: s.sector === "Unlinked" ? "slate" : undefined }))}
        centerValue={`${linkedWeight.toFixed(1)}%`}
        centerLabel="sector-tagged weight"
        height={170}
        fmtValue={(v) => `${v.toFixed(2)}%`}
        emptyNote="Sector split needs holdings linked to the terminal's stock universe — unresolved holdings can't be sector-tagged, never guessed."
      />
      <p className="mt-2 text-12 leading-relaxed text-term-faint">
        {linkedCount} of {linkedCount + unlinkedCount} disclosed holdings sector-tagged via the ticker→Company join; slice
        weights are the fund&apos;s own disclosed %{unlinkedSlice ? ` — the unresolved remainder (${unlinkedSlice.weightPct.toFixed(1)}%) renders as the “Unlinked” slice, never a guessed sector` : ""}.
      </p>
    </div>
  );
}

export function FundDetailDrawer({
  fundId,
  onClose,
  onOpen,
  onSwept,
  onRecordPurchase,
}: {
  fundId: string | null;
  onClose: () => void;
  onOpen: (ticker: string) => void;

  onSwept?: () => void;

  onRecordPurchase?: (target: { amfiCode: string; schemeName: string; nav: number | null }) => void;
}) {
  const [data, setData] = React.useState<FundDetailResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [tab, setTab] = React.useState<"history" | "outlook" | "facts">("history");
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);

  const detailReqRef = React.useRef(0);

  const loadDetail = React.useCallback((id: string) => {
    const my = ++detailReqRef.current;
    setLoading(true);
    setError(null);
    fetch(`/api/mutual-funds/${encodeURIComponent(id)}`)
      .then((r) => r.json())
      .then((d: FundDetailResponse) => {
        if (detailReqRef.current !== my) return;
        if (d.error) setError(d.error);
        else setData(d);
      })
      .catch(() => {
        if (detailReqRef.current !== my) return;
        setError("Fund detail failed — network error");
      })
      .finally(() => {
        if (detailReqRef.current === my) setLoading(false);
      });
  }, []);

  React.useEffect(() => {
    if (!fundId) {
      setData(null);
      setError(null);
      setSweepNote(null);
      return;
    }
    setTab("history");
    setSweepNote(null);
    loadDetail(fundId);
  }, [fundId, loadDetail]);

  const fund = data?.fund;
  const analysis = fund?.analysis ?? null;
  const prediction = analysis?.prediction ?? null;
  const hq = analysis?.holdingsQuality ?? null;
  const catMed = data?.categoryMedian ?? null;
  const holdings = data?.holdings ?? [];
  const perfPillar = analysis?.pillars.find((p) => p.label === "PERFORMANCE") ?? null;
  const otherPillars = analysis?.pillars.filter((p) => p.label !== "PERFORMANCE") ?? [];
  const cov = analysis?.scoreCoverage ?? null;

  const sweepThisFund = () => {
    if (!fund || sweeping) return;
    setSweeping(true);
    setSweepNote("Sweeping this fund's websites now (AI is used only if a field is still missing) — a few seconds…");
    fetch(`/api/mutual-funds/${encodeURIComponent(fund.id)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "fund" }),
    })
      .then((r) => r.json())
      .then((d: FundSweepResponse) => {
        const f = d.fund;
        if (d.error) setSweepNote(`Sweep failed — ${d.error}`);
        else if (f && f.ok === false) setSweepNote(`Sweep failed — ${f.error ?? "no facts extracted (nothing fabricated)"}`);
        else if ((f?.deepened ?? 0) === 0)
          setSweepNote(`Nothing new found — ${f?.error ?? "no analysable facts found (holdings and returns stay undisclosed, never guessed)"}.`);
        else {
          setSweepNote(
            `Sweep done — ${f?.holdingsPersisted ?? 0} holdings saved (${f?.holdingsUnresolved ?? 0} unresolved) · score and outlook rebuilt · ${msSweepNote(f)}. Refreshing…`,
          );
          loadDetail(fund.id);
          onSwept?.();
        }
      })
      .catch(() => setSweepNote("Sweep failed — network error"))
      .finally(() => setSweeping(false));
  };

  return (
    <Dialog open={!!fundId} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="grid-cols-1 max-h-[88vh] gap-0 overflow-y-auto overflow-x-hidden bg-term-bg p-0 sm:max-w-4xl sm:rounded-lg lg:max-w-6xl">
        <Tabs value={tab} onValueChange={(v) => setTab(v as "history" | "outlook" | "facts")} className="gap-0">
          <div className="sticky top-0 z-20 border-b border-term-border bg-term-bg/95 backdrop-blur">
            <DialogHeader className="px-4 py-3">
              <DialogTitle className="flex flex-wrap items-center gap-2 text-15 font-semibold text-term-fg">
                <PieChart className="h-4 w-4 text-teal-600 dark:text-teal-400" aria-hidden />
                Fund analysis
                {fund && (
                  <span
                    title={fund.tier === "deep" ? "Full study — holdings, engine score and outlook analysed" : "Listed — NAV imported only; not deep-studied yet"}
                    className={cn(
                      "rounded-md border px-2 py-1 text-13 font-semibold",
                      fund.tier === "deep"
                        ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
                        : "border-term-border-strong bg-term-inset text-term-muted",
                    )}
                  >
                    {fund.tier === "deep" ? "Full study" : "Listed"}
                  </span>
                )}
                {fund && <AmfiCodeChip code={fund.amfiCode} className="px-2 py-1 text-12" />}
                {fund?.fundScore != null && (
                  <span
                    className={cn("rounded-md border px-2 py-1 font-mono text-13 font-bold tabular-nums", scoreBg(fund.fundScore))}
                    title={
                      cov != null
                        ? `Engine score ${fmtScore(fund.fundScore)}/100 rescaled over the ${cov}/100 of pillar evidence that actually ran (missing pillars redistribute weight, never padded)`
                        : "Engine score 0–100 (rescaled over the pillars that have data)"
                    }
                  >
                    {fmtScore(fund.fundScore)}/100{cov != null ? ` · ${cov}/100 evidence` : ""}
                  </span>
                )}
                {fund?.fundScore == null && cov != null && (
                  <span
                    className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-13 font-semibold tabular-nums text-amber-700 dark:text-amber-300"
                    title={`Not scored — only ${cov}/100 of pillar evidence is available (needs ≥${MIN_SCORE_COVERAGE}). Coverage is never padded.`}
                  >
                    Coverage {cov}/100
                  </span>
                )}
              </DialogTitle>
              <DialogDescription className="mt-1 text-13 text-term-subtle">
                {fund ? `${fund.schemeName}${fund.fundHouse ? ` · ${fund.fundHouse}` : ""}` : "Reading the fund analysis…"}
              </DialogDescription>
            </DialogHeader>
            <TabsList className="h-auto w-full justify-start gap-1 overflow-x-auto rounded-none border-b border-term-border bg-term-inset/40 p-0 px-2">
              <TabsTrigger
                value="history"
                className={cn(TAB_TRIGGER_BASE, "data-[state=active]:border-b-teal-600 dark:data-[state=active]:border-b-teal-400 data-[state=active]:text-teal-700 dark:data-[state=active]:text-teal-300")}
                title="What actually happened — disclosed returns and our own NAV tracking"
              >
                <History className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                History
              </TabsTrigger>
              <TabsTrigger
                value="outlook"
                className={cn(TAB_TRIGGER_BASE, "data-[state=active]:border-b-amber-600 dark:data-[state=active]:border-b-amber-400 data-[state=active]:text-amber-700 dark:data-[state=active]:text-amber-300")}
                title="A model estimate of what the fund's holdings may do — not a promise, not advice"
              >
                <TrendingUp className="h-4 w-4 text-amber-700 dark:text-amber-300" aria-hidden />
                Outlook
                <span className="hidden text-12 font-medium text-term-faint sm:inline">(estimate)</span>
              </TabsTrigger>
              <TabsTrigger value="facts" className={cn(TAB_TRIGGER_BASE, "data-[state=active]:border-b-term-fg/50 data-[state=active]:text-term-fg")} title="Neutral reference data — NAV, size, fee, category">
                <Info className="h-4 w-4 text-term-faint" aria-hidden />
                Facts
              </TabsTrigger>
            </TabsList>
          </div>

          <TabsContent value="history" className="px-4 pb-6 pt-3">
            {loading && !fund && <SkeletonRows rows={6} ariaLabel="Reading the fund analysis" />}
            {error && !fund && (
              <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</p>
            )}
            {fund && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-teal-500/30 bg-teal-500/5 px-3 py-2" role="note">
                  <History className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                  <span className="text-13 font-semibold text-teal-800 dark:text-teal-300">Past — what actually happened</span>
                  <span className="text-12 text-term-faint">(as disclosed · never annualised from short spans)</span>
                </div>

                <section aria-labelledby="mf-returns">
                  <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                    <span id="mf-returns">Disclosed returns</span>
                    {catMed && catMed.deepCount > 0 && (
                      <span className="text-12 font-normal text-term-faint" title={`Median of ${catMed.deepCount} deep-analysed funds in ${catMed.category ?? "this category"}`}>
                        vs {catMed.category ?? "category"} median ({catMed.deepCount} deep)
                      </span>
                    )}
                  </h3>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <DetailMetric label="1Y return" value={fmtPct(fund.return1yPct, 1, true)} tone={pctTone(fund.return1yPct)} sub="no category median for 1Y" />
                    <DetailMetric label="3Y CAGR" value={fmtPct(fund.return3yCagrPct, 1, true)} tone={pctTone(fund.return3yCagrPct)} sub={vsMedian(fund.return3yCagrPct, catMed?.return3y ?? null)} />
                    <DetailMetric label="5Y CAGR" value={fmtPct(fund.return5yCagrPct, 1, true)} tone={pctTone(fund.return5yCagrPct)} sub={vsMedian(fund.return5yCagrPct, catMed?.return5y ?? null)} />
                    <DetailMetric label="SIP 5Y XIRR" value={fmtPct(fund.returnSiP5yXirrPct, 1, true)} tone={pctTone(fund.returnSiP5yXirrPct)} sub="as disclosed · no category median" />
                  </div>
                </section>

                <TrackedNavSection navHistory={data?.navHistory ?? []} navStats={data?.navStats ?? { points: 0, firstDateKey: null, lastDateKey: null, days: null, absReturnPct: null, cagrPct: null, minNav: null, maxNav: null }} returnBasis={data?.returnBasis ?? null} />

                <FundRiskMetricsSection fundId={fund.id} />

                <section aria-labelledby="mf-perf-pillar">
                  <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                    <Layers className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                    <span id="mf-perf-pillar">Performance pillar (vs category median)</span>
                  </h3>
                  <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                    {perfPillar ? (
                      <PillarRow p={perfPillar} />
                    ) : (
                      <EmptyNote>
                        No performance pillar yet — this scheme has not been deep-swept. Without disclosed returns the
                        pillar is not counted (never filled in by estimation). Press the “Sweep this fund” button in the
                        Outlook tab.
                      </EmptyNote>
                    )}
                  </div>
                </section>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <DetailMetric label="Inception" value={fund.inceptionDateKey ?? "—"} sub={fund.category ? `${fund.category} scheme` : "category —"} />
                  <DetailMetric label="Risk level" value={fund.riskLevel ?? "—"} sub="as disclosed (SEBI riskometer)" />
                  <DetailMetric label="Fund manager" value={fund.fundManager ?? "—"} sub="as disclosed" />
                </div>
              </div>
            )}
          </TabsContent>

          <TabsContent value="outlook" className="px-4 pb-6 pt-3">
            {loading && !fund && <SkeletonRows rows={6} ariaLabel="Reading the fund analysis" />}
            {error && !fund && (
              <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</p>
            )}
            {fund && (
              <div className="space-y-4">
                <div className="flex items-start gap-2 rounded-lg border border-amber-600/50 bg-amber-500/10 px-3 py-3" role="note">
                  <AlertTriangle className="mt-1 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden />
                  <div>
                    <p className="text-13 font-bold leading-relaxed text-amber-800 dark:text-amber-300">
                      Model estimate — based on the shares this fund holds. Not a NAV forecast and not buy/sell advice.
                    </p>
                    <p className="mt-1 text-12 leading-relaxed text-amber-700/90 dark:text-amber-300/80">
                      Nothing here is actual performance — what actually happened is in the History tab.
                    </p>
                  </div>
                </div>

                {sweepNote && (
                  <p
                    className={cn(
                      "rounded-md border px-3 py-2 text-13",
                      sweeping ? "border-term-border bg-term-inset/60 text-term-subtle" : "border-teal-500/30 bg-teal-500/5 text-term-subtle",
                    )}
                    role="status"
                  >
                    {sweepNote}
                  </p>
                )}

                {!analysis ? (
                  <div className="space-y-3">
                    <EmptyNote>
                      No outlook yet — this fund has not been deep-swept (only the NAV and AMFI code exist). Holdings
                      and the like are never estimated without a sweep — nothing is fabricated.
                    </EmptyNote>
                    <button
                      type="button"
                      onClick={sweepThisFund}
                      disabled={sweeping}
                      className="inline-flex h-10 items-center gap-2 rounded-md border border-emerald-600/50 bg-emerald-500/10 px-3 text-13 font-bold text-emerald-700 transition-colors hover:bg-emerald-500/20 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-emerald-300"
                      title="Deep-study this fund now (reads several websites — AI only as the last resort — for holdings, returns, engine score and outlook)"
                    >
                      {sweeping ? <RefreshCw className="h-4 w-4 animate-spin" /> : <PieChart className="h-4 w-4" />}
                      {sweeping ? "Sweeping…" : "Sweep this fund"}
                    </button>
                  </div>
                ) : (
                  <>
                    {prediction && (
                      <section aria-labelledby="mf-pred">
                        <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                          <TrendingUp className="h-4 w-4 text-amber-700 dark:text-amber-300" aria-hidden />
                          <span id="mf-pred">Outlook — a model estimate on the holdings</span>
                        </h3>
                        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge className={OUTLOOK_TONE[prediction.label] ?? OUTLOOK_TONE.NEUTRAL} title="Model estimate of how the stocks this fund holds MAY perform (per our per-stock analysis) — not a NAV forecast, not advice">
                              {prediction.label}
                            </Badge>
                            <span
                              className={cn("text-13 font-semibold", CONVICTION_TONE[prediction.conviction] ?? "text-term-subtle")}
                              title="How much of the portfolio could actually be analysed — confidence is capped at MEDIUM when less than 60% of the portfolio weight has been analysed"
                            >
                              conviction {prediction.conviction.toLowerCase()}
                            </span>
                            {prediction.weightedGrowth != null && (
                              <span className={cn("font-mono text-13 font-bold tabular-nums", scoreTone(prediction.weightedGrowth))} title="Weighted growth-potential score of the analysed holdings (0–100)">
                                growth score {fmtScore(prediction.weightedGrowth)}/100
                              </span>
                            )}
                          </div>
                          {prediction.valuationMix && (
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              <span className="text-13 text-term-faint">of the analysed holdings, priced:</span>
                              <Badge className="border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" title="Analysed holdings our valuation engine calls cheap">
                                {prediction.valuationMix.cheap} cheap
                              </Badge>
                              <Badge title="Analysed holdings our valuation engine calls fair">{prediction.valuationMix.fair} fair</Badge>
                              <Badge className="border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300" title="Analysed holdings our valuation engine calls expensive/rich">
                                {prediction.valuationMix.rich} rich
                              </Badge>
                            </div>
                          )}
                          <p className="mt-2 text-13 leading-relaxed text-term-muted">{prediction.thesis}</p>
                        </div>
                      </section>
                    )}

                    <section aria-labelledby="mf-cov">
                      <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                        <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                        <span id="mf-cov" title="The score counts only the pillars that actually have data — the rest are left out, never guessed">Score &amp; evidence coverage</span>
                      </h3>
                      {fund.fundScore != null && cov != null ? (
                        <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={cn("rounded-md border px-2 py-1 font-mono text-13 font-bold tabular-nums", scoreBg(fund.fundScore))}>
                              score {fmtScore(fund.fundScore)}/100
                            </span>
                            <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-13 font-semibold tabular-nums text-term-faint">
                              over {cov}/100 evidence
                            </span>
                          </div>
                          <p className="mt-2 text-13 leading-relaxed text-term-faint">
                            The score is rescaled over the {cov}/100 of pillar evidence that actually ran — missing pillars
                            redistribute weight, they are never padded.
                          </p>
                        </div>
                      ) : cov != null ? (
                        <p className="rounded-lg border border-amber-600/50 bg-amber-500/10 px-3 py-3 text-13 leading-relaxed text-amber-800 dark:text-amber-300" role="note">
                          Not enough evidence — {cov}/100 pillar evidence (needs ≥{MIN_SCORE_COVERAGE}). The engine refuses
                          to score over too little evidence, and nothing is padded to force a number.
                        </p>
                      ) : fund.fundScore != null ? (
                        <p className="rounded-lg border border-term-border bg-term-surface px-3 py-3 text-13 leading-relaxed text-term-faint">
                          score {fmtScore(fund.fundScore)}/100 — evidence coverage not recorded for this analysis (older sweep).
                        </p>
                      ) : (
                        <EmptyNote>
                          Not scored yet — pillar evidence below the minimum (needs ≥{MIN_SCORE_COVERAGE}/100). Re-run the sweep after more
                          holdings resolve.
                        </EmptyNote>
                      )}
                    </section>

                    {hq && (
                      <section aria-labelledby="mf-hq">
                        <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                          <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                          <span id="mf-hq" title="Each holding is matched to our own stock research — the scores below are weighted by holding size">Holdings quality (linked to our stock research)</span>
                        </h3>
                        <div className="grid grid-cols-2 gap-3 rounded-lg border border-term-border bg-term-surface px-3 py-3 sm:grid-cols-4">
                          <DetailMetric label="Analysed" value={`${hq.analysedCount}`} sub="matched to our universe" />
                          <DetailMetric label="Unresolved" value={`${hq.unresolvedCount}`} sub="kept as disclosed" />
                          <DetailMetric label="Wtd compounder" value={fmtScore(hq.weightedCompounder)} sub="/100 by weight" tone={scoreTone(hq.weightedCompounder)} />
                          <DetailMetric label="Wtd II score" value={fmtScore(hq.weightedIi)} sub="/100 by weight" tone={scoreTone(hq.weightedIi)} />
                        </div>
                      </section>
                    )}

                    {otherPillars.length > 0 && (
                      <section aria-labelledby="mf-pillars">
                        <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                          <Layers className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                          <span id="mf-pillars">Other pillars (holdings quality · costs &amp; scale · risk discipline)</span>
                        </h3>
                        <div className="space-y-2 rounded-lg border border-term-border bg-term-surface px-3 py-3">
                          {otherPillars.map((p) => (
                            <PillarRow key={p.label} p={p} />
                          ))}
                        </div>
                      </section>
                    )}

                    <BookMastersSection investorScores={analysis.investorScores ?? null} tier={fund.tier} />

                    <ManagerStyleWatchCard
                      styleHistory={data?.styleHistory ?? []}
                      styleWatch={data?.styleWatch ?? null}
                      managerName={fund.fundManager}
                    />

                    {fundId && fund && (
                      <FundProjectionPanel fundId={fundId} schemeName={fund.schemeName} />
                    )}

                    {fundId && <FundManagerTimeline fundId={fundId} />}

                    {fundId && <FundScenarioDistributionCard fundId={fundId} />}

                    <section aria-labelledby="mf-sector-split">
                      <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                        <Globe className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                        <span
                          id="mf-sector-split"
                          title="The disclosed holdings grouped by sector — sectors come from the terminal's Company table for resolved tickers only (coverage stated, never guessed)"
                        >
                          Sector allocation (via linked holdings)
                        </span>
                      </h3>
                      {holdings.length === 0 ? null : data?.holdingSectors == null || data.holdingSectors.length === 0 ? (
                        <EmptyNote>
                          Sector split needs holdings linked to the terminal&apos;s stock universe — unresolved holdings
                          can&apos;t be sector-tagged (never guessed). A deep sweep that resolves the disclosed names to
                          our tickers is what fills this; until then the split stays unsaid.
                        </EmptyNote>
                      ) : (
                        <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                          <FundSectorDonut sectors={data.holdingSectors} />
                        </div>
                      )}
                    </section>

                    <section aria-labelledby="mf-holdings-check">
                      <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                        <ShieldCheck className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                        <span id="mf-holdings-check">Holdings crosscheck ({data?.holdingsChecks?.length ?? 0})</span>
                      </h3>
                      {(data?.holdingsChecks ?? []).length === 0 ? (
                        <EmptyNote>
                          No second-source holdings crosscheck stored for this fund yet — the tracker&apos;s deep sweep
                          writes one whenever it can read a second source (verified, never guessed).
                        </EmptyNote>
                      ) : (
                        <ul className="space-y-1 rounded-lg border border-term-border bg-term-surface px-3 py-3">
                          {(data?.holdingsChecks ?? []).map((c) => (
                            <li key={c.checkedAt} className="text-13 leading-snug text-term-subtle">
                              <span className="font-mono text-term-muted">{c.checkedAt.slice(0, 16).replace("T", " ")}</span>{" "}
                              <span className="font-semibold text-term-fg">{c.verdict}</span>
                              {c.holdingsAsOfKey ? ` · as of ${c.holdingsAsOfKey}` : ""}
                              {c.holdingsCountA != null || c.holdingsCountB != null ? ` · stored ${c.holdingsCountA ?? "—"} vs source ${c.holdingsCountB ?? "—"}` : ""}
                              {c.weightMatchedPct != null ? ` · weight matched ${c.weightMatchedPct.toFixed(1)}%` : ""}
                              <span className="block text-11 text-term-faint">{c.sourceName}{c.note ? ` — ${c.note}` : ""}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </section>

                    <section aria-labelledby="mf-holdings">
                      <h3 className="mb-2 flex items-center gap-2 text-13 font-semibold text-term-subtle">
                        <Layers className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                        <span id="mf-holdings">Top holdings ({holdings.length})</span>
                      </h3>
                      {holdings.length === 0 ? (
                        <EmptyNote>
                          No disclosed holdings for this fund yet — holdings arrive with the deep sweep (as disclosed,
                          never guessed).
                        </EmptyNote>
                      ) : (
                        <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
                          <table className="w-full text-left">
                            <thead>
                              <tr className="border-b border-term-border bg-term-inset/40 text-12 text-term-faint">
                                <th className="px-3 py-3 font-medium">Stock</th>
                                <th className="px-3 py-3 text-right font-medium" title="Share of the fund's portfolio (as disclosed)">Weight</th>
                                <th className="px-3 py-3 text-right font-medium" title="Compounder score (0–100) from our per-stock research">CS</th>
                                <th className="px-3 py-3 text-right font-medium" title="Defensive Strength score (0–100) from our per-stock research">II</th>
                                <th className="px-3 py-3 font-medium">Research</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-term-border/60">
                              {holdings.map((h) => (
                                <tr key={h.stockName} className="transition-colors hover:bg-term-inset/40">
                                  <td className="px-3 py-3">
                                    <div className="flex items-baseline gap-2">
                                      <span className="text-xs font-semibold text-term-fg">{h.stockName}</span>
                                      {h.ticker ? (
                                        <span className="font-mono text-12 text-term-faint">{h.ticker}</span>
                                      ) : (
                                        <span className="rounded-md border border-term-border-strong px-1 font-mono text-12 text-term-faint" title="Not resolved to our NSE/BSE universe">
                                          unresolved
                                        </span>
                                      )}
                                    </div>
                                  </td>
                                  <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-term-subtle">{fmtPct(h.weightPct, 1)}</td>
                                  <td className="px-3 py-3 text-right">
                                    <MetricCell v={h.stockAnalysis?.compounderScore ?? null}>
                                      <span
                                        className={cn("font-mono text-xs font-semibold tabular-nums", scoreTone(h.stockAnalysis?.compounderScore ?? null))}
                                        title="Compounder score (0–100) from our per-stock deep analysis"
                                      >
                                        {fmtScore(h.stockAnalysis?.compounderScore ?? null)}
                                      </span>
                                    </MetricCell>
                                  </td>
                                  <td className="px-3 py-3 text-right">
                                    <MetricCell v={h.stockAnalysis?.iiScore ?? null}>
                                      <span
                                        className={cn("font-mono text-xs font-semibold tabular-nums", scoreTone(h.stockAnalysis?.iiScore ?? null))}
                                        title="Defensive Strength score (0–100) from our per-stock deep analysis"
                                      >
                                        {fmtScore(h.stockAnalysis?.iiScore ?? null)}
                                      </span>
                                    </MetricCell>
                                  </td>
                                  <td className="px-3 py-3">
                                    {h.ticker ? (
                                      <span className="inline-flex items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          onClose();
                                          onOpen(h.ticker as string);
                                        }}
                                        className="inline-flex items-center gap-1 rounded-md border border-teal-600/50 bg-teal-500/10 px-2 py-1 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                                        title={`Open ${h.stockName} research dossier`}
                                      >
                                        Open <ArrowUpRight className="h-3 w-3" />
                                      </button>
                                      <PredictionButton ticker={h.ticker as string} name={h.stockName} compact />
                                      </span>
                                    ) : (
                                      <span className="font-mono text-12 text-term-faint" title="Unresolved stocks cannot be linked to the research universe">
                                        —
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                          {analysis.sourceUrls && analysis.sourceUrls.length > 0 && (
                            <p className="border-t border-term-border bg-term-inset/30 px-3 py-2 text-12 text-term-faint">
                              sources:{" "}
                              {analysis.sourceUrls.slice(0, 3).map((u, i) => (
                                <a
                                  key={i}
                                  href={safeExternalHref(u)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded-md text-teal-700 underline decoration-dotted underline-offset-2 hover:text-teal-600 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300 dark:hover:text-teal-400"
                                >
                                  [{i + 1}]
                                </a>
                              ))}
                            </p>
                          )}
                        </div>
                      )}
                    </section>
                  </>
                )}
              </div>
            )}
          </TabsContent>

          <TabsContent value="facts" className="px-4 pb-6 pt-3">
            {loading && !fund && <SkeletonRows rows={5} ariaLabel="Reading the fund facts" />}
            {error && !fund && (
              <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300">{error}</p>
            )}
            {fund && (
              <div className="space-y-4">
                <FundToolsPanel fundId={fund.id} expenseRatioPct={fund.expenseRatioPct ?? null} />
                <div className="flex flex-wrap items-center gap-2 rounded-md border border-term-border bg-term-inset/40 px-3 py-2" role="note">
                  <Info className="h-4 w-4 text-term-faint" aria-hidden />
                  <span className="text-13 font-semibold text-term-fg">Facts</span>
                  <span className="text-12 text-term-faint">(reference data · neither past performance nor estimate)</span>
                </div>

                <div className="rounded-lg border border-term-border bg-term-surface px-3 py-3">
                  <div className="text-11 font-medium uppercase tracking-wider text-term-faint">Scheme (full AMFI name)</div>
                  <p className="mt-1 text-13 font-semibold leading-snug text-term-fg">{fund.schemeName}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <AmfiCodeChip code={fund.amfiCode} className="px-2 py-1 text-12" />
                    <span className="rounded-md border border-term-border bg-term-inset/60 px-1 text-12 text-term-faint">scheme name · plan · option — names can repeat, the code is always distinct</span>
                  </div>
                  {fund.amfiCode != null && onRecordPurchase && (
                    <button
                      type="button"
                      onClick={() =>
                        onRecordPurchase({ amfiCode: fund.amfiCode as string, schemeName: fund.schemeName, nav: fund.nav ?? null })
                      }
                      className="mt-2 inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/10 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                      title="Open the fund-units buy dialog pre-filled with this scheme's AMFI code and current NAV — your manual record of a purchase you already made (the tool never recommends the trade)"
                    >
                      <Wallet className="h-4 w-4" aria-hidden />
                      Record purchase (my units)
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div title="NAV — net asset value: the price of one unit of this fund, published daily by AMFI">
                    <DetailMetric label="NAV" value={fmtPrice(fund.nav)} sub={fund.navDate ? `as on ${fund.navDate}` : "date —"} />
                  </div>
                  <div title="AUM — assets under management: the total money invested in this fund">
                    <DetailMetric label="AUM" value={fmtCr(fund.aumCr, { compact: true })} sub="as disclosed" />
                  </div>
                  <div title="The fund's yearly fee, shown as a percentage of your investment (direct-plan convention)">
                    <DetailMetric label="Expense ratio" value={fund.expenseRatioPct != null ? `${fund.expenseRatioPct.toFixed(2)}%` : "—"} sub="the yearly fee" />
                  </div>
                  <DetailMetric label="Risk level" value={fund.riskLevel ?? "—"} sub="as disclosed (SEBI riskometer)" />
                  <DetailMetric label="Fund house" value={fund.fundHouse ?? "—"} />
                  <DetailMetric label="Category" value={fund.category ?? "—"} sub="keyword-classified" />
                  <div title="Full study = holdings + engine score analysed · Listed = NAV imported only">
                    <DetailMetric label="Tier" value={fund.tier === "deep" ? "Full study" : "Listed"} sub={fund.tier === "deep" ? "engine-analysed" : "NAV imported only"} />
                  </div>
                  <DetailMetric label="Inception" value={fund.inceptionDateKey ?? "—"} />
                  <DetailMetric label="Fund manager" value={fund.fundManager ?? "—"} />
                  <DetailMetric label="Last swept" value={fmtSweep(fund.lastSweptAt)} sub="import / deep sweep" />
                  <DetailMetric label="Analysis at" value={fmtSweep(fund.analysisAt)} sub="engine pillars built" />
                  <DetailMetric label="Engine score" value={fund.fundScore != null ? `${fmtScore(fund.fundScore)}/100` : "—"} sub={cov != null ? `over ${cov}/100 evidence` : "coverage —"} tone={fund.fundScore != null ? scoreTone(fund.fundScore) : undefined} />
                </div>

                <SourceFlagsSection flags={data?.sourceFlags ?? []} />
              </div>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function CombinedSectorsList({
  sectors,
  sectorNote,
}: {
  sectors: Array<{ sector: string; weightPct: number }>;
  sectorNote: string;
}) {
  const top = sectors.slice(0, 8);
  const maxW = top[0]?.weightPct ?? 0;
  return (
    <>
      <ul className="space-y-2" aria-label="Combined sector exposure of the picked funds">
        {top.map((s, i) => {
          const pctOfMax = maxW > 0 ? (s.weightPct / maxW) * 100 : 0;
          return (
            <li key={s.sector} className="flex items-center gap-2">
              <span className="w-28 shrink-0 truncate text-13 text-term-muted sm:w-36" title={s.sector}>
                {s.sector}
              </span>
              <div
                className="h-2 flex-1 overflow-hidden rounded-full bg-term-inset"
                title="Bar length is relative to the largest sector — the number is the combined weight"
                role="presentation"
              >
                <div className={cn("h-full rounded-full", i === 0 ? "bg-teal-500/80" : "bg-teal-500/60")} style={{ width: `${Math.min(pctOfMax, 100)}%` }} />
              </div>
              <span className="w-16 shrink-0 text-right font-mono text-12 tabular-nums text-term-subtle">{s.weightPct.toFixed(2)}%</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-12 leading-relaxed text-term-faint">{sectorNote}</p>
    </>
  );
}

export function CompareOverlapMatrix({ fundIds }: { fundIds: string[] }) {
  const [data, setData] = React.useState<FundOverlapMultiResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const reqRef = React.useRef(0);
  const idsKey = fundIds.join("|");

  React.useEffect(() => {
    const ids = idsKey.split("|").filter(Boolean);
    if (ids.length < 2) {
      setData(null);
      setLoading(false);
      return;
    }
    const my = ++reqRef.current;
    setLoading(true);
    setError(null);
    fetch(`/api/fund-overlap?mode=multi&amfiCodes=${ids.map(encodeURIComponent).join(",")}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: FundOverlapMultiResponse & { error?: string }) => {
        if (reqRef.current !== my) return;
        if (d.error || d.ok !== true) throw new Error(d.error ?? "read failed");
        setData(d);
      })
      .catch(() => {
        if (reqRef.current !== my) return;
        setError("Overlap matrix read failed — network error");
        setData(null);
      })
      .finally(() => {
        if (reqRef.current === my) setLoading(false);
      });
  }, [idsKey]);

  if (fundIds.length < 2) return null;

  const cellTone = (coefficient: number | null): string => {
    if (coefficient == null) return "text-term-faint";
    if (coefficient >= OVERLAP_TWINS_THRESHOLD) return "font-bold text-rose-700 dark:text-rose-300";
    if (coefficient >= OVERLAP_HEAVY_THRESHOLD) return "font-bold text-amber-700 dark:text-amber-300";
    if (coefficient > 0) return "text-term-subtle";
    return "text-teal-700 dark:text-teal-300";
  };
  const verdictBadge = (v: string | null | undefined): string =>
    v === "NEAR-TWINS"
      ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
      : v === "HEAVY"
        ? "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300"
        : v === "DISTINCT"
          ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300"
          : "border-term-border-strong bg-term-inset text-term-faint";

  return (
    <div className="border-t border-term-border px-4 py-3">
      <div className="rounded-lg border border-term-border bg-term-surface p-3">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <GitCompare className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
          <span className="text-13 font-semibold text-term-subtle" title="The share of either fund's disclosed portfolio that is the SAME stock (Σ of the smaller weight on each common name)">
            Stock overlap — pairwise
          </span>
          {data?.aggregate.verdict && (
            <span className={cn("rounded-md border px-2 py-1 text-11 font-semibold", verdictBadge(data.aggregate.verdict))} title="The average pairwise overlap read against the engine's bands">
              {data.aggregate.verdict}
            </span>
          )}
          <span
            className="ml-auto font-mono text-11 text-term-faint"
            title="≥ 0.35 HEAVY (amber) · ≥ 0.60 NEAR-TWINS (rose) — the engine's own thresholds"
          >{`≥${OVERLAP_HEAVY_THRESHOLD} heavy · ≥${OVERLAP_TWINS_THRESHOLD} twins`}</span>
        </div>

        {loading && !data && <p className="animate-pulse text-13 text-term-muted">Reading the funds&apos; disclosed portfolios…</p>}
        {error && <p className="text-13 leading-relaxed text-rose-700 dark:text-rose-300">{error}.</p>}
        {!loading && !error && !data && (
          <p className="text-13 leading-relaxed text-term-muted">Pick at least two funds with stored holdings to see their overlap.</p>
        )}
        {data && (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-105 text-left text-13" aria-label="Pairwise stock overlap coefficients">
                <thead>
                  <tr className="border-b border-term-border">
                    <th className="py-3 pr-2 align-bottom text-12 font-medium text-term-faint">Fund</th>
                    {data.funds.map((f) => (
                      <th key={f.id} className="min-w-19 px-1 py-3 text-center align-bottom text-12 font-medium text-term-faint" title={f.schemeName}>
                        <span className="block truncate max-w-27.5">{f.schemeName.split(" ").slice(0, 3).join(" ")}</span>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-term-border/60">
                  {data.funds.map((rowFund, i) => (
                    <tr key={rowFund.id}>
                      <td className="py-3 pr-2 text-12 text-term-faint" title={rowFund.schemeName}>
                        <span className="block truncate max-w-40">{rowFund.schemeName.split(" ").slice(0, 4).join(" ")}</span>
                        {rowFund.holdingsCount === 0 && (
                          <span className="text-11 text-amber-700 dark:text-amber-300" title="no stored holdings yet — its cells stay unsaid">
                            (no stored holdings)
                          </span>
                        )}
                      </td>
                      {data.funds.map((colFund, j) => {
                        if (i === j)
                          return (
                            <td key={colFund.id} className="px-1 py-3 text-center font-mono text-term-faint" title="a fund cannot overlap itself">
                              —
                            </td>
                          );
                        const pair = data.pairs.find((p) => (p.aIndex === i && p.bIndex === j) || (p.aIndex === j && p.bIndex === i));
                        const coeff = pair?.coefficient ?? null;
                        const title =
                          pair == null
                            ? "the pair's overlap is unsaid"
                            : `${rowFund.schemeName} ↔ ${colFund.schemeName}: coefficient ${coeff != null ? coeff.toFixed(2) : "—"}` +
                              (pair.commonCount != null ? ` · ${pair.commonCount} common names` : "") +
                              (pair.verdict ? ` · ${pair.verdict}` : "") +
                              (pair.note ? ` — ${pair.note}` : "");
                        return (
                          <td key={colFund.id} className="px-1 py-3 text-center font-mono tabular-nums">
                            <span className={cellTone(coeff)} title={title}>
                              {coeff != null ? coeff.toFixed(2) : "—"}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-12 leading-relaxed text-term-faint">
              Aggregate duplicated share{" "}
              <span className="font-mono font-semibold text-term-subtle">{data.aggregate.overlapCoefficient != null ? data.aggregate.overlapCoefficient.toFixed(2) : "—"}</span> · average pairwise{" "}
              <span className="font-mono font-semibold text-term-subtle">{data.aggregate.avgPairwise != null ? data.aggregate.avgPairwise.toFixed(2) : "—"}</span>
              {data.aggregate.verdict ? ` (${data.aggregate.verdict})` : ""} — {data.aggregate.note}
            </p>
            <div className="mt-3 border-t border-term-border pt-3">
              <div className="mb-2 flex flex-wrap items-baseline gap-2">
                <span
                  className="text-13 font-semibold text-term-subtle"
                  title="The equal-weight combined portfolio's sector exposure — sectors via the ticker→Company join over resolved tickers only (the disclosed-name-only rest is excluded, never guessed)"
                >
                  Combined sector exposure{data.combinedSectors != null && data.combinedSectors.length > 0 ? ` (top ${Math.min(8, data.combinedSectors.length)})` : ""}
                </span>
                {data.resolvedSharePct != null && (
                  <span
                    className="text-12 text-term-faint"
                    title="Share of the combined portfolio whose tickers resolved to the terminal's Company table — the rest are disclosed-name-only rows, never guessed into a sector"
                  >
                    ticker-resolved {data.resolvedSharePct}%
                  </span>
                )}
              </div>
              {data.combinedSectors == null || data.combinedSectors.length === 0 ? (
                <p className="text-12 leading-relaxed text-term-faint">{data.sectorNote}</p>
              ) : (
                <CombinedSectorsList sectors={data.combinedSectors} sectorNote={data.sectorNote} />
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export function CompareFundsTable({ funds }: { funds: FundRow[] }) {
  if (funds.length === 0) return null;

  const max = (vals: Array<number | null>): number | null => {
    const real = vals.filter((v): v is number => v != null && Number.isFinite(v));
    return real.length ? Math.max(...real) : null;
  };
  const min = (vals: Array<number | null>): number | null => {
    const real = vals.filter((v): v is number => v != null && Number.isFinite(v));
    return real.length ? Math.min(...real) : null;
  };
  const b1y = max(funds.map((f) => f.return1yPct));
  const b3y = max(funds.map((f) => f.return3yCagrPct));
  const b5y = max(funds.map((f) => f.return5yCagrPct));
  const bSip = max(funds.map((f) => f.returnSiP5yXirrPct));
  const bScore = max(funds.map((f) => f.fundScore));
  const bFee = min(funds.map((f) => f.expenseRatioPct));

  const rowsDef: Array<{ label: string; hint: string; cell: (f: FundRow) => React.ReactNode }> = [
    {
      label: "Category",
      hint: "The fund's job — different categories are not directly comparable",
      cell: (f) => <span className="text-term-muted">{f.category ?? "—"}</span>,
    },
    {
      label: "NAV",
      hint: "Net asset value — the price of one unit",
      cell: (f) => <MetricCell v={f.nav}>{fmtPrice(f.nav)}</MetricCell>,
    },
    {
      label: "1Y return",
      hint: "Last year's total return (disclosed)",
      cell: (f) => (
        <MetricCell v={f.return1yPct}>
          <span className={f.return1yPct === b1y ? "font-bold text-teal-700 dark:text-teal-300" : pctTone(f.return1yPct)}>{fmtPct(f.return1yPct, 1, true)}</span>
        </MetricCell>
      ),
    },
    {
      label: "3Y CAGR",
      hint: "3-year annualised growth (disclosed)",
      cell: (f) => (
        <MetricCell v={f.return3yCagrPct}>
          <span className={f.return3yCagrPct === b3y ? "font-bold text-teal-700 dark:text-teal-300" : pctTone(f.return3yCagrPct)}>{fmtPct(f.return3yCagrPct, 1, true)}</span>
        </MetricCell>
      ),
    },
    {
      label: "5Y CAGR",
      hint: "5-year annualised growth (disclosed)",
      cell: (f) => (
        <MetricCell v={f.return5yCagrPct}>
          <span className={f.return5yCagrPct === b5y ? "font-bold text-teal-700 dark:text-teal-300" : pctTone(f.return5yCagrPct)}>{fmtPct(f.return5yCagrPct, 1, true)}</span>
        </MetricCell>
      ),
    },
    {
      label: "SIP 5Y XIRR",
      hint: "Money-weighted return of a monthly SIP over 5 years",
      cell: (f) => (
        <MetricCell v={f.returnSiP5yXirrPct}>
          <span className={f.returnSiP5yXirrPct === bSip ? "font-bold text-teal-700 dark:text-teal-300" : pctTone(f.returnSiP5yXirrPct)}>{fmtPct(f.returnSiP5yXirrPct, 1, true)}</span>
        </MetricCell>
      ),
    },
    {
      label: "AUM (₹ cr)",
      hint: "Money in the fund — size, not quality (no highlight by design)",
      cell: (f) => <MetricCell v={f.aumCr}>{fmtCr(f.aumCr, { compact: true })}</MetricCell>,
    },
    {
      label: "Expense %",
      hint: "Yearly fee — lower is better",
      cell: (f) => (
        <MetricCell v={f.expenseRatioPct}>
          <span className={f.expenseRatioPct === bFee ? "font-bold text-teal-700 dark:text-teal-300" : undefined}>{f.expenseRatioPct?.toFixed(2)}</span>
        </MetricCell>
      ),
    },
    {
      label: "Risk grade",
      hint: "SEBI riskometer — a label of volatility, not a quality ladder",
      cell: (f) => <span className="text-term-muted">{f.riskLevel ?? "—"}</span>,
    },
    {
      label: "Engine score",
      hint: "0–100 over the pillars that have data (empty below 50/100 evidence)",
      cell: (f) => (
        <MetricCell v={f.fundScore}>
          <span className={f.fundScore === bScore ? "font-bold text-teal-700 dark:text-teal-300" : undefined}>{fmtScore(f.fundScore)}</span>
        </MetricCell>
      ),
    },
    {
      label: "Fund manager",
      hint: "Who runs the money (manager-change effects in the drawer's Facts tab)",
      cell: (f) => <span className="text-term-muted">{f.fundManager ?? "—"}</span>,
    },
    {
      label: "Inception",
      hint: "When the scheme started",
      cell: (f) => <span className="font-mono text-term-subtle">{f.inceptionDateKey ?? "—"}</span>,
    },
    {
      label: "Study depth",
      hint: "Full study = holdings + engine score + outlook analysed",
      cell: (f) => (
        <span className={cn("rounded-md border px-2 py-1 text-12 font-semibold", f.tier === "deep" ? "border-teal-500/40 bg-teal-500/15 text-teal-700 dark:text-teal-300" : "border-term-border bg-term-inset text-term-faint")}>
          {f.tier === "deep" ? "Full study" : "Listed"}
        </span>
      ),
    },
  ];

  return (
    <div className="overflow-x-auto px-4 py-3">
      <table className="w-full min-w-140 text-left text-13">
        <thead>
          <tr className="border-b border-term-border">
            <th className="py-3 pr-3 align-bottom text-12 font-medium text-term-faint">Metric</th>
            {funds.map((f) => (
              <th key={f.id} className="min-w-37.5 py-3 pr-3 align-bottom">
                <span className="block truncate text-13 font-semibold text-term-fg" title={f.schemeName}>{f.schemeName}</span>
                <span className="block truncate text-11 font-normal text-term-faint" title={f.fundHouse ?? ""}>{f.fundHouse ?? ""}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-term-border/60">
          {rowsDef.map((r) => (
            <tr key={r.label}>
              <td className="py-3 pr-3 text-term-faint" title={r.hint}>{r.label}</td>
              {funds.map((f) => (
                <td key={f.id} className="py-3 pr-3 font-mono tabular-nums text-term-fg">
                  {r.cell(f)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FundLedgerField({
  label,
  value,
  onChange,
  placeholder,
  ariaLabel,
  type = "number",
  step,
  min,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  ariaLabel: string;
  type?: "number" | "text" | "date";
  step?: string;
  min?: number;
}) {
  return (
    <label className="flex w-32.5 flex-col gap-1">
      <span className="text-11 font-medium uppercase tracking-wider text-term-faint">{label}</span>
      <input
        type={type}
        inputMode={type === "number" ? "decimal" : undefined}
        min={min}
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="h-9 w-full rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      />
    </label>
  );
}

function FundRedemptionDialog({
  position,
  onClose,
  onRecorded,
}: {
  position: FundPositionLite;
  onClose: () => void;
  onRecorded: () => void;
}) {
  const [units, setUnits] = React.useState(position.units > 0 ? String(position.units) : "");
  const [nav, setNav] = React.useState(position.navRs != null ? String(position.navRs) : "");
  const [fees, setFees] = React.useState("0");
  const [dateKey, setDateKey] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (dateKey === "") setDateKey(new Date().toISOString().slice(0, 10));
  }, [dateKey]);
  const openLots = position.lots.filter((l) => l.units > 1e-9);

  const submit = async () => {
    const u = Number(units);
    const n = Number(nav);
    const f = Number(fees);
    if (!(u > 0)) {
      setErr("Units must be positive.");
      return;
    }
    if (!(n > 0)) {
      setErr("Redemption NAV must be a positive ₹ per unit.");
      return;
    }
    if (u > position.units + 1e-9) {
      setErr(`Cannot redeem ${u} units — only ${position.units} are open in the lot ledger.`);
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch(`/api/fund-positions/${encodeURIComponent(position.id)}/sell`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ units: u, navRs: n, feesInr: Number.isFinite(f) ? Math.max(0, f) : 0, dateKey }),
      });
      const d: FundSellResultLite = await res.json();
      if (!res.ok) throw new Error(d?.error ?? `HTTP ${res.status}`);
      toast.success(
        `Redemption recorded — ${d.soldUnits} units @ ₹${n.toFixed(2)} of ${d.schemeName} · realized ${fmtInrSigned(
          d.realizedPnlRupees,
        )} net of fees (STCG ${fmtInrSigned(d.byTax.STCG)} · LTCG ${fmtInrSigned(d.byTax.LTCG)})` +
          `${
            d.archived
              ? " · position archived (fully redeemed — history kept forever)"
              : ` · ${d.remainingUnits} units remain`
          }. Your record, not the tool's decision.`,
      );
      onRecorded();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not record the redemption");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] w-[min(560px,95vw)] overflow-y-auto bg-term-bg p-0 text-term-fg">
        <DialogHeader className="border-b border-term-border px-4 py-3">
          <DialogTitle className="text-15 font-semibold">Record redemption — {position.schemeName}</DialogTitle>
          <DialogDescription className="text-13 leading-relaxed text-term-faint">
            Your manual record of a redemption you already made — the tool never sells (Rule 9). FIFO across the open
            lots; realized P&L is net of fees, STCG/LTCG by the ONE tax table&apos;s equity holding-period rule
            (debt-fund slab taxation is not modeled — stated, never guessed).
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 px-4 py-3">
          {openLots.length > 0 && (
            <p className="text-12 leading-relaxed text-term-faint">
              {openLots.length} open lot{openLots.length === 1 ? "" : "s"} ·{" "}
              {position.units.toLocaleString("en-IN", { maximumFractionDigits: 4 })} units —{" "}
              {openLots
                .map((l) => `${l.dateKey}: ${l.units.toLocaleString("en-IN", { maximumFractionDigits: 4 })} u @ ${fmtPrice(l.navRs)}`)
                .join(" · ")}
            </p>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <FundLedgerField label="Units" value={units} onChange={setUnits} placeholder="0.0000" ariaLabel="Units to redeem" step="any" min={0} />
            <FundLedgerField
              label="Redemption NAV ₹"
              value={nav}
              onChange={setNav}
              placeholder={position.navRs != null ? String(position.navRs) : "per unit"}
              ariaLabel="Redemption NAV in rupees per unit"
              step="any"
              min={0}
            />
            <FundLedgerField label="Exit fees ₹" value={fees} onChange={setFees} placeholder="0" ariaLabel="Exit fees in rupees" step="any" min={0} />
            <FundLedgerField label="Date" value={dateKey} onChange={setDateKey} placeholder="YYYY-MM-DD" ariaLabel="Redemption date" type="date" />
          </div>
          {err && (
            <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 leading-relaxed text-rose-700 dark:text-rose-300" role="alert">
              {err}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 rounded-md border border-term-border px-3 text-13 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy}
              className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/15 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
            >
              {busy ? "Recording…" : "Record redemption"}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function FundPurchaseDialog({
  target,
  onClose,
  onRecorded,
}: {
  target: { amfiCode: string; schemeName: string; nav: number | null } | null;
  onClose: () => void;
  onRecorded: () => void;
}) {
  const [units, setUnits] = React.useState("");
  const [nav, setNav] = React.useState("");
  const [fees, setFees] = React.useState("0");
  const [dateKey, setDateKey] = React.useState("");
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (dateKey === "") setDateKey(new Date().toISOString().slice(0, 10));
  }, [dateKey]);

  React.useEffect(() => {
    if (target != null) {
      setUnits("");
      setNav(target.nav != null ? String(target.nav) : "");
      setFees("0");
      setDateKey(new Date().toISOString().slice(0, 10));
      setNote("");
      setErr(null);
    }
  }, [target]);

  const submit = async () => {
    if (target == null) return;
    const u = Number(units);
    const n = Number(nav);
    const f = Number(fees);
    if (!(u > 0)) {
      setErr("Units must be positive.");
      return;
    }
    if (!(n > 0)) {
      setErr("Purchase NAV must be a positive ₹ per unit.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const res = await fetch("/api/fund-positions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "buy",
          amfiCode: target.amfiCode,
          units: u,
          navRs: n,
          feesInr: Number.isFinite(f) ? Math.max(0, f) : 0,
          dateKey,
          note: note.trim() || undefined,
        }),
      });
      const d: FundBuyResultLite = await res.json();
      if (!res.ok) throw new Error(d?.error ?? `HTTP ${res.status}`);
      toast.success(
        `Purchase recorded — ${u} units @ ₹${n.toFixed(2)} of ${target.schemeName} (AMFI ${target.amfiCode}) · the position now holds ${d.unitsAfter} units. Your record, not the tool's decision.`,
      );
      onRecorded();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not record the purchase");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={target != null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] w-[min(560px,95vw)] overflow-y-auto bg-term-bg p-0 text-term-fg">
        <DialogHeader className="border-b border-term-border px-4 py-3">
          <DialogTitle className="text-15 font-semibold">Record purchase — my fund units</DialogTitle>
          <DialogDescription className="text-13 leading-relaxed text-term-faint">
            {target ? (
              <>
                {target.schemeName} · <span className="font-mono">AMFI {target.amfiCode}</span> — your manual record of a
                purchase you already made. The tool never recommends the trade (Rule 9); the position then values itself
                from the terminal&apos;s own tracked NAVs.
              </>
            ) : (
              "Reading the scheme…"
            )}
          </DialogDescription>
        </DialogHeader>
        {target != null && (
          <div className="space-y-3 px-4 py-3">
            <div className="flex flex-wrap items-end gap-2">
              <FundLedgerField label="Units" value={units} onChange={setUnits} placeholder="0.0000" ariaLabel="Units purchased" step="any" min={0} />
              <FundLedgerField label="Purchase NAV ₹" value={nav} onChange={setNav} placeholder="per unit" ariaLabel="Purchase NAV in rupees per unit" step="any" min={0} />
              <FundLedgerField label="Fees ₹" value={fees} onChange={setFees} placeholder="0" ariaLabel="Purchase fees in rupees" step="any" min={0} />
              <FundLedgerField label="Date" value={dateKey} onChange={setDateKey} placeholder="YYYY-MM-DD" ariaLabel="Purchase date" type="date" />
            </div>
            <label className="block">
              <span className="mb-1 block text-12 font-medium text-term-faint">Note (optional — why you bought)</span>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={280}
                placeholder="e.g. SIP instalment · lump-sum on the drawdown"
                aria-label="Optional note for this purchase"
                className="h-9 w-full rounded-md border border-input bg-term-surface px-2 text-13 text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              />
            </label>
            {err && (
              <p className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 leading-relaxed text-rose-700 dark:text-rose-300" role="alert">
                {err}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 rounded-md border border-term-border px-3 text-13 font-medium text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submit()}
                disabled={busy}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/15 px-3 text-13 font-semibold text-teal-700 transition-colors hover:bg-teal-500/25 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
              >
                {busy ? "Recording…" : "Record purchase"}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function MyFundPositionsSection({
  refreshKey,
  onOpenBuy,
}: {

  refreshKey: number;

  onOpenBuy: (target: { amfiCode: string; schemeName: string; nav: number | null }) => void;
}) {
  const [data, setData] = React.useState<FundPositionsResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const [open, setOpen] = React.useState<boolean | null>(null);
  const [sellTarget, setSellTarget] = React.useState<FundPositionLite | null>(null);
  const [salesOpen, setSalesOpen] = React.useState(false);

  const loadReqRef = React.useRef(0);

  const load = React.useCallback(() => {
    const my = ++loadReqRef.current;
    fetch("/api/fund-positions", { cache: "no-store" })
      .then((r) =>
        r.ok ? r.json() : r.json().then((b: { error?: string }) => Promise.reject(new Error(b?.error ?? `HTTP ${r.status}`))),
      )
      .then((d: FundPositionsResponse) => {
        if (loadReqRef.current !== my) return;
        setData(d);
        setError(null);
      })
      .catch((e) => {
        if (loadReqRef.current !== my) return;
        setError(e instanceof Error ? e.message : "network error");
      });
  }, []);

  React.useEffect(() => {
    load();
  }, [load, refreshKey]);

  React.useEffect(() => {
    if (open === null && data != null) setOpen(data.openPositions > 0);
  }, [data, open]);

  const openPositions = (data?.positions ?? []).filter((p) => !p.archived && p.units > 1e-9);

  const archivePosition = async (p: FundPositionLite) => {
    if (
      !window.confirm(
        `Archive the fund-units position for ${p.schemeName}? History is never erased — the lots and redemption records stay in the ledger. Prefer "Record redemption" for units you actually sold, so the realized P&L stays exact.`,
      )
    ) {
      return;
    }
    try {
      const res = await fetch(`/api/fund-positions/${encodeURIComponent(p.id)}`, { method: "DELETE" });
      const d: { ok?: boolean; openUnits?: number; note?: string; error?: string } = await res.json();
      if (!res.ok) throw new Error(d?.error ?? `HTTP ${res.status}`);
      toast.success(d.note ?? "Archived — history is never erased.");
      load();
    } catch (e) {
      toast.error(`Archive failed — ${e instanceof Error ? e.message : "unknown error"}.`);
    }
  };

  return (
    <section aria-labelledby="mf-my-units" className="rounded-lg border border-term-border bg-term-surface">
      <button
        type="button"
        onClick={() => setOpen((o) => !(o ?? false))}
        aria-expanded={open ?? false}
        aria-controls="mf-my-units-body"
        className="flex w-full flex-wrap items-center gap-2 rounded-lg px-3 py-3 text-left transition-colors hover:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
        title="The fund-units ledger — purchases, FIFO redemptions and live values from the terminal's own tracked NAVs"
      >
        <Wallet className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" aria-hidden />
        <span id="mf-my-units" className="text-13 font-semibold text-term-fg">
          My fund units
        </span>
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-term-faint transition-transform", open && "rotate-90")} aria-hidden />
        {data != null && (
          <span className="ml-auto truncate font-mono text-12 tabular-nums text-term-faint">
            {data.openPositions > 0
              ? `${data.openPositions} open · invested ${fmtInr(data.investedRs)}${data.valueRs != null ? ` · value ${fmtInr(data.valueRs)}` : " · value unvalued"}`
              : "— none recorded yet"}
          </span>
        )}
      </button>
      {!open && data != null && data.openPositions === 0 && !error && (
        <p className="border-t border-term-border px-3 py-2 text-12 leading-relaxed text-term-faint">{data.note}</p>
      )}
      {error && (
        <p className="border-t border-term-border px-3 py-2 text-13 leading-relaxed text-rose-700 dark:text-rose-300" role="alert">
          Could not read the fund-units ledger — {error}. Nothing is fabricated; reopen the section to retry.
        </p>
      )}
      {open && (
        <div id="mf-my-units-body" className="space-y-3 border-t border-term-border px-3 py-3">
          {data == null ? (
            <p className="animate-pulse text-13 text-term-faint">Reading the fund-units ledger…</p>
          ) : data.openPositions === 0 ? (
            <p className="text-13 leading-relaxed text-term-muted">
              My fund units — none recorded yet. Open any fund&apos;s drawer → Facts tab → &quot;Record purchase (my
              units)&quot;, and the position values itself from the terminal&apos;s own tracked NAVs. A position without
              a tracked NAV renders unvalued — never 0.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat
                  label="Fund value"
                  value={data.valueRs != null ? fmtInr(data.valueRs) : "unvalued — no tracked NAV"}
                  tone={data.valueRs != null ? undefined : "text-amber-700 dark:text-amber-300"}
                  sub={
                    data.valueRs != null
                      ? data.navAsOfKey != null
                        ? `valued at NAVs as of ${data.navAsOfKey}`
                        : "valued at the latest tracked NAVs"
                      : `${data.unvaluedPositions} of ${data.openPositions} open position${
                          data.unvaluedPositions === 1 ? "" : "s"
                        } lack a tracked NAV — the total stays unsaid, never a partial sum`
                  }
                />
                <Stat
                  label="Invested"
                  value={fmtInr(data.investedRs)}
                  sub={`open lots · ${data.unitsTotal.toLocaleString("en-IN", { maximumFractionDigits: 4 })} units`}
                />
                <Stat
                  label="Unrealized P&L"
                  value={data.unrealizedPnlRs != null ? fmtInrSigned(data.unrealizedPnlRs) : "—"}
                  tone={data.unrealizedPnlRs != null ? pnlTone(data.unrealizedPnlRs) : undefined}
                  sub={data.unrealizedPnlRs != null ? "value − invested" : "unvalued — needs a tracked NAV"}
                />
                <Stat
                  label="Realized all-time"
                  value={fmtInrSigned(data.realizedTotalRs)}
                  tone={pnlTone(data.realizedTotalRs)}
                  sub="net of fees (FIFO)"
                />
              </div>

              <div className="overflow-x-auto rounded-md border border-term-border">
                <table className="w-full min-w-220 text-left text-13" aria-label="My open fund positions">
                  <thead>
                    <tr className="border-b border-term-border bg-term-inset/40 text-12 text-term-faint">
                      <th className="px-3 py-3 font-medium">Scheme</th>
                      <th className="px-3 py-3 text-right font-medium" title="Open units across the lots">Units</th>
                      <th className="px-3 py-3 text-right font-medium" title="Weighted average cost of the open lots (₹ per unit)">Avg cost ₹</th>
                      <th className="px-3 py-3 text-right font-medium" title="The latest NAV the terminal itself tracks (₹ per unit)">Latest NAV ₹</th>
                      <th className="px-3 py-3 text-right font-medium" title="Units × latest tracked NAV — unvalued when no NAV is stored, never 0">Value ₹</th>
                      <th className="px-3 py-3 text-right font-medium" title="Value − invested (net of buy fees)">Unrealized ₹</th>
                      <th className="px-3 py-3 text-right font-medium" title="All-time realized P&L of this scheme (net of fees, FIFO)">Realized ₹</th>
                      <th className="px-3 py-3 font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-term-border/60">
                    {openPositions.map((p) => (
                      <tr key={p.id} className="transition-colors hover:bg-term-inset/40">
                        <td className="max-w-60 px-3 py-3">
                          <span
                            className="block truncate text-13 font-semibold text-term-fg"
                            title={`${p.schemeName}${p.note ? ` — note: ${p.note}` : ""}`}
                          >
                            {p.schemeName}
                          </span>
                          <AmfiCodeChip code={p.amfiCode} className="mt-1" />
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-term-subtle">
                          {p.units.toLocaleString("en-IN", { maximumFractionDigits: 4 })}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-term-subtle">{fmtPrice(p.avgCostRs)}</td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-term-subtle">
                          <span title={p.navRs != null ? `the terminal's latest tracked NAV${p.navDateKey ? ` (as of ${p.navDateKey})` : ""}` : "no tracked NAV stored — never guessed"}>
                            {fmtPrice(p.navRs)}
                          </span>
                          {p.navRs != null && <span className="block font-sans text-11 text-term-faint">{p.navDateKey ?? "date —"}</span>}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums text-term-subtle">
                          {p.valueRs != null ? (
                            fmtInr(p.valueRs)
                          ) : (
                            <span title="unvalued — no tracked NAV yet, never 0">—</span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs font-semibold tabular-nums">
                          <span className={pnlTone(p.unrealizedPnlRs) ?? "text-term-faint"}>{fmtInrSigned(p.unrealizedPnlRs)}</span>
                        </td>
                        <td className="px-3 py-3 text-right font-mono text-xs tabular-nums">
                          <span className={pnlTone(p.realizedPnlRs) ?? "text-term-faint"}>{fmtInrSigned(p.realizedPnlRs)}</span>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setSellTarget(p)}
                              className="inline-flex h-7 items-center rounded-md border border-term-border-strong bg-term-surface px-2 text-12 font-semibold text-term-subtle transition-colors hover:bg-term-inset hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                              title="Record a redemption — FIFO across the open lots; your record of a decision already made (the tool never sells)"
                            >
                              Record redemption
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenBuy({ amfiCode: p.amfiCode, schemeName: p.schemeName, nav: p.navRs })}
                              className="inline-flex h-7 items-center rounded-md border border-teal-600/50 bg-teal-500/10 px-2 text-12 font-semibold text-teal-700 transition-colors hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:text-teal-300"
                              title="Record another purchase of this scheme — your record, not the tool's decision"
                            >
                              Buy more
                            </button>
                            <button
                              type="button"
                              onClick={() => void archivePosition(p)}
                              className="inline-flex h-7 items-center rounded-md border border-term-border px-2 text-12 font-medium text-term-faint transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                              title="Soft-archive this position — history is never erased"
                            >
                              Archive
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {data != null && (
            <div>
              <button
                type="button"
                onClick={() => setSalesOpen((s) => !s)}
                aria-expanded={salesOpen}
                className="inline-flex h-8 items-center gap-2 rounded-md border border-term-border bg-term-surface px-2 text-13 font-semibold text-term-subtle transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                title="The redemption ledger — FIFO records with realized P&L and the tax label"
              >
                <History className="h-4 w-4 text-teal-700 dark:text-teal-300" aria-hidden />
                Recent redemptions ({data.recentSales.length})
                <ChevronRight className={cn("h-4 w-4 transition-transform", salesOpen && "rotate-90")} aria-hidden />
              </button>
              {salesOpen &&
                (data.recentSales.length === 0 ? (
                  <p className="mt-2 rounded-md border border-dashed border-term-border-strong bg-term-surface px-3 py-2 text-13 text-term-faint">
                    No redemptions recorded yet — the ledger starts empty and stays exact.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y divide-term-border/60 rounded-md border border-term-border bg-term-surface">
                    {data.recentSales.map((s) => (
                      <li key={s.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2 text-13">
                        <span className="font-mono tabular-nums text-term-faint">{s.dateKey}</span>
                        <span className="min-w-0 flex-1 truncate text-term-fg" title={s.schemeName}>
                          {s.schemeName}
                        </span>
                        <span className="font-mono tabular-nums text-term-subtle">
                          {s.units.toLocaleString("en-IN", { maximumFractionDigits: 4 })} u @ {fmtPrice(s.navRs)}
                        </span>
                        <span className={cn("font-mono text-12 font-semibold tabular-nums", pnlTone(s.realizedPnlInr) ?? "text-term-faint")}>
                          realized {fmtInrSigned(s.realizedPnlInr)} · {s.taxLabel}
                        </span>
                      </li>
                    ))}
                  </ul>
                ))}
            </div>
          )}

          {data != null && <p className="text-12 leading-relaxed text-term-faint">{data.note}</p>}
        </div>
      )}
      {sellTarget && <FundRedemptionDialog position={sellTarget} onClose={() => setSellTarget(null)} onRecorded={load} />}
    </section>
  );
}
