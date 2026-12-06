"use client";

import * as React from "react";
import { SectionCard, Badge, SkeletonRows } from "./ui-bits";
import { fmtDateKey, PanelErrorNote as ErrorNote, PanelEmptyNote as EmptyNote } from "./panel-bits";
import { cn } from "@/lib/utils";
import { SweepButton } from "./wave-a-panels";

function fmtCr(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  const abs = Math.abs(v);
  const sign = v < 0 ? "−" : "";
  if (abs >= 100_000) return `${sign}₹${(abs / 100_000).toFixed(2)} L cr`;
  return `${sign}₹${abs.toLocaleString("en-IN", { maximumFractionDigits: 0 })} cr`;
}

function tone(v: number | null | undefined): string {
  if (v == null) return "text-term-subtle";
  if (v > 0) return "text-emerald-700 dark:text-emerald-300";
  if (v < 0) return "text-rose-700 dark:text-rose-300";
  return "text-term-subtle";
}

interface FpiSectorRow {
  sector: string;
  netCr: number | null;
  aucCr: number | null;
  prevNetCr: number | null;
  prev2NetCr: number | null;
}

interface FpiSectorResponse {
  ok: boolean;
  coverage: { rowsStored: number; latestDateKey: string | null; prevDateKeys: string[] };
  sectors: FpiSectorRow[];
  note?: string;
}

