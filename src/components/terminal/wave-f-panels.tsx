"use client";

import * as React from "react";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { PanelErrorNote as ErrorNote, PanelEmptyNote as EmptyNote } from "./panel-bits";
import { cn } from "@/lib/utils";
import { Layers3, Blend, ShieldAlert } from "lucide-react";

interface ScoringV2Response {
  scoreKey: string;
  limit: number;
  universeRows: number;
  sectorRelative: {
    usable: boolean;
    rowsRanked: number;
    rowsThinSector: number;
    sectors: number;
    note: string;
    rows: Array<{
      ticker: string;
      sector: string | null;
      sectorRelativeScore: number | null;
      sectorRows: number;
      status: string;
      percentiles: Record<string, number | null>;
    }>;
  };
  ensemble: {
    usable: boolean;
    equalWeightFloor: boolean;
    totalEvidenceN: number;
    weights: Array<{ member: string; weight: number; ic: number | null; n: number; status: string; note: string }>;
    rows: Array<{ ticker: string; ensembleScore: number | null; carried: Array<{ member: string; score: number; weight: number }> }>;
    note: string;
  };
  regimeConditional: {
    usable: boolean;
    multipliers: Array<{ family: string; regime: string; multiplier: number; ic: number | null; n: number; note: string }>;
    note: string;
  };
  crossSectional: {
    usable: boolean;
    rowsComplete: number;
    lambda: number;
    r2: number | null;
    loadings: Array<{ factor: string; beta: number; note: string }>;
    note: string;
  };
  pooledCalibration: Record<
    string,
    {
      usable: boolean;
      pairsUsed: number;
      pooledMeanPct: number | null;
      bands: Array<{ bandLow: number; n: number; expectedPct: number | null; note: string }>;
      note: string;
    }
  >;
  risk: {
    usable: boolean;
    rowsRead: number;
    rowsFlagged: number;
    legsAbstained: { volatility: number; beta: number; crowding: number; size: number };
    rows: Array<{
      ticker: string;
      sizeTier: string;
      sectorOverweightX: number | null;
      overlayScore: number | null;
      headlineScore: number | null;
      note: string;
      flags: Array<{ kind: string; reading: string; penaltyPct: number }>;
    }>;
    note: string;
  };
  note?: string;
  error?: string;
}

