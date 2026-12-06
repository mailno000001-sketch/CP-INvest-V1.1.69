"use client";

import * as React from "react";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { PanelErrorNote as ErrorNote, PanelEmptyNote as EmptyNote } from "./panel-bits";
import { cn } from "@/lib/utils";
import { ScanSearch, Activity } from "lucide-react";

interface SectorTiltView {
  sector: string;
  listShare: number;
  universeShare: number;
  delta: number;
}

interface TiltView {
  coverage: number;
  topHalfMedian: number | null;
  crossSectionMedian: number | null;
  leanPct: number | null;
  direction: string | null;
  reading: string | null;
}

interface NeutralizedView {
  ticker: string;
  sector: string | null;
  rawRank: number;
  neutralRank: number;
  sectorZ: number | null;
  rawScore: number;
}

interface MoverView {
  ticker: string;
  sector: string | null;
  fromRank: number;
  toRank: number;
  change: number;
  reason: string;
}

interface FactorExposureResponse {
  result: {
    usable: boolean;
    insufficientReason: string | null;
    n: number;
    sectorTilt: { coverage: number; rows: SectorTiltView[]; hhi: number | null; topOverweights: SectorTiltView[] };
    sizeTilt: TiltView;
    momentumTilt: TiltView;
    neutralized: { top10: NeutralizedView[]; movers: MoverView[]; sectorsStandardized: number; sectorsPassthrough: number };
    note: string;
  } | null;
  scoreKey: string;
  limit: number;
  universeRows: number;
  note?: string;
  error?: string;
}

