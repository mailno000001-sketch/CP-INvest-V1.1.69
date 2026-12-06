"use client";

import * as React from "react";
import { fixedRiskPosition } from "@/lib/engine/planner-math";
import { SectionCard, Stat, NumField, DirectionToggle, parseNum, Badge, AMBER_STAT, ROSE_STAT } from "./ui-bits";
import { fmtPrice, fmtPct } from "@/lib/format";

function fmtINR(v: number): string {
  return `₹${Math.round(v).toLocaleString("en-IN")}`;
}

function fmtINRCompact(v: number): string {
  if (Math.abs(v) >= 1e7) return `₹${(v / 1e7).toFixed(2)} cr`;
  if (Math.abs(v) >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  return fmtINR(v);
}

interface SizerState {
  capital: string;
  riskPct: string;
  dir: "long" | "short";
  entry: string;
  stop: string;
}

interface KalmanBetaView {
  ok: boolean;
  nPairs?: number;
  firstDateKey?: string | null;
  lastDateKey?: string | null;
  betaFinal?: number | null;
  betaMean?: number | null;
  earlyMean?: number | null;
  lateMean?: number | null;
  note?: string;
}

export function PositionSizerCard({ ticker = "RELIANCE" }: { ticker?: string }) {
  const [sizer, setSizer] = React.useState<SizerState>({ capital: "200000", riskPct: "1", dir: "long", entry: "1500", stop: "1425" });

  const [kalman, setKalman] = React.useState<KalmanBetaView | null>(null);
  const [kalmanLoading, setKalmanLoading] = React.useState(true);

  React.useEffect(() => {
    let alive = true;
    setKalmanLoading(true);
    fetch(`/api/kalman-beta?ticker=${encodeURIComponent(ticker)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d: KalmanBetaView) => {
        if (alive) setKalman(d);
      })
      .catch(() => {

      })
      .finally(() => {
        if (alive) setKalmanLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [ticker]);

  const setSizerField = (key: "capital" | "riskPct" | "entry" | "stop", v: string) =>
    setSizer((prev) => ({ ...prev, [key]: v }));

  const sizerCalc = React.useMemo(() => {
    const cap = parseNum(sizer.capital);
    const risk = parseNum(sizer.riskPct);
    const entry = parseNum(sizer.entry);
    const stop = parseNum(sizer.stop);

    const errCapital = cap === null ? "Enter the trading capital." : cap <= 0 ? "Capital must be above ₹0." : null;
    const errRisk =
      risk === null
        ? "Enter the risk per trade."
        : risk <= 0
          ? "Risk per trade must be above 0%."
          : risk > 100
            ? "Risking more than 100% of capital is not possible."
            : null;
    const errEntry = entry === null ? "Enter the entry price." : entry <= 0 ? "Entry must be above ₹0." : null;

    let errStop: string | null;
    if (stop === null) errStop = "Enter the stop-loss price.";
    else if (stop <= 0) errStop = "Stop must be above ₹0.";
    else if (entry !== null && entry > 0 && sizer.dir === "long" && stop >= entry)
      errStop = `A long's stop must sit below the entry (₹${entry.toLocaleString("en-IN")}) — this calculator never silently inverts your inputs.`;
    else if (entry !== null && entry > 0 && sizer.dir === "short" && stop <= entry)
      errStop = `A short's stop must sit above the entry (₹${entry.toLocaleString("en-IN")}) — this calculator never silently inverts your inputs.`;
    else errStop = null;

    const ok = cap !== null && risk !== null && entry !== null && stop !== null && !errCapital && !errRisk && !errEntry && !errStop;
    if (!ok || cap === null || risk === null || entry === null || stop === null) {
      return { errCapital, errRisk, errEntry, errStop, values: null };
    }

    const pos = fixedRiskPosition(cap, risk, entry, sizer.dir, stop);
    const perShareRisk = sizer.dir === "long" ? entry - stop : stop - entry;
    const intendedRisk = (cap * risk) / 100;
    const uncappedShares = perShareRisk > 0 ? Math.floor(intendedRisk / perShareRisk) : 0;
    const capped = uncappedShares * entry > cap;
    const deployedPct = pos !== null && cap > 0 ? (pos.amount / cap) * 100 : null;
    const riskPctActual = pos !== null && cap > 0 ? (pos.riskAmount / cap) * 100 : null;
    const stopDistancePct = entry > 0 ? (perShareRisk / entry) * 100 : null;
    return {
      errCapital,
      errRisk,
      errEntry,
      errStop,
      values: { pos, perShareRisk, intendedRisk, uncappedShares, capped, deployedPct, riskPctActual, stopDistancePct, cap, risk, entry, stop },
    };
  }, [sizer]);

  return (
    <>
      <SectionCard
        title="Position sizer · fixed-risk sizing"
        subtitle="Decide the rupee risk first; the share count is arithmetic, not opinion"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <NumField label="Capital" suffix="₹" value={sizer.capital} onChange={(v) => setSizerField("capital", v)} error={sizerCalc.errCapital} />
          <NumField
            label="Risk per trade"
            suffix="%"
            value={sizer.riskPct}
            onChange={(v) => setSizerField("riskPct", v)}
            error={sizerCalc.errRisk}
            hint="of capital — the most this trade may lose"
          />
          <DirectionToggle dir={sizer.dir} onChange={(d) => setSizer((prev) => ({ ...prev, dir: d }))} />
          <NumField label="Entry price" suffix="₹" value={sizer.entry} onChange={(v) => setSizerField("entry", v)} error={sizerCalc.errEntry} />
          <NumField
            label="Stop-loss price"
            suffix="₹"
            value={sizer.stop}
            onChange={(v) => setSizerField("stop", v)}
            error={sizerCalc.errStop}
            hint={sizer.dir === "long" ? "must sit below entry" : "must sit above entry"}
          />
        </div>

        {sizerCalc.values && sizerCalc.values.pos ? (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
              <Stat
                className="border-amber-500/40 bg-amber-500/10"
                label="Shares"
                value={sizerCalc.values.pos.shares.toLocaleString("en-IN")}
                sub={
                  sizerCalc.values.capped
                    ? `capital cap: ₹${Math.round(sizerCalc.values.cap).toLocaleString("en-IN")} ÷ ₹${sizerCalc.values.entry.toLocaleString("en-IN")}, rounded down — the risk budget wanted ${sizerCalc.values.uncappedShares.toLocaleString("en-IN")}`
                    : `risk ₹${Math.round(sizerCalc.values.intendedRisk).toLocaleString("en-IN")} ÷ ₹${sizerCalc.values.perShareRisk.toFixed(2)} per share, rounded down`
                }
                tone={AMBER_STAT}
              />
              <Stat
                label="Position amount"
                value={fmtINRCompact(sizerCalc.values.pos.amount)}
                sub={
                  sizerCalc.values.deployedPct != null
                    ? `${fmtINR(sizerCalc.values.pos.amount)} · ${fmtPct(sizerCalc.values.deployedPct, 1)} of capital deployed`
                    : fmtINR(sizerCalc.values.pos.amount)
                }
              />
              <Stat
                label="Risk amount"
                value={fmtINRCompact(sizerCalc.values.pos.riskAmount)}
                sub={
                  sizerCalc.values.riskPctActual != null
                    ? `${fmtINR(sizerCalc.values.pos.riskAmount)} · ${fmtPct(sizerCalc.values.riskPctActual, 2)} actually at risk`
                    : fmtINR(sizerCalc.values.pos.riskAmount)
                }
                tone={ROSE_STAT}
              />
              <Stat
                label="Per-share risk"
                value={fmtPrice(sizerCalc.values.perShareRisk)}
                sub={
                  sizerCalc.values.stopDistancePct != null
                    ? `stop sits ${fmtPct(sizerCalc.values.stopDistancePct, 1)} from entry`
                    : undefined
                }
              />
              <Stat
                label="Stop distance"
                value={sizerCalc.values.stopDistancePct != null ? fmtPct(sizerCalc.values.stopDistancePct, 1) : "—"}
                sub="entry → stop (the risk you accepted)"
              />
            </div>

            {sizerCalc.values.pos.shares === 0 && (
              <p className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-12 leading-relaxed text-amber-700 dark:text-amber-300" role="note">
                Zero shares — the ₹{Math.round(sizerCalc.values.intendedRisk).toLocaleString("en-IN")} risk budget cannot
                cover even one share&apos;s ₹{sizerCalc.values.perShareRisk.toFixed(2)} risk. Widen the stop, raise the
                budget, or accept this is not a tradeable size for this capital.
              </p>
            )}

            {sizerCalc.values.pos.shares > 0 && sizerCalc.values.capped && (
              <p className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-12 leading-relaxed text-amber-700 dark:text-amber-300" role="note">
                Capital-capped: the risk budget wants {sizerCalc.values.uncappedShares.toLocaleString("en-IN")} shares
                (₹{Math.round(sizerCalc.values.uncappedShares * sizerCalc.values.entry).toLocaleString("en-IN")} notional) —
                only {sizerCalc.values.pos.shares.toLocaleString("en-IN")} fit inside the ₹
                {Math.round(sizerCalc.values.cap).toLocaleString("en-IN")} capital. Actual risk on the capped position is ₹
                {Math.round(sizerCalc.values.pos.riskAmount).toLocaleString("en-IN")} (
                {fmtPct(sizerCalc.values.riskPctActual ?? 0, 2)}) — the intended {fmtPct(sizerCalc.values.risk, 1)} is NOT
                achievable; the helper reports the honest lower number, never the intent.
              </p>
            )}

            {sizerCalc.values.pos.shares > 0 && !sizerCalc.values.capped && (
              <p className="mt-3 text-12 leading-relaxed text-term-faint">
                Sized by risk, not conviction: whatever the entry does before the stop, the maximum loss on this position
                is ₹{Math.round(sizerCalc.values.pos.riskAmount).toLocaleString("en-IN")} (
                {fmtPct(sizerCalc.values.riskPctActual ?? 0, 2)} of capital). For shorts, capital is treated as the
                notional cap — margin rules differ by broker and are outside this arithmetic.
              </p>
            )}
          </>
        ) : (
          <p className="mt-4 text-13 text-term-faint">
            Enter capital, risk budget, entry and a stop on the correct side of entry — the share count is computed only
            from valid inputs.
          </p>
        )}

        <div className="mt-4 border-t border-term-border pt-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-13">
            <span className="font-medium text-term-faint">Time-varying beta (Kalman)</span>
            <Badge className="px-2 py-1 text-11">{ticker} vs NIFTY 50</Badge>
            {kalmanLoading ? (
              <span className="text-term-faint">reading the stored history…</span>
            ) : kalman && kalman.ok && kalman.betaFinal != null ? (
              <>
                <span
                  className="font-mono text-14 font-semibold tabular-nums text-term-fg"
                  title="the stock's index sensitivity TRACKED daily — a stale single number hides drift"
                >
                  β {kalman.betaFinal.toFixed(2)}
                </span>
                {kalman.betaMean != null && <span className="text-term-subtle">mean {kalman.betaMean.toFixed(2)}</span>}
                {kalman.earlyMean != null && kalman.lateMean != null && (
                  <span className="text-term-subtle">
                    β drifted {kalman.earlyMean.toFixed(2)} → {kalman.lateMean.toFixed(2)} over the window
                  </span>
                )}
                {typeof kalman.nPairs === "number" && (
                  <span className="text-term-faint">
                    {kalman.nPairs.toLocaleString("en-IN")} aligned pair{kalman.nPairs === 1 ? "" : "s"}
                    {kalman.firstDateKey && kalman.lastDateKey ? ` · ${kalman.firstDateKey} → ${kalman.lastDateKey}` : ""}
                  </span>
                )}
              </>
            ) : (
              <span className="text-term-faint [overflow-wrap:anywhere]">
                {kalman?.note ??
                  "not computed — the stored history could not be read (needs ≥ 60 aligned stock + NIFTY 50 daily pairs); nothing is guessed"}
              </span>
            )}
          </div>
        </div>
      </SectionCard>
    </>
  );
}
