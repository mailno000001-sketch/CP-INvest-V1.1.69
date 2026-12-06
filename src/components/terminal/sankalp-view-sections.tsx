"use client";

import * as React from "react";
import { SectionCard, Stat, TEAL_STAT, EMERALD_STAT, AMBER_STAT, ROSE_STAT } from "./ui-bits";
import { cn } from "@/lib/utils";
import { fmtPct } from "@/lib/format";
import { ChevronRight } from "lucide-react";
import type { GoalStateView, GoalProfileView, RegimeSnapshotView, SurvivalView, GlidePoint, BrainCardLineDto, BrainCardDto, ExitSignalItemDto, ExitSignalsDto, Regime3Dto, MetaEdgeDto } from "./sankalp-view-types";
import { fmtCr, exitBadgeCls, EXIT_LADDER_ORDER, REGIME3_WHY, REGIME3_BAR, REGIME3_CHIP } from "./sankalp-view-helpers";

function MeaningLine({ children }: { children: React.ReactNode }) {
  return <span className="mt-1 block border-t border-term-border/60 pt-1 text-11 italic leading-snug text-term-faint">{children}</span>;
}

export function TextField({ label, value, onChange, placeholder, hint }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; hint?: string }) {
  return (
    <label className="block">
      <span className="block text-13 font-medium text-term-faint">{label}</span>
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="mt-1 h-9 w-full rounded-md border border-input bg-term-bg px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      {hint && <span className="mt-1 block text-12 text-term-faint">{hint}</span>}
    </label>
  );
}