export function ScoringV2Card({ scoreKey = "compounder", limit = 50, className }: { scoreKey?: string; limit?: number; className?: string }) {
  const [data, setData] = React.useState<ScoringV2Response | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/scoring-v2?scoreKey=${encodeURIComponent(scoreKey)}&limit=${limit}`);
      const json = (await res.json()) as ScoringV2Response;
      if (!res.ok) {
        setError(json.error ?? "The scoring-v2 read could not be completed.");
        return;
      }
      setData(json);
    } catch {
      setError("The scoring-v2 read failed — the local read could not be completed. Try again in a moment.");
    } finally {
      setLoading(false);
    }
  }, [scoreKey, limit]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const f1 = data?.sectorRelative;
  const f2 = data?.ensemble;
  const f4 = data?.risk;

  const topSectorRel = React.useMemo(
    () =>
      (f1?.rows ?? [])
        .filter((r) => r.sectorRelativeScore != null && r.status === "ranked")
        .sort((a, b) => (b.sectorRelativeScore ?? 0) - (a.sectorRelativeScore ?? 0))
        .slice(0, 8),
    [f1],
  );
  const ensembleTop = React.useMemo(
    () => (f2?.rows ?? []).filter((r) => r.ensembleScore != null).sort((a, b) => (b.ensembleScore ?? 0) - (a.ensembleScore ?? 0)).slice(0, 8),
    [f2],
  );
  const flagged = React.useMemo(() => (f4?.rows ?? []).filter((r) => r.flags.length > 0).slice(0, 8), [f4]);

  return (
    <SectionCard
      title="Scoring v2 — the sector lens, the evidence-weighted blend, the risk overlay"
      subtitle="three new readings over the terminal's own cross-section: every stock re-scored against its own sector's percentile ladder; the score family blended by MEASURED predictive power (weights disclosed, never silent); and the per-stock risk flags priced as a disclosed −5 each, beside the headline score — the served rankings never change silently"
      className={className}
    >
      <div className="mb-2 flex flex-wrap items-center gap-2 text-12 text-term-faint">
        <Layers3 className="h-4 w-4" aria-hidden="true" />
        <span title={data?.note ?? undefined}>
          {f1?.usable
            ? `top ${data?.limit} by ${data?.scoreKey} over ${data?.universeRows} screener row(s) · ${f1.rowsRanked} ranked across ${f1.sectors} sector(s)`
            : "the three Wave F lenses over the screener's own cross-section"}
        </span>
      </div>
      {loading && <SkeletonRows rows={6} ariaLabel="Reading the scoring-v2 lenses" />}
      {error && <ErrorNote>{error}</ErrorNote>}
      {!loading && !error && (!f1 || !f1.usable) && (
        <EmptyNote>
          {f1?.note ?? "The sector-relative lens needs at least 10 rows with sector data — the cross-section fills as the universe and fundamentals land."}
        </EmptyNote>
      )}
      {!loading && !error && f1?.usable && (
        <div className="space-y-4">
          <div>
            <div className="mb-1 flex items-center gap-2">
              <Layers3 className="h-4 w-4 text-term-subtle" aria-hidden="true" />
              <span className="text-12 font-semibold text-term-subtle">
                The best of their kind — sector-relative percentile leaders
              </span>
            </div>
            <p className="mb-2 text-12 leading-relaxed text-term-faint" title={f1.note}>
              The same company judged against its own neighbourhood: within-sector percentile ranks on ROCE, growth, margins, balance sheet and valuation (the F1 ladder 25/25/20/20/10).
              {f1.rowsThinSector > 0 ? ` ${f1.rowsThinSector} row(s) in sectors under 3 names passed through unranked.` : ""}
            </p>
            {topSectorRel.length === 0 ? (
              <p className="text-12 text-term-faint">No ranked rows yet — the pillar inputs land with the fundamentals sweep.</p>
            ) : (
              <div className="overflow-x-auto scrollbar">
                <table className="w-full min-w-120 border-collapse text-13">
                  <thead>
                    <tr className="border-b border-term-border text-left text-11 uppercase tracking-wider text-term-faint">
                      <th className="py-1 pr-2 font-medium">Stock</th>
                      <th className="px-2 py-1 font-medium">Sector</th>
                      <th className="px-2 py-1 text-right font-medium" title="the sector-relative composite (0–100)">vs sector</th>
                      <th className="px-2 py-1 text-right font-medium" title="names in this stock's sector">names</th>
                    </tr>
                  </thead>
                  <tbody>
                    {topSectorRel.map((r) => (
                      <tr key={r.ticker} className="border-b border-term-border/40">
                        <td className="py-1 pr-2 font-mono font-semibold text-term-fg">{r.ticker}</td>
                        <td className="px-2 py-1 text-term-subtle">{r.sector ?? "—"}</td>
                        <td className="px-2 py-1 text-right font-mono tabular-nums font-semibold text-term-fg">{r.sectorRelativeScore ?? "—"}</td>
                        <td className="px-2 py-1 text-right font-mono tabular-nums text-term-subtle">{r.sectorRows}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <Blend className="h-4 w-4 text-term-subtle" aria-hidden="true" />
              <span className="text-12 font-semibold text-term-subtle">The evidence-weighted blend</span>
              {f2?.equalWeightFloor && (
                <Badge className="!text-11" title="total measured evidence below the 30-row floor — every member carries the same weight">
                  EQUAL-WEIGHT FLOOR
                </Badge>
              )}
            </div>
            <p className="mb-2 text-12 leading-relaxed text-term-faint" title={f2?.note}>
              II · BQ · Compounder · LTS · the sector-relative score — each member&apos;s weight earned by its MEASURED rank IC against realized 12-month returns
              {f2 ? ` (${f2.totalEvidenceN} total evidence rows)` : ""}; a member that ranks flat or backwards gets weight 0, named.
            </p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {(f2?.weights ?? []).map((w) => (
                <div
                  key={w.member}
                  className="rounded-md border border-term-border/60 bg-term-wash/5 px-2 py-2"
                  title={w.note}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-12 font-semibold text-term-fg">{w.member}</span>
                    <span className="font-mono text-12 tabular-nums text-term-fg">
                      ×{w.weight.toFixed(2)}
                    </span>
                  </div>
                  <div className="text-11 text-term-faint">
                    {w.ic == null ? "no measured IC yet" : `IC ${w.ic.toFixed(3)}`} · n={w.n}
                    {w.status === "zero-negative-ic" ? " · weighted OUT" : ""}
                  </div>
                </div>
              ))}
            </div>
            {ensembleTop.length > 0 && (
              <div className="mt-2 overflow-x-auto scrollbar">
                <table className="w-full min-w-105 border-collapse text-13">
                  <thead>
                    <tr className="border-b border-term-border text-left text-11 uppercase tracking-wider text-term-faint">
                      <th className="py-1 pr-2 font-medium">Stock</th>
                      <th className="px-2 py-1 text-right font-medium" title="the evidence-weighted ensemble score">ensemble</th>
                      <th className="px-2 py-1 font-medium" title="the members that actually carried this row">carried</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ensembleTop.map((r) => (
                      <tr key={r.ticker} className="border-b border-term-border/40">
                        <td className="py-1 pr-2 font-mono font-semibold text-term-fg">{r.ticker}</td>
                        <td className="px-2 py-1 text-right font-mono tabular-nums font-semibold text-term-fg">{r.ensembleScore ?? "—"}</td>
                        <td className="px-2 py-1 text-11 text-term-subtle">
                          {r.carried.map((c) => c.member).join(" · ")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div>
            <div className="mb-1 flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-term-subtle" aria-hidden="true" />
              <span className="text-12 font-semibold text-term-subtle">
                The risk overlay — what the headline score is silently betting on
              </span>
            </div>
            <p className="mb-2 text-12 leading-relaxed text-term-faint" title={f4?.note}>
              Sector crowding (≥2× the sector&apos;s universe share), size tier, volatility &gt;45% and beta &gt;1.4 each cost a disclosed −5 on the conservative overlay — the overlay sits BESIDE the headline score, never replaces it.
              {f4 && f4.legsAbstained.volatility + f4.legsAbstained.beta > 0
                ? ` Vol/beta legs abstain on ${f4.legsAbstained.volatility}/${f4.rowsRead} resp. ${f4.legsAbstained.beta}/${f4.rowsRead} rows (not enough stored closes yet — named, never guessed).`
                : ""}
            </p>
            {flagged.length === 0 ? (
              <p className="text-12 text-term-faint">
                No risk flags on this list&apos;s top {data?.limit ?? limit} — or the legs have not armed yet (vol/beta need ≥30 stored closes per name).
              </p>
            ) : (
              <div className="space-y-1">
                {flagged.map((r) => (
                  <div key={r.ticker} className="rounded-md border border-term-border/60 bg-term-wash/5 px-2 py-2" title={r.note}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-mono text-13 font-semibold text-term-fg">{r.ticker}</span>
                      <span className="font-mono text-12 tabular-nums text-term-subtle">
                        {r.headlineScore ?? "—"} → <span className="font-semibold text-term-fg">{r.overlayScore ?? "—"}</span>
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {r.flags.map((f, i) => (
                        <Badge
                          key={i}
                          className={cn("!text-11", f.kind === "CROWDED_SECTOR" && "!border-amber-500/40 !bg-amber-500/10 !text-amber-700 dark:!text-amber-300")}
                          title={f.reading}
                        >
                          {f.kind.replace(/_/g, " ")} −{f.penaltyPct}
                        </Badge>
                      ))}
                      <span className="text-11 text-term-faint">{r.sizeTier.toLowerCase()}-cap</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div>
            <div className="mb-1 flex items-center gap-2">
              <Blend className="h-4 w-4 text-term-subtle" aria-hidden="true" />
              <span className="text-12 font-semibold text-term-subtle">
                Wave G — the conditionings: regime-conditional weights · the cross-sectional factor model · the pooled calibration
              </span>
            </div>
            <p className="mb-2 text-12 leading-relaxed text-term-faint" title={data?.note}>
              {data?.regimeConditional?.usable
                ? "Momentum, valuation, technical and quality carry per-regime multipliers measured on regime-labelled outcome windows — ×1.000 wherever the ledger is silent."
                : "The regime-conditional multipliers all read ×1.000 (no per-regime evidence yet — the ledger fills as predictions mature inside labelled regimes)."}{" "}
              {data?.crossSectional?.usable
                ? `The ridge factor model (λ=${data.crossSectional.lambda}, R²=${data.crossSectional.r2 ?? "—"}) reads the cross-section's own payments per +1sd exposure.`
                : " The cross-sectional factor model abstains (the 40-row floor)."}{" "}
              {data?.pooledCalibration?.ii?.usable
                ? "The pooled isotonic calibration maps each score band to its measured 12-month outcome."
                : " The pooled calibration abstains (the 100-pair floor)."}
            </p>
            {data?.regimeConditional && data.regimeConditional.multipliers.some((m) => m.multiplier !== 1) && (
              <div className="mb-2 flex flex-wrap gap-2">
                {data.regimeConditional.multipliers
                  .filter((m) => m.multiplier !== 1)
                  .map((m) => (
                    <Badge key={`${m.family}-${m.regime}`} className="!text-11" title={m.note}>
                      {m.family} · {m.regime} ×{m.multiplier.toFixed(3)}
                    </Badge>
                  ))}
              </div>
            )}
            {data?.crossSectional?.usable && (
              <div className="mb-2 flex flex-wrap gap-2">
                {data.crossSectional.loadings.map((l) => (
                  <span
                    key={l.factor}
                    className="rounded-md border border-term-border/60 bg-term-wash/5 px-2 py-1 font-mono text-11 text-term-subtle"
                    title={l.note}
                  >
                    {l.factor} β={l.beta.toFixed(2)}
                  </span>
                ))}
              </div>
            )}
            {data?.pooledCalibration?.ii?.usable && (
              <div className="overflow-x-auto scrollbar">
                <table className="w-full min-w-120 border-collapse text-12">
                  <thead>
                    <tr className="border-b border-term-border text-left text-11 uppercase tracking-wider text-term-faint">
                      <th className="py-1 pr-2 font-medium">Score band</th>
                      {(["ii", "bq", "compounder"] as const).map((fam) => (
                        <th key={fam} className="px-2 py-1 text-right font-medium">
                          {fam === "ii" ? "II 12m %" : fam === "bq" ? "BQ 12m %" : "CMPD 12m %"}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.pooledCalibration.ii!.bands.map((b, i) => (
                      <tr key={b.bandLow} className="border-b border-term-border/40">
                        <td className="py-1 pr-2 font-mono text-term-subtle">{b.bandLow}–{b.bandLow + 9}</td>
                        {(["ii", "bq", "compounder"] as const).map((fam) => {
                          const band = data.pooledCalibration![fam]!.bands[i];
                          return (
                            <td key={fam} className="px-2 py-1 text-right font-mono tabular-nums text-term-fg" title={band?.note}>
                              {band?.expectedPct != null ? `${band.expectedPct > 0 ? "+" : ""}${band.expectedPct}%` : "—"}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </SectionCard>
  );
}