export function FpiSectorPanel({ className }: { className?: string }) {
  const [data, setData] = React.useState<FpiSectorResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);
  const acRef = React.useRef<AbortController | null>(null);

  const load = React.useCallback(async () => {
    acRef.current?.abort();
    const ac = new AbortController();
    acRef.current = ac;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/fpi-sector-flows", { signal: ac.signal });
      const json = (await res.json()) as FpiSectorResponse;
      if (ac.signal.aborted) return;
      setData(json);
      if (!json.ok && json.note) setError(json.note);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message?.slice(0, 120) ?? "read failed");
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
    return () => acRef.current?.abort();
  }, [load]);

  const sweep = React.useCallback(async () => {
    setSweeping(true);
    setSweepNote(null);
    try {
      const res = await fetch("/api/fpi-sector-flows", { method: "POST" });
      const json = (await res.json()) as {
        ok: boolean;
        result?: { note: string; filesSeen: number; rowsWritten: number; crosscheck: { note: string; mcSumCr: number | null; fpiSumCr: number | null } };
      };
      setSweepNote(
        json.result
          ? `${json.result.note}${json.result.crosscheck?.mcSumCr != null ? ` · crosscheck: MC FII cash ${fmtCr(json.result.crosscheck.mcSumCr)} vs NSDL FPI equity ${fmtCr(json.result.crosscheck.fpiSumCr)} (different measures — context, not a block)` : ""}`
          : "sweep returned no result",
      );
      await load();
    } catch (e) {
      setSweepNote(`sweep failed: ${(e as Error).message?.slice(0, 120) ?? "unknown"}`);
    } finally {
      setSweeping(false);
    }
  }, [load]);

  const sectors = data?.sectors ?? [];
  const latestKey = data?.coverage.latestDateKey ?? null;
  const rowsStored = data?.coverage.rowsStored ?? 0;

  const totalNet = sectors.reduce((s, r) => s + (r.netCr ?? 0), 0);
  const buying = sectors.filter((r) => (r.netCr ?? 0) > 0).length;
  const selling = sectors.filter((r) => (r.netCr ?? 0) < 0).length;

  return (
    <SectionCard
      num={null}
      title="Foreign money by sector — NSDL FPI fortnights (official)"
      subtitle={
        "Where foreign portfolio investors actually put and pulled money, sector by sector, from NSDL's own fortnightly report — the official series, ~14 years of history fills sweep by sweep. AUC = each sector's foreign-owned value today (the weight of foreign money), Net = the latest fortnight's flow. Every figure comes from NSDL's official report files; the prev columns show the two preceding fortnights so the three-period trend reads at a glance. SWEEP NOW fetches the newest report files (a bounded batch per click); the ~14-year history accumulates across sweeps and is never deleted."
      }
      className={className}
    >
      <div className="mb-2 flex flex-wrap items-center justify-end gap-2">
        <SweepButton
          onClick={() => void sweep()}
          busy={sweeping}
          label="SWEEP NOW"
          title="Fetch NSDL's fortnightly sector-wise FPI report files now (newest batch first)"
        />
      </div>
      {loading ? (
        <SkeletonRows rows={5} ariaLabel="Loading NSDL sector flows" />
      ) : error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : sectors.length === 0 ? (
        <EmptyNote>
          <span className="font-semibold">No sector flows stored yet.</span>{" "}
          The NSDL fortnightly reports have not been fetched into this database yet. Click SWEEP NOW — the official sector table (foreign net flow + foreign ownership weight per sector) lands in seconds.
        </EmptyNote>
      ) : (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-12 text-term-subtle">
            <span>
              Fortnight ending <span className="font-semibold text-term-fg">{fmtDateKey(latestKey)}</span>
            </span>
            <span className={cn("font-semibold", tone(totalNet))}>
              All-sector net {fmtCr(totalNet)}
            </span>
            <span>
              <span className="text-emerald-700 dark:text-emerald-300">{buying} sectors bought</span>
              {" · "}
              <span className="text-rose-700 dark:text-rose-300">{selling} sold</span>
            </span>
            <span>{rowsStored} sector-fortnight rows stored</span>
          </div>
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full border-collapse text-13">
              <thead className="sticky top-0 bg-term-surface">
                <tr className="border-b border-term-border text-left text-12 uppercase tracking-wider text-term-subtle">
                  <th className="py-3 pl-2 pr-2 font-medium">Sector</th>
                  <th className="px-2 py-3 text-right font-medium" title="Net FPI equity flow this fortnight (₹ cr)">Net (₹ cr)</th>
                  <th className="px-2 py-3 text-right font-medium" title="Net flow the previous fortnight (₹ cr)">Prev</th>
                  <th className="px-2 py-3 text-right font-medium" title="Net flow two fortnights ago (₹ cr)">Prev 2</th>
                  <th className="px-2 py-3 pr-2 text-right font-medium" title="Foreign assets under custody in this sector at period end (₹ cr)">AUC (₹ cr)</th>
                </tr>
              </thead>
              <tbody>
                {sectors.map((r) => (
                  <tr key={r.sector} className="border-b border-term-border/50 hover:bg-term-wash/10">
                    <td className="py-3 pl-2 pr-2 text-term-fg" title={r.sector}>
                      <span className="line-clamp-1">{r.sector}</span>
                    </td>
                    <td className={cn("px-2 py-3 text-right font-mono tabular-nums font-semibold", tone(r.netCr))}>
                      {fmtCr(r.netCr)}
                    </td>
                    <td className={cn("px-2 py-3 text-right font-mono tabular-nums", tone(r.prevNetCr))}>
                      {r.prevNetCr == null ? "—" : fmtCr(r.prevNetCr)}
                    </td>
                    <td className={cn("px-2 py-3 text-right font-mono tabular-nums", tone(r.prev2NetCr))}>
                      {r.prev2NetCr == null ? "—" : fmtCr(r.prev2NetCr)}
                    </td>
                    <td className="px-2 py-3 pr-2 text-right font-mono tabular-nums text-term-fg">
                      {fmtCr(r.aucCr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sweepNote && <p className="mt-2 text-12 leading-relaxed text-term-subtle">{sweepNote}</p>}
        </>
      )}
    </SectionCard>
  );
}

interface CrosscheckLeg {
  label: string;
  official: { value: number; asOfKey: string } | null;
  sourced: { value: number; asOfKey: string } | null;
  gapPp: number | null;
  verdict: "agree" | "differ" | "unavailable";
  officialSource: string;
  sourcedSource: string;
}

interface RbiOfficialResponse {
  ok: boolean;
  legs: { repo: CrosscheckLeg; gsec10y: CrosscheckLeg } | null;
  tolerancePp: number;
  note?: string;
}

function VerdictBadge({ verdict }: { verdict: CrosscheckLeg["verdict"] }) {
  if (verdict === "agree")
    return <Badge className="!text-11 !border-emerald-500/40 !bg-emerald-500/10 !text-emerald-700 dark:!text-emerald-300">AGREE</Badge>;
  if (verdict === "differ")
    return <Badge className="!text-11 !border-rose-500/40 !bg-rose-500/10 !text-rose-700 dark:!text-rose-300">DIFFER</Badge>;
  return <Badge className="!text-11">NOT YET READ</Badge>;
}

function LegRow({ leg, tolerancePp }: { leg: CrosscheckLeg; tolerancePp: number }) {
  return (
    <div className="border-b border-term-border/50 py-2 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-13 font-semibold text-term-fg">{leg.label}</span>
        <VerdictBadge verdict={leg.verdict} />
        {leg.gapPp != null && (
          <span className="text-12 text-term-subtle">
            gap {leg.gapPp.toFixed(2)} pp · tolerance {tolerancePp}
          </span>
        )}
      </div>
      <div className="mt-1 grid grid-cols-2 gap-3 text-12 sm:grid-cols-2">
        <div className="rounded-md border border-term-border/60 bg-term-wash/5 px-2 py-2">
          <div className="text-11 uppercase tracking-wider text-term-subtle">Official</div>
          <div className="font-mono text-13 font-semibold text-term-fg">
            {leg.official ? `${leg.official.value}%` : "—"}
          </div>
          <div className="text-11 text-term-subtle" title={leg.officialSource}>
            as of {fmtDateKey(leg.official?.asOfKey ?? null)} · {leg.officialSource}
          </div>
        </div>
        <div className="rounded-md border border-term-border/60 bg-term-wash/5 px-2 py-2">
          <div className="text-11 uppercase tracking-wider text-term-subtle">Series the engines read</div>
          <div className="font-mono text-13 font-semibold text-term-fg">
            {leg.sourced ? `${leg.sourced.value}%` : "—"}
          </div>
          <div className="text-11 text-term-subtle" title={leg.sourcedSource}>
            as of {fmtDateKey(leg.sourced?.asOfKey ?? null)} · {leg.sourcedSource}
          </div>
        </div>
      </div>
    </div>
  );
}

export function OfficialCrosscheckPanel({ className }: { className?: string }) {
  const [data, setData] = React.useState<RbiOfficialResponse | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [sweeping, setSweeping] = React.useState(false);
  const [sweepNote, setSweepNote] = React.useState<string | null>(null);
  const acRef = React.useRef<AbortController | null>(null);

  const load = React.useCallback(async () => {
    acRef.current?.abort();
    const ac = new AbortController();
    acRef.current = ac;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/rbi-official", { signal: ac.signal });
      const json = (await res.json()) as RbiOfficialResponse;
      if (ac.signal.aborted) return;
      setData(json);
      if (!json.ok && json.note) setError(json.note);
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError((e as Error).message?.slice(0, 120) ?? "read failed");
    } finally {
      if (!ac.signal.aborted) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
    return () => acRef.current?.abort();
  }, [load]);

  const sweep = React.useCallback(async () => {
    setSweeping(true);
    setSweepNote(null);
    try {
      const res = await fetch("/api/rbi-official", { method: "POST" });
      const json = (await res.json()) as { ok: boolean; result?: { note: string } };
      setSweepNote(json.result?.note ?? "sweep returned no result");
      await load();
    } catch (e) {
      setSweepNote(`sweep failed: ${(e as Error).message?.slice(0, 120) ?? "unknown"}`);
    } finally {
      setSweeping(false);
    }
  }, [load]);

  return (
    <SectionCard
      num={null}
      title="Macro truth desk — RBI & CCIL official crosscheck"
      subtitle={
        "The repo rate and the 10-year G-sec yield now have TWO independent readings: the official source (RBI's own homepage table · CCIL's indicative yields) beside the TradingEconomics series the engines consume. Agree = both sources match within 0.40 pp; a real gap is logged as evidence, never silently merged. Both series stay visible side by side; a genuine conflict is written to the verification log with both values."
      }
      className={className}
    >
      <div className="mb-2 flex flex-wrap items-center justify-end gap-2">
        <SweepButton
          onClick={() => void sweep()}
          busy={sweeping}
          label="SWEEP NOW"
          title="Fetch RBI's official policy rates + CCIL's official 10Y G-sec yield now"
        />
      </div>
      {loading ? (
        <SkeletonRows rows={2} ariaLabel="Loading official crosschecks" />
      ) : error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : !data?.legs ? (
        <EmptyNote>
          <span className="font-semibold">No official readings stored yet.</span>{" "}
          Click SWEEP NOW — RBI's own repo-rate table and CCIL's official 10Y G-sec yield land beside the existing series in seconds.
        </EmptyNote>
      ) : (
        <>
          <LegRow leg={data.legs.repo} tolerancePp={data.tolerancePp} />
          <LegRow leg={data.legs.gsec10y} tolerancePp={data.tolerancePp} />
          {sweepNote && <p className="mt-2 text-12 leading-relaxed text-term-subtle">{sweepNote}</p>}
        </>
      )}
    </SectionCard>
  );
}