export function GlidePathChart({ points, corpusNow, yearsElapsed, targetCorpus }: { points: GlidePoint[]; corpusNow: number | null; yearsElapsed: number; targetCorpus: number }) {
  if (!points || points.length < 2) {
    return <div className="flex h-56 items-center justify-center text-13 text-term-subtle">The glide path needs a valid profile — no chart without honest inputs.</div>;
  }
  const W = 860;
  const H = 260;
  const PAD_L = 56;
  const PAD_R = 14;
  const PAD_T = 12;
  const PAD_B = 26;
  const maxYear = points[points.length - 1].year;
  const lo = Math.log(Math.max(1, Math.min(points[0].p10, points[0].invested) * 0.9));
  const hi = Math.log(Math.max(points[points.length - 1].p90, targetCorpus) * 1.05);
  const x = (year: number) => PAD_L + ((W - PAD_L - PAD_R) * year) / Math.max(1, maxYear);
  const y = (v: number) => {
    if (!Number.isFinite(v) || v <= 0) return H - PAD_B;
    const t = (Math.log(v) - lo) / Math.max(1e-9, hi - lo);
    return PAD_T + (H - PAD_T - PAD_B) * (1 - Math.min(1, Math.max(0, t)));
  };
  const medianPath = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.year).toFixed(1)},${y(p.p50).toFixed(1)}`).join(" ");
  const bandPath =
    points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.year).toFixed(1)},${y(p.p90).toFixed(1)}`).join(" ") +
    " " +
    [...points].reverse().map((p) => `L${x(p.year).toFixed(1)},${y(p.p10).toFixed(1)}`).join(" ") +
    " Z";
  const investedPath = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.year).toFixed(1)},${y(p.invested).toFixed(1)}`).join(" ");

  const gridVals: number[] = [];
  for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) {
    const v = Math.pow(10, e);
    if (Math.log(v) >= lo && Math.log(v) <= hi) gridVals.push(v);
  }
  const fmtAxis = (v: number) => (v >= 1e7 ? `₹${(v / 1e7).toFixed(0)}Cr` : v >= 1e5 ? `₹${(v / 1e5).toFixed(0)}L` : v >= 1000 ? `₹${(v / 1000).toFixed(0)}k` : `₹${v.toFixed(0)}`);

  return (
    <div className="overflow-x-auto">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full min-w-160" role="img" aria-label="Glide-path band chart: median corpus path with p10 to p90 bands on a log scale, the invested line and the target line">
        {gridVals.map((v) => (
          <g key={v}>
            <line x1={PAD_L} x2={W - PAD_R} y1={y(v)} y2={y(v)} className="stroke-term-border" strokeWidth={1} />
            <text x={PAD_L - 6} y={y(v) + 3.5} textAnchor="end" className="fill-term-faint text-10 font-mono">{fmtAxis(v)}</text>
          </g>
        ))}
        <path d={bandPath} className="fill-teal-500/10 stroke-none" />
        <path d={medianPath} fill="none" className="stroke-chart-1" strokeWidth={2} />
        <path d={investedPath} fill="none" className="stroke-term-faint" strokeWidth={1.5} strokeDasharray="5 4" />
        <line x1={PAD_L} x2={W - PAD_R} y1={y(targetCorpus)} y2={y(targetCorpus)} className="stroke-amber-500/70" strokeWidth={1.5} strokeDasharray="3 3" />
        <text x={W - PAD_R} y={y(targetCorpus) - 4} textAnchor="end" className="fill-amber-600 dark:fill-amber-400 text-10 font-mono">target {fmtCr(targetCorpus)}</text>
        {corpusNow !== null && corpusNow > 0 && yearsElapsed > 0 && yearsElapsed <= maxYear && (
          <g>
            <circle cx={x(yearsElapsed)} cy={y(corpusNow)} r={4.5} className="fill-teal-600 stroke-term-surface" strokeWidth={1.5} />
            <text x={x(yearsElapsed)} y={y(corpusNow) - 9} textAnchor="middle" className="fill-term-fg text-11 font-mono font-semibold">you are here</text>
          </g>
        )}
        {points.filter((p) => p.year % Math.max(1, Math.round(maxYear / 8)) === 0 || p.year === maxYear).map((p) => (
          <text key={p.year} x={x(p.year)} y={H - 8} textAnchor="middle" className="fill-term-faint text-10 font-mono">y{p.year}</text>
        ))}
      </svg>
    </div>
  );
}

export function BrainPanel() {
  const [card, setCard] = React.useState<BrainCardDto | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    setLoading(true);
    fetch("/api/brain", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: BrainCardDto) => { if (alive) setCard(d); })
      .catch(() => { if (alive) setCard(null); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  if (loading) {
    return <p className="text-13 text-term-subtle">Assembling this month's card from the terminal's own mathematics…</p>;
  }
  if (!card || card.error) {
    return (
      <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-13 text-term-muted" role="status">
        The Brain card is not available right now — every line stays unsaid rather than guessed.
      </p>
    );
  }
  const funds = card.lines.filter((l) => l.kind === "FUND");
  const stocks = card.lines.filter((l) => l.kind === "STOCK");
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-3">
        <div className="rounded-md border border-term-border bg-term-surface p-3">
          <p className="text-11 font-medium text-term-faint">This month&apos;s tranche (the PE rule applied)</p>
          <p className="mt-1 text-lg font-semibold text-term-fg">{card.trancheRs != null ? `₹${Math.round(card.trancheRs).toLocaleString("en-IN")}` : "—"}</p>
          <p className="text-11 text-term-faint">{card.trancheBand} · ×{card.trancheMultiplier.toFixed(2)}</p>
        </div>
        <div className="rounded-md border border-term-border bg-term-surface p-3">
          <p className="text-11 font-medium text-term-faint">The deployed blend</p>
          <p className="mt-1 text-lg font-semibold text-term-fg">{card.blendedCagrPct != null ? `${card.blendedCagrPct.toFixed(1)}%` : "—"}</p>
          <p className="text-11 text-term-faint">expected CAGR of the deployed corpus</p>
        </div>
        <div className="rounded-md border border-term-border bg-term-surface p-3">
          <p className="text-11 font-medium text-term-faint">The paper trail</p>
          <p className="mt-1 text-lg font-semibold text-term-fg">{card.trail.open + card.trail.graded} call(s)</p>
          <p className="text-11 text-term-faint">
            {card.trail.n12m > 0
              ? `avg 12m excess vs TRI ${card.trail.avgExcess12mPp != null ? (card.trail.avgExcess12mPp >= 0 ? "+" : "") + card.trail.avgExcess12mPp.toFixed(1) + "pp" : "—"} over ${card.trail.n12m} graded`
              : `${card.trail.open} open · ${card.trail.graded} graded`}
          </p>
        </div>
      </div>
      <p className="text-12 leading-relaxed text-term-faint">{card.trancheNote}</p>

      {funds.length > 0 && (
        <div>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h4 className="text-14 font-semibold text-term-fg">The mutual funds to buy</h4>
            <span className="text-12 text-term-faint">the CORE sleeve — the compounding machine · one scheme per family, direct-growth preferred</span>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {funds.map((l) => (
              <MoveLine key={`FUND-${l.symbol}`} l={l} />
            ))}
          </div>
        </div>
      )}

      {stocks.length > 0 && (
        <div>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h4 className="text-14 font-semibold text-term-fg">The stocks to buy</h4>
            <span className="text-12 text-term-faint">the SATELLITE sleeve — the higher-octane names, constitution-capped and sized by the optimizer</span>
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            {stocks.map((l) => (
              <MoveLine key={`STOCK-${l.symbol}`} l={l} />
            ))}
          </div>
        </div>
      )}

      {card.lines.length === 0 && (
        <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-13 text-term-muted">
          No candidate carries a usable surface yet — the Brain allocates nothing (fetch the universe + run the engines first; never a guessed weight).
        </p>
      )}

      {card.marketContext != null && card.marketContext.length > 0 && (
        <div className="rounded-md border border-term-border bg-term-surface p-3">
          <h4 className="mb-1 text-13 font-semibold text-term-fg">Market context — the fetched reads the card now consumes (notes, never scores)</h4>
          <ul className="space-y-1">
            {card.marketContext.map((n, i) => (
              <li key={i} className="font-mono text-11 text-term-subtle">{n}</li>
            ))}
          </ul>
        </div>
      )}
      {card.marketGate != null && (
        <div className="rounded-md border border-term-border bg-term-surface p-3">
          <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <h4 className="text-13 font-semibold text-term-fg">Market gate — the direction filter</h4>
            {card.marketGate.below200Dma != null && (
              <span
                className={cn(
                  "rounded-md border px-2 py-1 font-mono text-11 font-semibold",
                  card.marketGate.below200Dma
                    ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
                )}
              >
                {card.marketGate.below200Dma ? "NIFTY BELOW 200-DMA — setups withheld" : "NIFTY above 200-DMA — gate open"}
              </span>
            )}
            {card.marketGate.hmmState != null && (
              <span className="rounded-md border border-term-border bg-term-inset/40 px-2 py-1 font-mono text-11 text-term-subtle">
                HMM {card.marketGate.hmmState}
              </span>
            )}
            {card.marketGate.breadthZone != null && (
              <span className="rounded-md border border-term-border bg-term-inset/40 px-2 py-1 font-mono text-11 text-term-subtle">
                breadth {card.marketGate.breadthZone}
                {card.marketGate.breadthCompositePct != null ? ` ${card.marketGate.breadthCompositePct.toFixed(0)}/100` : ""}
              </span>
            )}
          </div>
          <p className="text-12 leading-relaxed text-term-muted">
            {card.marketGate.distTo200DmaPct != null
              ? `NIFTY 50 sits ${card.marketGate.distTo200DmaPct >= 0 ? "+" : ""}${card.marketGate.distTo200DmaPct.toFixed(1)}% ${card.marketGate.below200Dma ? "below" : "above"} its own 200-day average — the long-direction gate every swing setup is judged against. `
              : ""}
            The HMM regime and the breadth composite are context chips, not gates — they inform, the 200-DMA and the VIX zone decide.
          </p>
        </div>
      )}
      {card.swingHeat != null && card.swingHeat.candidatesCount > 0 && (
        <div className="rounded-md border border-term-border bg-term-surface p-3">
          <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
            <h4 className="text-13 font-semibold text-term-fg">Portfolio heat — the sleeve&apos;s concurrent-risk budget</h4>
            {card.swingHeat.trimmed && (
              <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-11 font-semibold text-amber-700 dark:text-amber-300">
                TRIMMED to {card.swingHeat.publishedCount}
              </span>
            )}
            <span className="font-mono text-11 text-term-faint">
              effective {card.swingHeat.effectiveHeatPct != null ? `${card.swingHeat.effectiveHeatPct.toFixed(2)}%` : "—"} of {card.swingHeat.capPct}% budget
              {card.swingHeat.avgPairwiseRho != null ? ` · ρ̄ ${card.swingHeat.avgPairwiseRho.toFixed(2)}` : ""}
            </span>
          </div>
          <p className="text-12 leading-relaxed text-term-muted">
            {card.swingHeat.publishedCount} of {card.swingHeat.candidatesCount} candidate setup(s) fit the {card.swingHeat.capPct}%
            concurrent-risk budget — measured on the candidates&apos; OWN recent returns (pairwise Spearman ρ̄).
            Independent names genuinely diversify (√n scaling); a correlated cluster counts as the one bet it mathematically is.
            The per-trade 1% risk is never touched — the cap trims the count, in rank order.
          </p>
        </div>
      )}
      {card.sectorRotation != null && (
        <div className="rounded-md border border-term-border bg-term-surface p-3">
          <div className="mb-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h4 className="text-13 font-semibold text-term-fg">Sector rotation vs the NIFTY 50</h4>
            <span className="text-11 text-term-faint">
              1m/3m relative strength (growth ratios, &gt;1 = the sector outperformed the window)
              {card.sectorRotation.asOfKey != null ? ` · benchmark as of ${card.sectorRotation.asOfKey}` : ""}
              {card.sectorRotation.niftyReturn3mPct != null
                ? ` · NIFTY ${(card.sectorRotation.niftyReturn1mPct ?? 0) >= 0 ? "+" : ""}${(card.sectorRotation.niftyReturn1mPct ?? 0).toFixed(1)}%/1m, ${card.sectorRotation.niftyReturn3mPct >= 0 ? "+" : ""}${card.sectorRotation.niftyReturn3mPct.toFixed(1)}%/3m`
                : ""}
            </span>
          </div>
          {card.sectorRotation.reads.length === 0 ? (
            <p className="text-12 leading-relaxed text-term-faint">
              No stored sector rows on this build — the strip stays empty rather than guess a ratio ({card.sectorRotation.note})
            </p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <p className="text-11 font-medium text-term-faint">Strongest (3m RS, best first)</p>
                <ul className="mt-1 space-y-1">
                  {card.sectorRotation.top3.map((s) => (
                    <li key={`strip-top-${s.indexKey}`} className="flex items-baseline justify-between gap-2 font-mono text-12">
                      <span className="truncate text-term-fg">{s.label}</span>
                      <span className="shrink-0 text-emerald-700 dark:text-emerald-300">
                        1m {s.rs1m != null ? `${s.rs1m.toFixed(2)}×` : "—"} · 3m {s.rs3m != null ? `${s.rs3m.toFixed(2)}×` : "—"}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="text-11 font-medium text-term-faint">Weakest (worst first)</p>
                <ul className="mt-1 space-y-1">
                  {card.sectorRotation.bottom3.map((s) => (
                    <li key={`strip-bottom-${s.indexKey}`} className="flex items-baseline justify-between gap-2 font-mono text-12">
                      <span className="truncate text-term-fg">{s.label}</span>
                      <span className="shrink-0 text-rose-700 dark:text-rose-300">
                        1m {s.rs1m != null ? `${s.rs1m.toFixed(2)}×` : "—"} · 3m {s.rs3m != null ? `${s.rs3m.toFixed(2)}×` : "—"}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          <p className="mt-2 text-11 leading-snug text-term-faint">{card.sectorRotation.note}</p>
        </div>
      )}
      {card.swingBoard.length > 0 && (
        <div>
          <div className="mb-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
            <h4 className="text-14 font-semibold text-term-fg">The short-term trades — the swing board</h4>
            <span className="text-12 text-term-faint">optional · capped at 10% of the corpus · every trade carries its exit BEFORE entry</span>
          </div>
          <div className="overflow-x-auto rounded-md border border-term-border">
            <table className="w-full min-w-190 text-12">
              <thead className="bg-term-inset text-term-faint">
                <tr>
                  <th className="p-2 text-left font-medium">Name</th>
                  <th className="p-2 text-left font-medium">The setup</th>
                  <th className="p-2 text-left font-medium">Weekly (30/40wk)</th>
                  <th className="p-2 text-right font-medium">Buy in the band ₹</th>
                  <th className="p-2 text-right font-medium">Sell at stop ₹</th>
                  <th className="p-2 text-right font-medium">Sell at target ₹</th>
                </tr>
              </thead>
              <tbody>
                {card.swingBoard.map((s) => (
                  <tr key={s.symbol} className="border-t border-term-border align-top hover:bg-term-inset/40">
                    <td className="p-2">
                      <span className="font-medium text-term-fg">{s.symbol}</span>
                      <span className="block text-11 text-term-faint">trend {s.trend} · RSI {s.rsi14 != null ? s.rsi14.toFixed(0) : "—"} · quality {s.quality}</span>
                    </td>
                    <td className="p-2 text-term-muted">
                      {s.setup}
                      {s.notes[0] ? <span className="block text-11 leading-snug text-term-faint">{s.notes[0]}</span> : null}
                      {s.notes.length > 1 ? (
                        <ul className="mt-1 max-h-24 space-y-1 overflow-y-auto text-11 leading-snug text-term-faint">
                          {s.notes.slice(1).map((n, i) => (
                            <li key={`${s.symbol}-note-${i}`}>· {n}</li>
                          ))}
                        </ul>
                      ) : null}
                    </td>
                    <td className="p-2 text-left align-top">
                      <span
                        className={
                          s.weeklyConfluence?.label.includes("BULLISH")
                            ? "font-medium text-emerald-700 dark:text-emerald-300"
                            : s.weeklyConfluence?.label.includes("BEARISH")
                              ? "font-medium text-rose-700 dark:text-rose-300"
                              : "text-term-faint"
                        }
                        title={s.weeklyConfluence?.note ?? "the weekly confluence column abstains on this row"}
                      >
                        {s.weeklyConfluence?.label ?? "— weekly n/a"}
                      </span>
                    </td>
                    <td className="p-2 text-right font-mono font-semibold text-teal-700 dark:text-teal-300">
                      {s.entryLow != null && s.entryHigh != null ? `${s.entryLow.toFixed(0)}–${s.entryHigh.toFixed(0)}` : "—"}
                    </td>
                    <td className="p-2 text-right font-mono text-rose-700 dark:text-rose-300">{s.stop != null ? s.stop.toFixed(0) : "—"}</td>
                    <td className="p-2 text-right font-mono text-emerald-700 dark:text-emerald-300">{s.target != null ? s.target.toFixed(0) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-1 text-11 leading-relaxed text-term-faint">
            The contract: buy inside the band (±0.5×ATR at support), then sell the moment the stop breaks (−2×ATR) or the target hits (+2R) — whichever comes first. A setup is a reading, not an order (Rule 9).
          </p>
        </div>
      )}
      {card.swingBoard.length === 0 && (
        <p className="text-12 text-term-subtle">No swing setups this month — the sleeve stays in cash (the discipline IS the edge).</p>
      )}

      {card.gaps.length > 0 && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
          <p className="text-12 font-semibold text-amber-700 dark:text-amber-300">The honest gaps (named, never hidden)</p>
          <ul className="mt-1 space-y-1">
            {card.gaps.map((g) => (<li key={g} className="text-11 leading-snug text-amber-800/80 dark:text-amber-200/80">· {g}</li>))}
          </ul>
        </div>
      )}
      {card.refused.length > 0 && (
        <p className="text-11 text-term-faint">Refused this month: {card.refused.map((r) => `${r.symbol} (${r.why})`).join(" · ")}</p>
      )}
      <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-12 leading-relaxed text-term-muted">{card.note}</p>
    </div>
  );
}

export function Collapse({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-lg border border-term-border bg-term-surface shadow-xs">
      <summary className="flex cursor-pointer select-none list-none items-baseline gap-3 p-4 sm:p-5 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-term-faint transition-transform duration-150 group-open:rotate-90" aria-hidden />
        <span className="text-14 font-semibold text-term-fg">{title}</span>
        {subtitle ? <span className="hidden text-12 text-term-subtle sm:inline">{subtitle}</span> : null}
      </summary>
      <div className="space-y-4 border-t border-term-border px-3 pb-4 pt-3 sm:px-4">{children}</div>
    </details>
  );
}

function MoveLine({ l }: { l: BrainCardLineDto }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="rounded-md border border-term-border bg-term-surface p-3 transition-colors hover:border-teal-500/50">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-13 font-semibold text-term-fg" title={l.name}>{l.name}</p>
          <p className="text-11 text-term-faint">{l.sleeve.toLowerCase()} sleeve · {l.weightPct.toFixed(0)}% of this month&apos;s tranche</p>
        </div>
        <div className="shrink-0 text-right">
          <p className="font-mono text-15 font-bold text-teal-700 dark:text-teal-300">{l.amountRs != null ? `₹${l.amountRs.toLocaleString("en-IN")}` : "—"}</p>
          <p className="text-10 text-term-faint">this month</p>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-0.5 text-12 text-term-muted">
        <span>
          expected <span className="font-mono font-semibold text-term-fg">{l.expectedCagrPct != null ? `${l.expectedCagrPct.toFixed(1)}%` : "—"}</span>/yr
        </span>
        {l.intervalLowPct != null && l.intervalHighPct != null ? <span>range {l.intervalLowPct.toFixed(0)}–{l.intervalHighPct.toFixed(0)}%</span> : null}
      </div>
      <button type="button" onClick={() => setOpen((v) => !v)} className="mt-2 text-left text-11 text-term-subtle underline decoration-dotted transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {open ? "hide the reasoning" : "why this one?"}
      </button>
      {open ? (
        <p className="mt-1 rounded-md bg-term-inset px-2 py-2 text-11 leading-relaxed text-term-faint">
          {l.surfaceNote}
          {l.optimizerNotes.length ? ` · ${l.optimizerNotes.join(" · ")}` : ""}
        </p>
      ) : null}
    </div>
  );
}

function ExitSignalRow({ it }: { it: ExitSignalItemDto }) {
  const [open, setOpen] = React.useState(false);
  return (
    <div className="rounded-md border border-term-border bg-term-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-13 font-semibold text-term-fg">{it.ticker}</span>
        <span className="min-w-0 flex-1 truncate text-12 text-term-muted" title={it.name}>{it.name}</span>
        <span className={cn("rounded-md border px-2 py-1 text-11 font-semibold", exitBadgeCls(it.signal))}>{it.signal}</span>
        <span className="text-11 text-term-faint">{it.conviction.toLowerCase()} conviction{it.holdHorizonMonths != null ? ` · hold ${it.holdHorizonMonths}m` : ""}</span>
      </div>
      <p className="mt-1 text-13 leading-relaxed text-term-fg">{it.plainEnglish}</p>
      {it.reasons.length > 0 ? (
        <>
          <button type="button" onClick={() => setOpen((v) => !v)} className="mt-1 text-left text-11 text-term-subtle underline decoration-dotted transition-colors hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            {open ? "hide the evidence" : "the evidence"}
          </button>
          {open ? (
            <ul className="mt-1 space-y-1">
              {it.reasons.map((r, i) => (
                <li key={i} className="text-11 leading-snug text-term-faint">· {r}</li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

export function ExitSignalsPanel() {
  const [data, setData] = React.useState<ExitSignalsDto | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    fetch("/api/exit-signals", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: ExitSignalsDto) => {
        if (alive) setData(d);
      })
      .catch(() => {
        if (alive) setData(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (loading) {
    return <p className="text-13 text-term-subtle">Reading every holding through the exit-signal engine (prediction + technicals + valuation + alerts)…</p>;
  }
  if (!data || data.error) {
    return (
      <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-13 text-term-muted" role="status">
        The sell-side reading is not available right now — every verdict stays unsaid rather than guessed.
      </p>
    );
  }

  const byLadder = (a: ExitSignalItemDto, b: ExitSignalItemDto) => (EXIT_LADDER_ORDER[a.signal] ?? 4) - (EXIT_LADDER_ORDER[b.signal] ?? 4);
  const holdings = data.items.filter((i) => i.kind === "HOLDING").sort(byLadder);
  const watch = data.items.filter((i) => i.kind === "WATCHLIST").sort(byLadder);

  if (data.items.length === 0) {
    return (
      <div className="space-y-2">
        <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-13 text-term-muted">
          No holdings and no watchlist stocks recorded — the sell side has nothing to read yet. Holdings are added in the Portfolio view; stocks join the watchlist from the Screener.
        </p>
        <p className="text-11 leading-relaxed text-term-faint">{data.disclaimer}</p>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-11">
        {(["EXIT REVIEW", "REVIEW SOON", "HOLD", "HOLD & ACCUMULATE"] as const).map((s) =>
          data.counts.bySignal[s] ? (
            <span key={s} className={cn("rounded-md border px-2 py-1 font-mono font-semibold", exitBadgeCls(s))}>
              {s} × {data.counts.bySignal[s]}
            </span>
          ) : null,
        )}
      </div>

      {holdings.length > 0 ? (
        <div className="space-y-2">
          <p className="text-12 font-semibold text-term-subtle">Your holdings ({holdings.length}) — most urgent first</p>
          {holdings.map((it, i) => (
            <ExitSignalRow key={`H-${it.ticker}-${i}`} it={it} />
          ))}
        </div>
      ) : (
        <p className="text-13 text-term-muted">No stock holdings recorded — the buy side above IS the portfolio being built.</p>
      )}

      {watch.length > 0 ? (
        <div className="space-y-2">
          <p className="text-12 font-semibold text-term-subtle">The watchlist ({watch.length}) — same engine, no thesis reviews yet</p>
          {watch.map((it, i) => (
            <ExitSignalRow key={`W-${it.ticker}-${i}`} it={it} />
          ))}
        </div>
      ) : null}

      <p className="rounded-md border border-term-border bg-term-inset px-3 py-2 text-12 leading-relaxed text-term-muted">{data.disclaimer}</p>
    </div>
  );
}

function Regime3Strip() {
  const [data, setData] = React.useState<Regime3Dto | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    fetch("/api/regime-3state", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: Regime3Dto) => {
        if (alive) setData(d);
      })
      .catch(() => {
        if (alive) setData(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (loading) {
    return <p className="text-13 text-term-muted">Fitting the bull / sideways / bear model on the stored NIFTY 50 closes…</p>;
  }
  if (!data || !data.ok || !data.states || !data.currentStateProbs) {
    return (
      <p className="text-13 leading-relaxed text-term-muted" role="status">
        {data?.note ?? "The three-state read is not available right now — it stays unsaid rather than guessed."}
      </p>
    );
  }

  const probs = data.currentStateProbs;
  const meta = data.meta;
  return (
    <div className="mt-3 rounded-md border border-term-border bg-term-inset/40 p-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <span className="text-12 font-semibold text-term-subtle">The three-state read — bull / SIDEWAYS / bear</span>
        {data.currentState ? (
          <span
            className={cn("rounded-md border px-2 py-1 font-mono text-11 font-semibold", REGIME3_CHIP[data.currentState])}
            title="The model's most-likely state at the LAST stored close (the forward filter's argmax — a reading, not a forecast)."
          >
            now: {data.currentState}
          </span>
        ) : null}
      </div>

      <div
        className="flex h-3 w-full overflow-hidden rounded-md border border-term-border-strong bg-term-surface"
        title="Share of the stored window each state occupied (the model's average state probability — the middle state is what a 2-state world cannot see)."
      >
        {data.states.map((s) => (
          <div
            key={s.label}
            className={REGIME3_BAR[s.label]}
            style={{ width: `${Math.max(0, Math.min(100, s.sharePct ?? 0))}%` }}
            title={`${s.label}: ${s.sharePct !== null ? `${s.sharePct.toFixed(1)}%` : "—"} of the window`}
          />
        ))}
      </div>

      <div className="mt-2 space-y-1">
        {data.states.map((s) => {
          const now = data.currentState === s.label;
          return (
            <div
              key={s.label}
              className={cn(
                "flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 rounded-md px-2 py-1 text-13",
                now ? "border border-term-border-strong bg-term-surface font-medium" : "border border-transparent",
              )}
            >
              <span className="w-19 shrink-0 font-mono text-12 font-semibold uppercase" title={REGIME3_WHY[s.label]}>
                {s.label}
              </span>
              {now ? (
                <span className="text-11 font-semibold text-term-faint" title="The forward filter's call at the last stored close.">
                  ← current
                </span>
              ) : null}
              <span className="font-mono text-term-fg" title="The state's own annualized mean daily return (daily mean × 252) — three states, three means, never one blended number.">
                {s.meanAnnualizedPct !== null ? `${s.meanAnnualizedPct >= 0 ? "+" : ""}${s.meanAnnualizedPct.toFixed(1)}%/yr` : "—"} mean
              </span>
              <span className="font-mono text-term-muted" title="The state's own annualized volatility (daily σ × √252) — the number that decides position size inside the state.">
                ± {s.volAnnualizedPct !== null ? s.volAnnualizedPct.toFixed(1) : "—"}%/yr vol
              </span>
              <span className="font-mono text-term-muted" title="Share of the stored window the model assigns to this state.">
                {s.sharePct !== null ? s.sharePct.toFixed(1) : "—"}% of days
              </span>
            </div>
          );
        })}
      </div>

      <p className="mt-2 text-13 leading-relaxed text-term-subtle">
        Current state: <span className={cn("rounded-md border px-2 py-1 font-semibold", data.currentState ? REGIME3_CHIP[data.currentState] : "border-term-border-strong bg-term-inset text-term-muted")}>{data.currentState ?? "—"}</span>{" "}
        · P(bull|sideways|bear) today: <span className="font-mono text-term-fg">{probs.map((p) => `${p.toFixed(0)}%`).join(" / ")}</span>
        {meta ? (
          <>
            {" "}· <span className="font-mono">{meta.nCloses.toLocaleString("en-IN")}</span> closes
            {meta.firstDateKey && meta.lastDateKey ? (
              <>
                {" "}· <span className="font-mono">{meta.firstDateKey} → {meta.lastDateKey}</span>
              </>
            ) : null}
          </>
        ) : null}
        {" "}· {data.converged ? `EM converged in ${data.iterations ?? 0} iteration${data.iterations === 1 ? "" : "s"}` : `stopped after ${data.iterations ?? 0} iteration${data.iterations === 1 ? "" : "s"} (see the note)`}
      </p>
      {data.note ? (
        <p className="mt-1 text-12 leading-relaxed text-term-faint" title="The engine's own honesty channel — the fit, the floor, the dropped entries.">
          {data.note}
        </p>
      ) : null}
      {data.routeNote ? <p className="mt-1 text-11 leading-relaxed text-term-faint">{data.routeNote}</p> : null}
    </div>
  );
}

export function MetaEdgeStrip() {
  const [data, setData] = React.useState<MetaEdgeDto | null>(null);
  const [loading, setLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    fetch("/api/meta-edge", { cache: "no-store" })
      .then((r) => r.json())
      .then((d: MetaEdgeDto) => {
        if (alive) setData(d);
      })
      .catch(() => {
        if (alive) setData(null);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  if (loading) {
    return <p className="text-13 text-term-muted">Grading the machine&apos;s own matured 12-month record…</p>;
  }
  if (!data || !data.ok || !data.edge || !data.pwin) {
    return (
      <p className="text-13 leading-relaxed text-term-muted" role="status">
        {data?.note ?? "The measured edge is not available right now — it stays unsaid rather than guessed."}
      </p>
    );
  }

  const { edge, pwin, goal } = data;
  return (
    <div className="rounded-md border border-term-border bg-term-inset/40 p-3">
      <div className="mb-2 flex flex-wrap items-baseline gap-2">
        <span className="text-12 font-semibold text-term-subtle">The measured edge — what the machine&apos;s own graded record says</span>
      </div>
      <div className="space-y-1">
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 rounded-md px-2 py-1 text-13">
          <span
            className="w-19 shrink-0 font-mono text-12 font-semibold uppercase"
            title="The machine's measured excess: of its matured predicted-up 12-month calls, the average realized return minus the average benchmark move over the same windows."
          >
            edge
          </span>
          <span
            className={cn("font-mono font-semibold", edge.edgePct >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}
            title="Positive means the calls the machine actually made beat the index it grades itself against; negative means they lagged. One measurement of the past, never a promise about the future."
          >
            {fmtPct(edge.edgePct, 1, true)}/yr
          </span>
          <span className="font-mono text-term-muted" title="The two means behind the edge: the called names' average realized 12-month return, and the benchmark's average move over the same windows.">
            names {fmtPct(edge.meanRealizedPct, 1, true)} · benchmark {fmtPct(edge.meanBenchmarkPct, 1, true)}
          </span>
          <span className="font-mono text-term-muted" title="n = the matured calls behind the reading; window = the horizon each call is graded over, and the yardstick (12 months, vs the NIFTYBEES benchmark the ledger itself uses).">
            n = {edge.n} · window {edge.window}
          </span>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 rounded-md px-2 py-1 text-13">
          <span
            className="w-19 shrink-0 font-mono text-12 font-semibold uppercase"
            title="Of those same calls, the share that beat the benchmark over their 12-month windows — the ledger's own primary (excess) hit-rate convention."
          >
            P(win)
          </span>
          <span className="font-mono font-semibold text-term-fg" title="The share of the machine's matured predicted-up calls that beat the benchmark — its own graded win rate.">
            {pwin.hitRatePct.toFixed(1)}%
          </span>
          <span className="font-mono text-term-muted" title="The Wilson score 95% band — the honest range for the true win rate given the sample size; a small ledger means a wide band, and that is the truth, not a flaw.">
            95% band {pwin.wilsonLowPct.toFixed(1)}–{pwin.wilsonHighPct.toFixed(1)}%
          </span>
          <span className="font-mono text-term-muted" title="The same evidence count as the edge row — every reading here rides the same graded calls.">
            n = {pwin.n}
          </span>
        </div>
      </div>

      {goal ? (
        <p className="mt-2 px-2 text-13 leading-relaxed text-term-muted" title="Plain English: the profile's assumed growth pace, re-aimed by HALF the measured edge (one edge estimate over a short ledger is evidence, not gospel — the plan moves half the distance toward the measured number, never the whole way) and kept inside the defensible 5–30%/yr band, then compounded through the goal-math kernel over the whole program — the start capital plus the monthly SIP with its annual step-up — at the profile's own horizon. A sensitivity reading, never advice.">
          Goal sensitivity: at the measured-informed pace of <span className="font-mono font-semibold text-term-fg">{goal.measuredInformedPct.toFixed(1)}%/yr</span> the program
          reaches <span className="font-mono font-semibold text-term-fg">₹{goal.corpusAtMeasuredCr.toFixed(1)} Cr</span> —{" "}
          <span className={cn("font-mono font-semibold", goal.deltaCr >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
            {Math.abs(goal.deltaCr).toFixed(1)} Cr {goal.deltaCr >= 0 ? "above" : "below"}
          </span>{" "}
          the assumed line ({goal.assumedCagrPct}%/yr → ₹{goal.corpusAtAssumedCr.toFixed(1)} Cr).
        </p>
      ) : (
        <p className="mt-2 px-2 text-12 leading-relaxed text-term-faint">The goal sensitivity line stays unsaid — the goal profile was not readable (the note below names why).</p>
      )}

      {data.note ? (
        <p className="mt-1 text-12 leading-relaxed text-term-faint" title="The route's own honesty channel — the read, the floors, the pairwise exclusions.">
          {data.note}
        </p>
      ) : null}
    </div>
  );
}

export function SankalpQuickStrip({ g, p }: { g: GoalStateView; p: GoalProfileView }) {
  return (
      <SectionCard
        num={null}
        title="The 30-second Sankalp"
        subtitle="the whole state of the vow in one strip — where you are, what pace the goal needs now, the honest odds, the next milestone, and what the machine expects"
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Stat
            label="Where am I?"
            value={g.valuation.corpus != null ? fmtCr(g.valuation.corpus) : "—"}
            sub={
              <>
                {`${fmtCr(p.targetCorpus)} target · ${g.phaseLabel}`}
                <MeaningLine>this is everything you own today; the journey to the target starts from this exact number</MeaningLine>
              </>
            }
            tone={TEAL_STAT}
          />
          <Stat
            label="Pace needed NOW"
            value={g.requiredCagrNowPct !== null ? `${g.requiredCagrNowPct.toFixed(2)}%/yr` : "—"}
            sub={
              <>
                {`assumption ${p.assumedCagrPct}%/yr${g.xirrOverallPct !== null ? ` · measured XIRR ${g.xirrOverallPct.toFixed(1)}%` : ""}`}
                <MeaningLine>your money must grow at this speed every year from here to reach the goal on time — lower is easier</MeaningLine>
              </>
            }
            tone={g.requiredCagrNowPct !== null && g.requiredCagrNowPct > p.assumedCagrPct + 5 ? ROSE_STAT : AMBER_STAT}
          />
          <Stat
            label="Will I make it? (P(goal))"
            value={g.pGoalPrimaryPct !== null ? `${g.pGoalPrimaryPct.toFixed(1)}%` : "—"}
            sub={
              <>
                {g.pGoalPrimaryBasis === "REGIME_WALK"
                  ? `sequence-risk regime walk (the headline basis)${g.truthPack.errorBars.usable && g.truthPack.errorBars.pPessimisticPct !== null ? ` · static formula ${g.pGoalPct !== null ? g.pGoalPct.toFixed(1) : "—"}%` : ""}`
                  : "static lognormal — the walk abstained (named, never hidden)"}
                <MeaningLine>{g.pGoalPrimaryNote}</MeaningLine>
              </>
            }
            tone={EMERALD_STAT}
          />
          <Stat
            label="Next milestone"
            value={g.rungs.find((r) => r.medianYearsToRung !== null) ? `${fmtCr(g.rungs.find((r) => r.medianYearsToRung !== null)!.amount)}` : "—"}
            sub={
              <>
                {g.rungs.find((r) => r.medianYearsToRung !== null) ? `${g.rungs.find((r) => r.medianYearsToRung !== null)!.medianYearsToRung!.toFixed(1)}y away on the median path${g.yearsToRung1AtXirr !== null ? ` · ${g.yearsToRung1AtXirr.toFixed(1)}y at the current XIRR` : ""}` : "—"}
                <MeaningLine>the next checkpoint on the ladder — watching one rung at a time keeps a {p.horizonYears}-year vow sane</MeaningLine>
              </>
            }
            tone={TEAL_STAT}
          />
          <Stat
            label="The machine's own pace"
            value={g.truthPack.engineExpected?.blendedPct != null ? `${g.truthPack.engineExpected.blendedPct.toFixed(1)}%/yr` : "—"}
            sub={
              <>
                {g.truthPack.engineExpected?.divergencePp != null ? `${g.truthPack.engineExpected.divergencePp > 0 ? "+" : ""}${g.truthPack.engineExpected.divergencePp.toFixed(1)}pp vs the assumption${Math.abs(g.truthPack.engineExpected.divergencePp) > 5 ? " — reconcile" : ""}` : "fills as the stored calls mature"}
                <MeaningLine>what the engines expect your actual holdings to earn — when this disagrees with the assumption, trust the disagreement and re-check</MeaningLine>
              </>
            }
            tone={g.truthPack.engineExpected?.divergencePp != null && Math.abs(g.truthPack.engineExpected.divergencePp) > 5 ? ROSE_STAT : AMBER_STAT}
          />
        </div>
        {g.glidePath.length > 1 && (
          <div className="mt-3">
            <GlidePathChart points={g.glidePath} corpusNow={g.valuation.corpus} yearsElapsed={g.yearsElapsed} targetCorpus={p.targetCorpus} />
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <p className="text-12 leading-snug text-term-faint">
            {g.pGoalPrimaryBasis === "REGIME_WALK"
              ? `Basis of the headline: the 3-state bull/sideways/bear walk leads — sequence risk (the ORDER the regimes arrive in, not just the average) is what decides multi-decade programs; the static average-pace formula says ${g.pGoalPct !== null ? g.pGoalPct.toFixed(1) : "—"}% and stays as the named smoother.`
              : "The static lognormal formula leads while the regime walk abstains (degenerate program inputs — the walk never fabricates; named, never hidden)."}
          </p>
        </div>
      </SectionCard>
  );
}

export function MarketRegimeSection({ regime, regimeLoading }: { regime: RegimeSnapshotView | null; regimeLoading: boolean }) {
  return (
      <Collapse title="Market regime & this month's deployment plan" subtitle="Bazar sthiti — the multi-asset regime, the staggered tranches, the seasonality strip">
        <SectionCard
        num={null}
        title="Bazar sthiti — the market regime & the deployment plan"
        subtitle="Sankalp Wave 3 · the multi-asset regime v2 (flows + G-sec + macro + VIX + breadth + delivery) · advisory-only"
      >
        {regimeLoading ? (
          <p className="animate-pulse text-13 text-term-muted">Reading the stored market legs…</p>
        ) : !regime ? (
          <p className="text-13 leading-relaxed text-term-muted">
            The regime snapshot is not readable right now — every leg below stays unsaid rather than guessed.
          </p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <Stat
                label="Regime tilt (v2)"
                value={regime.regime ? `${regime.regime.regimeTiltPct >= 0 ? "+" : ""}${regime.regime.regimeTiltPct.toFixed(2)}%/yr` : "—"}
                sub={regime.regime ? "flows + G-sec + macro + VIX + breadth + delivery, clamped ±3" : "no flows/G-sec stored yet — run FETCH ALL"}
                tone={regime.regime ? (regime.regime.regimeTiltPct >= 0.5 ? EMERALD_STAT : regime.regime.regimeTiltPct <= -0.5 ? ROSE_STAT : TEAL_STAT) : undefined}
              />
              <Stat
                label="India VIX"
                value={regime.vix.latestPct !== null ? `${regime.vix.latestPct.toFixed(2)}` : "—"}
                sub={regime.vix.zone ? `${regime.vix.percentilePct?.toFixed(0)}th pct · ${regime.vix.zone}` : regime.vix.note.slice(0, 60)}
                tone={regime.vix.zone === "PANIC" ? ROSE_STAT : regime.vix.zone === "ELEVATED" ? AMBER_STAT : undefined}
              />
              <Stat
                label="Market breadth"
                value={regime.breadth ? `${regime.breadth.compositePct ?? "n/a"}/100` : "—"}
                sub={regime.breadth ? `${regime.breadth.zone} · ${regime.breadth.universeCount} names · ${regime.breadth.pctAbove200Dma !== null ? `${regime.breadth.pctAbove200Dma.toFixed(0)}% > 200DMA` : "no DMA legs"}` : "no stored price depth yet"}
                tone={regime.breadth ? (regime.breadth.zone === "BROAD" || regime.breadth.zone === "EUPHORIC" ? EMERALD_STAT : regime.breadth.zone === "FROZEN" || regime.breadth.zone === "WEAK" ? ROSE_STAT : TEAL_STAT) : undefined}
              />
              <Stat
                label="Delivery (universe median)"
                value={regime.delivery.universeMedianPercentilePct !== null ? `${regime.delivery.universeMedianPercentilePct.toFixed(0)}th pct` : "—"}
                sub={regime.delivery.asOfKey ? `${regime.delivery.universeCount} scrips · ${regime.delivery.medianDeliveryPct !== null ? `median ${regime.delivery.medianDeliveryPct.toFixed(1)}%` : "—"} (${regime.delivery.asOfKey})` : "no bhavcopy legs yet — run FETCH ALL"}
              />
              <Stat
                label="G-sec 10Y"
                value={regime.regime?.gsecYieldPct != null ? `${regime.regime.gsecYieldPct.toFixed(2)}%` : "—"}
                sub={regime.regime ? regime.regime.gsecVerdict.toLowerCase() : "not tracked"}
              />
              <Stat
                label="Earnings yield vs G-sec"
                value={
                  regime.indexEarnings && regime.indexEarnings.excessYieldPct !== null
                    ? `${regime.indexEarnings.excessYieldPct >= 0 ? "+" : ""}${regime.indexEarnings.excessYieldPct.toFixed(2)}pp`
                    : "—"
                }
                sub={
                  regime.indexEarnings && regime.indexEarnings.earningsYieldPct !== null
                    ? `E/P ${regime.indexEarnings.earningsYieldPct.toFixed(2)}% vs ${regime.indexEarnings.gsec10yPct?.toFixed(2) ?? "—"}%${
                        regime.indexEarnings.verdict === "EXCESS_POSITIVE" ? " · equities cheaper than bonds" : regime.indexEarnings.verdict === "EXCESS_NEGATIVE" ? " · bonds pay more" : ""
                      }`
                    : (regime.indexEarnings?.note.slice(0, 90) ?? "no stored NIFTY_50 ∩ NIFTY50_PE rows yet — run FETCH ALL")
                }
                tone={
                  regime.indexEarnings?.verdict === "EXCESS_POSITIVE"
                    ? EMERALD_STAT
                    : regime.indexEarnings?.verdict === "EXCESS_NEGATIVE"
                      ? ROSE_STAT
                      : undefined
                }
              />
              <Stat
                label="Next macro event"
                value={regime.macroEvent?.next ? regime.macroEvent.next.kind : "—"}
                sub={
                  regime.macroEvent?.next
                    ? `${regime.macroEvent.next.dateKey} · ${regime.macroEvent.next.daysAway === 0 ? "today" : `in ${regime.macroEvent.next.daysAway} day(s)`} · ${regime.macroEvent.next.label.split("—")[0]?.trim() ?? "convention"}-basis`
                    : (regime.macroEvent?.note.slice(0, 90) ?? "the calendar read abstains — never a guessed date")
                }
                tone={regime.macroEvent?.next && regime.macroEvent.next.daysAway <= 3 ? AMBER_STAT : undefined}
              />
            </div>

            {regime.regime && (
              <div className="mt-3 rounded-md border border-term-border bg-term-inset/40 p-3">
                <p className="text-13 leading-relaxed text-term-fg">{regime.regime.verdict}</p>
                <ul className="mt-2 space-y-1">
                  {regime.regime.notes.map((n, i) => (
                    <li key={i} className="text-13 leading-relaxed text-term-subtle">· {n}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/5 p-3">
              <div className="mb-2 flex flex-wrap items-baseline gap-2">
                <span className="text-12 font-semibold text-amber-700 dark:text-amber-300">
                  Deployment plan for this month&apos;s SIP (advisory-only)
                </span>
                {regime.deploy.usable && (
                  <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 font-mono text-11 text-term-faint">
                    {regime.deploy.bias} · {regime.deploy.trancheCount} tranches
                  </span>
                )}
              </div>
              {regime.deploy.usable ? (
                <>
                  <div className="flex flex-wrap gap-2">
                    {regime.deploy.tranches.map((t) => (
                      <div key={t.n} className="rounded-md border border-term-border bg-term-surface px-3 py-2" title={t.rationale}>
                        <div className="text-11 font-medium uppercase tracking-wider text-term-faint">Week +{t.weekOffset}</div>
                        <div className="font-mono text-sm font-semibold text-term-fg">{t.pctOfAmount.toFixed(1)}%</div>
                      </div>
                    ))}
                  </div>
                  <p className="mt-2 text-12 leading-relaxed text-term-faint">{regime.deploy.policyNote}</p>
                </>
              ) : (
                <p className="text-13 leading-relaxed text-term-muted">{regime.deploy.reason ?? "the plan abstains"}</p>
              )}
            </div>

            {regime.indexEarnings && (
              <div className="mt-3 rounded-md border border-term-border bg-term-inset/40 p-3">
                <div className="mb-2 flex flex-wrap items-baseline gap-2">
                  <span className="text-12 font-semibold text-term-subtle">NIFTY EPS — level ÷ PE (index-earnings engine)</span>
                  <span className="text-11 text-term-faint">
                    {regime.indexEarnings.alignedBars} aligned NIFTY_50 ∩ NIFTY50_PE bars
                    {regime.indexEarnings.droppedPairs > 0 ? ` · ${regime.indexEarnings.droppedPairs} dropped (PE ≤ 0 / non-finite)` : ""}
                  </span>
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-1 font-mono text-13 tabular-nums text-term-muted">
                  <span>
                    EPS <span className="font-semibold text-term-fg">{regime.indexEarnings.eps !== null ? regime.indexEarnings.eps.toFixed(1) : "—"}</span>
                  </span>
                  <span>
                    EPS YoY{" "}
                    <span className="font-semibold text-term-fg">
                      {regime.indexEarnings.epsYoYPct !== null ? `${regime.indexEarnings.epsYoYPct >= 0 ? "+" : ""}${regime.indexEarnings.epsYoYPct.toFixed(1)}%` : "—"}
                    </span>
                    {regime.indexEarnings.epsTrend !== null ? <span className="ml-1 text-11 text-term-faint">({regime.indexEarnings.epsTrend.toLowerCase()})</span> : null}
                  </span>
                  <span>
                    E/Y <span className="font-semibold text-term-fg">{regime.indexEarnings.earningsYieldPct !== null ? `${regime.indexEarnings.earningsYieldPct.toFixed(2)}%` : "—"}</span>
                  </span>
                  <span>
                    G-sec 10Y <span className="font-semibold text-term-fg">{regime.indexEarnings.gsec10yPct !== null ? `${regime.indexEarnings.gsec10yPct.toFixed(2)}%` : "—"}</span>
                  </span>
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">{regime.indexEarnings.note}</p>
              </div>
            )}

            {regime.seasonality && (
              <div className="mt-3 rounded-md border border-term-border bg-term-inset/40 p-3">
                <div className="mb-2 flex flex-wrap items-baseline gap-2">
                  <span className="text-12 font-semibold text-term-subtle">Seasonality (NIFTY 50 monthly, {regime.seasonality.monthlyObservations} months stored)</span>
                  <span className="text-11 text-term-faint">{regime.seasonality.significantCount} of 12 survive the Benjamini–Hochberg gate</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {regime.seasonality.months.map((m) => (
                    <span
                      key={m.month}
                      title={m.label}
                      className={cn(
                        "rounded-md border px-2 py-1 font-mono text-11",
                        m.meanPct === null
                          ? "border-term-border bg-term-surface text-term-faint"
                          : m.significant
                            ? "border-teal-500/40 bg-teal-500/15 font-semibold text-teal-700 dark:text-teal-300"
                            : "border-term-border bg-term-surface text-term-faint",
                      )}
                    >
                      {new Date(2026, m.month - 1, 1).toLocaleString("en-IN", { month: "short" })}
                      {m.meanPct !== null ? ` ${m.meanPct >= 0 ? "+" : ""}${m.meanPct.toFixed(1)}` : " —"}
                    </span>
                  ))}
                </div>
                <p className="mt-2 text-12 leading-relaxed text-term-faint">{regime.seasonality.note}</p>
              </div>
            )}
            <p className="mt-2 text-13 leading-relaxed text-term-subtle">{regime.note}</p>
          </>
        )}

        <Regime3Strip />
      </SectionCard>
      </Collapse>
  );
}

export function SurvivalMathSection({ survival, survivalLoading }: { survival: SurvivalView | null; survivalLoading: boolean }) {
  return (
      <Collapse title="Survival math — drawdown, allocation, guardrails, tax" subtitle="the drawdown governor · the unified allocation bands · the constitution guardrails · the LTCG harvest · the cost line">
        <SectionCard
        num={null}
        title="Survival math — the drawdown governor, the allocation view, the tax layer"
        subtitle="Sankalp Wave 4 · Law 2's insurance + the Indian tax layer · visibility-only, every suggestion carries its cost"
      >
        {survivalLoading ? (
          <p className="animate-pulse text-13 text-term-muted">Reading the survival legs…</p>
        ) : !survival ? (
          <p className="text-13 leading-relaxed text-term-muted">
            The survival readout is not readable right now — every leg stays unsaid rather than guessed.
          </p>
        ) : (
          <>
            <div className="mb-3 rounded-md border border-term-border bg-term-inset/40 p-3">
              <div className="mb-2 flex flex-wrap items-baseline gap-2">
                <span className="text-12 font-semibold text-term-subtle">The drawdown governor</span>
                {survival.governor.market && (
                  <span className={cn("rounded-md border px-2 py-1 font-mono text-11 font-semibold", survival.governor.market.currentDdPct <= -10 ? "border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300" : "border-term-border-strong bg-term-inset text-term-faint")}>
                    NIFTY 50 {survival.governor.market.currentDdPct.toFixed(1)}% from peak
                  </span>
                )}
                {survival.governor.constitutionTrim && (
                  <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-mono text-11 text-amber-700 dark:text-amber-300" title="The constitution's prescribed exposure at this drawdown — a READING, nothing trims automatically">
                    constitution rung {survival.governor.constitutionTrim.atPct}% → exposure {survival.governor.constitutionTrim.trimToExposurePct}%
                  </span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-107.5 text-left text-13">
                  <thead>
                    <tr className="border-b border-term-border text-12 text-term-faint">
                      <th className="py-3 pr-3 text-right font-medium">Drawdown</th>
                      <th className="py-3 pr-3 text-right font-medium">Recovery needed</th>
                      <th className="py-3 pr-3 text-right font-medium">Years @ 12%/yr</th>
                      <th className="py-3 pr-3 text-right font-medium">Years @ 18%/yr</th>
                      <th className="py-3 text-right font-medium">Years @ 24%/yr</th>
                    </tr>
                  </thead>
                  <tbody>
                    {survival.governor.ladder.map((row) => (
                      <tr key={row.drawdownPct} className={cn("border-b border-term-border/40", survival.governor.market && survival.governor.market.currentDdPct <= row.drawdownPct ? "bg-rose-500/5" : "")}>
                        <td className="py-3 pr-3 text-right font-mono text-term-fg">{row.drawdownPct}%</td>
                        <td className="py-3 pr-3 text-right font-mono text-term-muted">+{row.recoveryPct}%</td>
                        <td className="py-3 pr-3 text-right font-mono text-term-muted">{row.yearsAt12}y</td>
                        <td className="py-3 pr-3 text-right font-mono text-term-muted">{row.yearsAt18}y</td>
                        <td className="py-3 text-right font-mono text-term-muted">{row.yearsAt24}y</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-12 leading-relaxed text-term-faint">{survival.governor.note}</p>
            </div>

            <div className="mb-3 rounded-md border border-term-border bg-term-inset/40 p-3">
              <div className="mb-2 flex flex-wrap items-baseline gap-2">
                <span className="text-12 font-semibold text-term-subtle">The unified allocation view (per sleeve)</span>
                <span className="text-11 text-term-faint">inverse-vol weight × concentration haircut × ADV cap</span>
              </div>
              {survival.allocation.usable && survival.allocation.rows.length > 0 ? (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-160 text-left text-13">
                      <thead>
                        <tr className="border-b border-term-border text-12 text-term-faint">
                          <th className="py-3 pr-3 font-medium">Holding</th>
                          <th className="py-3 pr-3 font-medium">Sleeve</th>
                          <th className="py-3 pr-3 text-right font-medium">Current %</th>
                          <th className="py-3 pr-3 text-right font-medium">Inv-vol %</th>
                          <th className="py-3 pr-3 text-right font-medium">Haircut</th>
                          <th className="py-3 pr-3 text-right font-medium">ADV cap %</th>
                          <th className="py-3 pr-3 text-right font-medium">Unified band %</th>
                          <th className="py-3 text-right font-medium">Δ ₹ (with cost)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {survival.allocation.rows.map((r) => (
                          <tr key={r.ticker} className="border-b border-term-border/40">
                            <td className="py-3 pr-3 font-medium text-term-fg">
                              {r.ticker}
                              {r.flags.includes("OVER_CONCENTRATED") && <span className="ml-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-1 text-10 font-semibold text-rose-700 dark:text-rose-300">OVER</span>}
                              {r.flags.some((f) => f.startsWith("SIP_CAPACITY")) && <span className="ml-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-1 text-10 text-amber-700 dark:text-amber-300" title="One day's ADV absorbs under 12 months of the SIP within the 5% cap">CAP</span>}
                            </td>
                            <td className="py-3 pr-3 text-term-muted">{r.sleeve.toLowerCase()}</td>
                            <td className="py-3 pr-3 text-right font-mono text-term-fg">{r.currentPct !== null ? r.currentPct.toFixed(1) : "—"}</td>
                            <td className="py-3 pr-3 text-right font-mono text-term-muted">{r.inverseVolPct !== null ? r.inverseVolPct.toFixed(1) : "—"}</td>
                            <td className="py-3 pr-3 text-right font-mono text-term-muted">−{r.correlationHaircutPct}pp</td>
                            <td className="py-3 pr-3 text-right font-mono text-term-muted">{r.advCapPct !== null ? r.advCapPct.toFixed(0) : "—"}</td>
                            <td className="py-3 pr-3 text-right font-mono font-semibold text-term-fg">{r.unifiedBandPct !== null ? r.unifiedBandPct.toFixed(1) : "—"}</td>
                            <td className="py-3 text-right font-mono text-term-subtle">{r.rebalanceDeltaRupees !== null ? `${r.rebalanceDeltaRupees >= 0 ? "+" : "−"}₹${Math.abs(r.rebalanceDeltaRupees).toLocaleString("en-IN")}` : "—"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <p className="mt-2 text-12 leading-relaxed text-term-faint">{survival.allocation.notes[survival.allocation.notes.length - 1]} {survival.allocation.sleeveProxyNote}</p>
                </>
              ) : (
                <p className="text-13 leading-relaxed text-term-muted">{survival.allocation.reason ?? "the view abstains"}.</p>
              )}
            </div>

            <div className="mb-3 rounded-md border border-term-border bg-term-inset/40 p-3">
              <span className="text-12 font-semibold text-term-subtle">The constitution guardrails (visibility-only)</span>
              {survival.guardrails.warnings.length > 0 ? (
                <ul className="mt-2 space-y-1">
                  {survival.guardrails.warnings.map((w, i) => (
                    <li key={i} className={cn("text-13 leading-relaxed", w.severity === "BREACH" ? "text-rose-700 dark:text-rose-300" : "text-amber-700 dark:text-amber-300")}>
                      · [{w.severity}] {w.message}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-1 text-13 text-term-muted">{survival.guardrails.note}</p>
              )}
              <p className="mt-1 text-12 leading-relaxed text-term-faint">{survival.guardrails.cashNote}</p>
            </div>

            <div className="mb-3 rounded-md border border-teal-500/30 bg-teal-500/5 p-3">
              <div className="mb-2 flex flex-wrap items-baseline gap-2">
                <span className="text-12 font-semibold text-teal-700 dark:text-teal-300">The Indian tax layer — {survival.tax.fyLabel}</span>
                <span className="text-11 text-term-faint">
                  {survival.tax.longTermLots} long-term lot(s) · unrealized LTCG ₹{survival.tax.unrealizedLongTermGainRupees.toLocaleString("en-IN")}
                </span>
              </div>
              {survival.tax.harvest.usable ? (
                <>
                  <p className="text-13 leading-relaxed text-term-fg">
                    Exemption harvest: realize <span className="font-mono font-semibold">₹{survival.tax.harvest.realizedGainRupees.toLocaleString("en-IN")}</span> of long-term gains
                    ({survival.tax.harvest.steps.map((st) => st.ticker).join(", ")}) inside the ₹{survival.tax.harvest.exemptionRupees.toLocaleString("en-IN")} exemption →{" "}
                    <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">₹{survival.tax.harvest.netSavingRupees.toLocaleString("en-IN")} net saved</span>{" "}
                    (₹{survival.tax.harvest.taxSavedRupees.toLocaleString("en-IN")} tax − ₹{survival.tax.harvest.roundTripCostRupees.toLocaleString("en-IN")} round-trip cost).
                  </p>
                  <ul className="mt-1 space-y-1">
                    {survival.tax.harvest.notes.map((n, i) => (
                      <li key={i} className="text-12 leading-relaxed text-term-faint">· {n}</li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="text-13 leading-relaxed text-term-muted">{survival.tax.harvest.reason ?? "the harvest abstains"}</p>
              )}
            </div>

            <p className="text-13 leading-relaxed text-term-subtle">
              <span className="font-semibold">Every suggestion carries its cost:</span> this month&apos;s SIP of{" "}
              {survival.tradeCost.sipMonthly !== null ? `₹${survival.tradeCost.sipMonthly.toLocaleString("en-IN")}` : "—"} costs{" "}
              {survival.tradeCost.breakdown ? `₹${survival.tradeCost.breakdown.buyCostRupees.toLocaleString("en-IN")} to deploy (buy-side ${survival.tradeCost.breakdown.buyRatePct.toFixed(3)}%; a full round trip ≈ ${survival.tradeCost.breakdown.roundTripRatePct.toFixed(3)}% ≈ ₹${survival.tradeCost.breakdown.roundTripCostRupees.toLocaleString("en-IN")})` : "— (no SIP set)"}
              . {survival.tradeCost.note}
            </p>
            <p className="mt-2 text-13 leading-relaxed text-term-subtle">{survival.note}</p>
          </>
        )}
      </SectionCard>
      </Collapse>
  );
}