export function FactorExposureCard({ scoreKey = "compounder", limit = 50, className }: { scoreKey?: string; limit?: number; className?: string }) {
  const [data, setData] = React.useState<FactorExposureResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/factor-exposure?scoreKey=${encodeURIComponent(scoreKey)}&limit=${limit}`);
      const json = (await res.json()) as FactorExposureResponse;
      if (!res.ok) {
        setError(json.error ?? "The factor-exposure X-ray could not be read.");
        return;
      }
      setData(json);
    } catch {
      setError("The factor-exposure X-ray could not be read — the local read failed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, [scoreKey, limit]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const r = data?.result;

  return (
    <SectionCard
      title="What is this list actually betting on? — the factor-exposure X-ray"
      subtitle="rankings can be silent sector and size bets: the tilts, the concentration (HHI), and the sector-neutral re-rank of the top list — the list itself never changes silently"
      className={className}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 text-12 text-term-faint">
        <ScanSearch className="h-4 w-4" aria-hidden="true" />
        <span title={data?.note ?? undefined}>
          {r && r.usable
            ? `top ${data?.limit} by ${data?.scoreKey} over ${data?.universeRows} screener row(s) · sector coverage ${(r.sectorTilt.coverage * 100).toFixed(0)}%`
            : "the X-ray over the screener's own cross-section"}
        </span>
      </div>
      {loading && <SkeletonRows rows={4} ariaLabel="Reading the factor exposures" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!loading && !error && (!r || !r.usable) && (
        <EmptyNote>
          {r?.insufficientReason ?? "The X-ray needs at least 10 rankable rows — a thinner list would decorate, not measure."}
        </EmptyNote>
      )}
      {!loading && !error && r && r.usable && (
        <div className="space-y-3">
          <div>
            <div className="mb-1 flex items-baseline justify-between">
              <span className="text-12 font-semibold text-term-subtle">Sector tilt</span>
              {r.sectorTilt.hhi !== null && (
                <span className="font-mono text-11 text-term-faint" title="Herfindahl concentration across the list's sectors (1.0 = one sector)">
                  HHI {r.sectorTilt.hhi.toFixed(2)}
                </span>
              )}
            </div>
            <div className="space-y-1">
              {r.sectorTilt.rows.slice(0, 6).map((s) => {
                const maxAbs = Math.max(0.05, ...r.sectorTilt.rows.map((x) => Math.abs(x.delta)));
                const w = (Math.abs(s.delta) / maxAbs) * 50;
                return (
                  <div key={s.sector} className="flex items-center gap-2">
                    <span className="w-28 shrink-0 truncate text-12 text-term-muted" title={s.sector}>{s.sector}</span>
                    <div className="relative h-3 flex-1 rounded-md bg-term-inset/60" aria-hidden>
                      <div className="absolute inset-y-0 left-1/2 w-px bg-term-border-strong" />
                      <div
                        className={cn("absolute inset-y-0.5 rounded-md", s.delta >= 0 ? "bg-teal-500/70 left-1/2" : "bg-rose-500/70 right-1/2")}
                        style={{ width: `${w}%` }}
                      />
                    </div>
                    <span className={cn("w-16 shrink-0 text-right font-mono text-11", s.delta > 0.001 ? "text-teal-700 dark:text-teal-300" : s.delta < -0.001 ? "text-rose-700 dark:text-rose-300" : "text-term-faint")}>
                      {s.delta >= 0 ? "+" : ""}{(s.delta * 100).toFixed(0)}pp
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {[
              { label: "Size tilt", t: r.sizeTilt },
              { label: "Momentum tilt", t: r.momentumTilt },
            ].map(({ label, t }) => (
              <div key={label} className="rounded-lg border border-term-border bg-term-surface p-3" title={t.reading ?? "the tilt abstained (coverage below the 60% floor — never a guess)"}>
                <span className="text-12 font-medium text-term-fg">{label}</span>
                <p className="mt-1 text-12 leading-snug text-term-faint">{t.reading ?? "abstained — coverage below the 60% floor, never a guess"}</p>
              </div>
            ))}
          </div>
          <div>
            <div className="mb-1 flex items-baseline justify-between">
              <span className="text-12 font-semibold text-term-subtle">The sector-neutral re-rank — what the list looks like inside sectors</span>
              <span className="font-mono text-11 text-term-faint" title="sectors that received real within-sector standard scores vs pass-through (< 3 names)">
                {r.neutralized.sectorsStandardized} std · {r.neutralized.sectorsPassthrough} pass-through
              </span>
            </div>
            <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
              <table className="w-full text-left">
                <thead className="bg-term-inset/40 text-12 text-term-faint">
                  <tr>
                    <th className="px-2 py-3 font-medium">#</th>
                    <th className="px-2 py-3 font-medium">Stock</th>
                    <th className="px-2 py-3 font-medium">Sector</th>
                    <th className="px-2 py-3 text-right font-medium" title="rank on the raw score">Raw</th>
                    <th className="px-2 py-3 text-right font-medium" title="rank on the within-sector standard score">Neutral</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-term-border/60">
                  {r.neutralized.top10.map((n) => (
                    <tr key={n.ticker} className="text-13">
                      <td className="px-2 py-3 font-mono text-12 text-term-faint">{n.neutralRank}</td>
                      <td className="px-2 py-3 font-mono text-12 font-semibold text-term-fg">{n.ticker}</td>
                      <td className="px-2 py-3 text-12 text-term-faint">{n.sector ?? "—"}</td>
                      <td className="px-2 py-3 text-right font-mono text-12 text-term-muted">{n.rawRank}</td>
                      <td className={cn("px-2 py-3 text-right font-mono text-12 font-semibold", n.neutralRank < n.rawRank ? "text-teal-700 dark:text-teal-300" : n.neutralRank > n.rawRank ? "text-amber-700 dark:text-amber-300" : "text-term-fg")}>
                        {n.neutralRank}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {r.neutralized.movers.length > 0 && (
              <p className="mt-1 text-12 text-term-faint">
                {r.neutralized.movers.length} name(s) moved ≥ 10 places under the neutral lens — largest:{" "}
                {r.neutralized.movers.slice(0, 3).map((m) => `${m.ticker} ${m.fromRank}→${m.toRank}`).join(" · ")}
              </p>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
}

interface DriftFeatureView {
  feature: string;
  n: number;
  psi: number | null;
  verdict: "STABLE" | "MODERATE" | "SEVERE" | "UNKNOWN";
  cusumDetected: boolean;
  cusumFirstIdx: number | null;
  note: string;
}

interface FeatureDriftResponse {
  features: DriftFeatureView[];
  rowsRead: number;
  skipped: string[];
  note: string;
  error?: string;
}

function verdictChip(v: DriftFeatureView["verdict"]): string {
  if (v === "STABLE") return "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
  if (v === "MODERATE") return "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300";
  if (v === "SEVERE") return "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300";
  return "border-term-border-strong bg-term-inset text-term-faint";
}

export function FeatureDriftCard({ className }: { className?: string }) {
  const [data, setData] = React.useState<FeatureDriftResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    fetch("/api/feature-drift")
      .then(async (res) => {
        const json = (await res.json()) as FeatureDriftResponse;
        if (!alive) return;
        if (!res.ok) {
          setError(json.error ?? "The drift monitors could not be read.");
          return;
        }
        setData(json);
      })
      .catch(() => {
        if (alive) setError("The drift monitors could not be read — the local read failed. Try again in a moment.");
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <SectionCard
      title="Input drift — did the drivers move before the outcomes noticed?"
      subtitle="PSI (population stability index) between the older and newer halves of each prediction driver's history + the CUSUM change detector — degradation alarms watched hit-rates only; this watches the INPUTS"
      className={className}
    >
      <div className="mb-2 flex items-center gap-2 text-12 text-term-faint">
        <Activity className="h-4 w-4" aria-hidden="true" />
        <span title={data?.note}>
          {data ? `${data.features.length} feature(s) over ${data.rowsRead} stored prediction(s)` : "the monitors over the stored prediction drivers"}
        </span>
      </div>
      {loading && <SkeletonRows rows={4} ariaLabel="Reading the drift monitors" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!loading && !error && data && data.features.length === 0 && (
        <EmptyNote>
          No driver has accumulated enough history yet ({16}+ stored values) — the monitors arm as the daily prediction pass matures. Status, not a bug.
          {data.skipped.length > 0 && ` Thin so far: ${data.skipped.join(", ")}.`}
        </EmptyNote>
      )}
      {!loading && !error && data && data.features.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-term-border bg-term-surface">
          <table className="w-full text-left">
            <thead className="bg-term-inset/40 text-12 text-term-faint">
              <tr>
                <th className="px-2 py-3 font-medium">Driver</th>
                <th className="px-2 py-3 text-right font-medium" title="finite observations behind the reading">n</th>
                <th className="px-2 py-3 text-right font-medium" title="population stability index — the old-half vs new-half distribution shift">PSI</th>
                <th className="px-2 py-3 font-medium" title="< 0.1 STABLE · 0.1–0.25 MODERATE · > 0.25 SEVERE">Verdict</th>
                <th className="px-2 py-3 font-medium" title="the CUSUM change detector over the standardized run (slack 0.5, threshold 4)">CUSUM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-term-border/60">
              {data.features.map((f) => (
                <tr key={f.feature} className="text-13 transition-colors hover:bg-term-inset/40" title={f.note}>
                  <td className="px-2 py-3 font-mono text-12 text-term-fg">{f.feature}</td>
                  <td className="px-2 py-3 text-right font-mono text-12 text-term-muted">{f.n}</td>
                  <td className="px-2 py-3 text-right font-mono text-12 text-term-fg">{f.psi !== null ? f.psi.toFixed(3) : "—"}</td>
                  <td className="px-2 py-3">
                    <Badge className={verdictChip(f.verdict)}>{f.verdict}</Badge>
                  </td>
                  <td className="px-2 py-3">
                    {f.cusumDetected ? (
                      <span className="rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1 font-mono text-11 text-rose-700 dark:text-rose-300" title={`the standardized run crossed the alarm at stored-call #${f.cusumFirstIdx}`}>
                        ALARM #{f.cusumFirstIdx}
                      </span>
                    ) : (
                      <span className="font-mono text-11 text-term-faint" title="no sustained shift accumulated past the threshold">quiet</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}
