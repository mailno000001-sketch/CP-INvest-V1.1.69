"use client";

import * as React from "react";
import { useTheme } from "next-themes";
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
  Legend,
  PieChart,
  Pie,
  Cell,
  AreaChart,
  Area,
} from "recharts";

export interface ChartPalette {
  grid: string;
  axis: string;
  teal: string;
  emerald: string;
  amber: string;
  rose: string;
  slate: string;
  sky: string;
}

const CHART_VAR_FALLBACK: ChartPalette = {
  grid: "#334155",
  axis: "#94a3b8",
  teal: "#14b8a6",
  emerald: "#34d399",
  amber: "#fbbf24",
  rose: "#fb7185",
  slate: "#94a3b8",
  sky: "#38bdf8",
};

function readChartVars(): ChartPalette {
  if (typeof document === "undefined") return CHART_VAR_FALLBACK;
  const cs = getComputedStyle(document.documentElement);
  const read = (name: string, fb: string) => {
    const v = cs.getPropertyValue(name).trim();
    return v || fb;
  };
  return {
    grid: read("--chart-grid", CHART_VAR_FALLBACK.grid),
    axis: read("--chart-axis", CHART_VAR_FALLBACK.axis),
    teal: read("--chart-1", CHART_VAR_FALLBACK.teal),
    emerald: read("--chart-2", CHART_VAR_FALLBACK.emerald),
    amber: read("--chart-3", CHART_VAR_FALLBACK.amber),
    rose: read("--chart-4", CHART_VAR_FALLBACK.rose),
    slate: read("--chart-5", CHART_VAR_FALLBACK.slate),
    sky: read("--chart-6", CHART_VAR_FALLBACK.sky),
  };
}

function useChartPalette(): ChartPalette {
  const { resolvedTheme } = useTheme();
  const [palette, setPalette] = React.useState<ChartPalette>(CHART_VAR_FALLBACK);
  React.useEffect(() => {
    setPalette(readChartVars());
  }, [resolvedTheme]);
  return palette;
}

export { useChartPalette };

const TOOLTIP_STYLE = {
  backgroundColor: "var(--term-surface)",
  border: "1px solid var(--term-border-strong)",
  borderRadius: "8px",
  fontSize: "var(--text-12)",
  color: "var(--term-fg)",
  boxShadow: "var(--shadow-pop)",
} as const;

export { TOOLTIP_STYLE };

const LEGEND_STYLE = { fontSize: "var(--text-12)", color: "var(--term-subtle)" } as const;

function fmtCrAxis(v: number): string {
  if (Math.abs(v) >= 100000) return `${(v / 100000).toFixed(1)}L`;
  if (Math.abs(v) >= 1000) return `${(v / 1000).toFixed(0)}k`;
  return String(Math.round(v));
}

export function ChartFrame({
  title,
  children,
  height = 220,
  note,
}: {
  title: string;
  children: React.ReactNode;
  height?: number;
  note?: string;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(0);

  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setWidth(el.offsetWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const chart =
    width > 60 && React.isValidElement(children)
      ? React.cloneElement(children as React.ReactElement<{ width?: number; height?: number }>, {
          width: Math.max(width - 4, 80),
          height: height - 6,
        })
      : null;

  return (
    <div className="rounded-md border border-term-border bg-term-inset p-3">
      <div className="mb-1 text-13 font-medium uppercase tracking-wider text-term-subtle">{title}</div>
      <div ref={ref} style={{ height }}>
        {chart}
      </div>
      {note && <p className="mt-1 text-12 text-term-faint">{note}</p>}
    </div>
  );
}

export function RevenueProfitChart({
  data,
  width,
  height,
}: {
  data: { fiscalYear: string; revenue?: number | null; pat?: number | null }[];
  width?: number;
  height?: number;
}) {
  const rows = data.map((d) => ({
    fy: d.fiscalYear,
    Revenue: d.revenue,
    PAT: d.pat,
  }));
  const p = useChartPalette();
  return (
    <ComposedChart data={rows} width={width} height={height} margin={{ top: 4, right: 4, left: -8, bottom: 0 }}>
      <CartesianGrid stroke={p.grid} vertical={false} />
      <XAxis dataKey="fy" tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: p.grid }} />
      <YAxis tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={false} tickFormatter={fmtCrAxis} width={44} />
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => (typeof v === "number" ? `₹${v.toLocaleString("en-IN")} cr` : "—")} />
      <Legend wrapperStyle={LEGEND_STYLE} />
      <Bar dataKey="Revenue" fill={p.teal} fillOpacity={0.75} radius={[2, 2, 0, 0]} maxBarSize={26} />
      <Line dataKey="PAT" stroke={p.amber} strokeWidth={2} dot={false} connectNulls />
      <ReferenceLine y={0} stroke={p.slate} strokeOpacity={0.5} />
    </ComposedChart>
  );
}

export function ReturnChart({
  data,
  metricLabel,
  showRoic = false,
  width,
  height,
}: {
  data: { fiscalYear: string; rocePct?: number | null; roicPct?: number | null; roePct?: number | null }[];
  metricLabel: string;
  showRoic?: boolean;
  width?: number;
  height?: number;
}) {
  const rows = data.map((d) => ({
    fy: d.fiscalYear,
    [metricLabel]: d.rocePct ?? d.roePct,
    ...(showRoic ? { ROIC: d.roicPct } : {}),
  }));
  const p = useChartPalette();
  return (
    <ComposedChart data={rows} width={width} height={height} margin={{ top: 4, right: 4, left: -8, bottom: 0 }}>
      <CartesianGrid stroke={p.grid} vertical={false} />
      <XAxis dataKey="fy" tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: p.grid }} />
      <YAxis tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={false} width={34} unit="%" />
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => (typeof v === "number" ? `${v.toFixed(1)}%` : "—")} />
      <Legend wrapperStyle={LEGEND_STYLE} />
      <Line dataKey={metricLabel} stroke={p.emerald} strokeWidth={2} dot={{ r: 2, fill: p.emerald }} connectNulls />
      {showRoic && <Line dataKey="ROIC" stroke={p.teal} strokeWidth={1.5} strokeDasharray="4 3" dot={false} connectNulls />}
      <ReferenceLine
        y={15}
        stroke={p.amber}
        strokeDasharray="5 4"
        label={{ value: "Saurabh Mukherjea 15%", fill: p.amber, fontSize: 10, position: "insideTopRight" }}
      />
      <ReferenceLine y={0} stroke={p.slate} strokeOpacity={0.4} />
    </ComposedChart>
  );
}

export function CashFlowChart({
  data,
  width,
  height,
}: {
  data: { fiscalYear: string; cfo?: number | null; pat?: number | null; fcf?: number | null }[];
  width?: number;
  height?: number;
}) {
  const rows = data.map((d) => ({ fy: d.fiscalYear, CFO: d.cfo, PAT: d.pat, FCF: d.fcf }));
  const p = useChartPalette();
  return (
    <ComposedChart data={rows} width={width} height={height} margin={{ top: 4, right: 4, left: -8, bottom: 0 }}>
      <CartesianGrid stroke={p.grid} vertical={false} />
      <XAxis dataKey="fy" tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: p.grid }} />
      <YAxis tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={false} tickFormatter={fmtCrAxis} width={44} />
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => (typeof v === "number" ? `₹${v.toLocaleString("en-IN")} cr` : "—")} />
      <Legend wrapperStyle={LEGEND_STYLE} />
      <Bar dataKey="CFO" fill={p.teal} fillOpacity={0.75} radius={[2, 2, 0, 0]} maxBarSize={22} />
      <Bar dataKey="FCF" fill={p.slate} fillOpacity={0.5} radius={[2, 2, 0, 0]} maxBarSize={22} />
      <Line dataKey="PAT" stroke={p.amber} strokeWidth={2} dot={false} connectNulls />
      <ReferenceLine y={0} stroke={p.slate} strokeOpacity={0.5} />
    </ComposedChart>
  );
}

export function BalanceSheetChart({
  data,
  width,
  height,
}: {
  data: { fiscalYear: string; equity?: number | null; totalDebt?: number | null }[];
  width?: number;
  height?: number;
}) {
  const rows = data.map((d) => ({ fy: d.fiscalYear, "Net worth": d.equity, Debt: d.totalDebt }));
  const p = useChartPalette();
  return (
    <ComposedChart data={rows} width={width} height={height} margin={{ top: 4, right: 4, left: -8, bottom: 0 }}>
      <CartesianGrid stroke={p.grid} vertical={false} />
      <XAxis dataKey="fy" tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: p.grid }} />
      <YAxis tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={false} tickFormatter={fmtCrAxis} width={44} />
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => (typeof v === "number" ? `₹${v.toLocaleString("en-IN")} cr` : "—")} />
      <Legend wrapperStyle={LEGEND_STYLE} />
      <Bar dataKey="Net worth" fill={p.emerald} fillOpacity={0.75} radius={[2, 2, 0, 0]} maxBarSize={22} />
      <Bar dataKey="Debt" fill={p.rose} fillOpacity={0.65} radius={[2, 2, 0, 0]} maxBarSize={22} />
      <ReferenceLine y={0} stroke={p.slate} strokeOpacity={0.5} />
    </ComposedChart>
  );
}

export function MarginChart({
  data,
  width,
  height,
}: {
  data: { fiscalYear: string; ebitdaMarginPct?: number | null; netMarginPct?: number | null }[];
  width?: number;
  height?: number;
}) {
  const rows = data.map((d) => ({ fy: d.fiscalYear, "EBITDA margin": d.ebitdaMarginPct, "Net margin": d.netMarginPct }));
  const p = useChartPalette();
  return (
    <ComposedChart data={rows} width={width} height={height} margin={{ top: 4, right: 4, left: -8, bottom: 0 }}>
      <CartesianGrid stroke={p.grid} vertical={false} />
      <XAxis dataKey="fy" tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: p.grid }} />
      <YAxis tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={false} width={34} unit="%" />
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => (typeof v === "number" ? `${v.toFixed(1)}%` : "—")} />
      <Legend wrapperStyle={LEGEND_STYLE} />
      <Line dataKey="EBITDA margin" stroke={p.teal} strokeWidth={2} dot={false} connectNulls />
      <Line dataKey="Net margin" stroke={p.amber} strokeWidth={1.5} dot={false} connectNulls />
      <ReferenceLine y={0} stroke={p.slate} strokeOpacity={0.4} />
    </ComposedChart>
  );
}

export function PromoterChart({
  data,
  width,
  height,
}: {
  data: { fiscalYear: string; promoterHolding?: number | null; promoterPledge?: number | null }[];
  width?: number;
  height?: number;
}) {
  const rows = data.map((d) => ({ fy: d.fiscalYear, "Promoter holding": d.promoterHolding, "Pledge (% of holding)": d.promoterPledge }));
  const p = useChartPalette();
  return (
    <ComposedChart data={rows} width={width} height={height} margin={{ top: 4, right: 4, left: -8, bottom: 0 }}>
      <CartesianGrid stroke={p.grid} vertical={false} />
      <XAxis dataKey="fy" tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={{ stroke: p.grid }} />
      <YAxis tick={{ fill: p.axis, fontSize: 12 }} tickLine={false} axisLine={false} width={34} unit="%" />
      <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v) => (typeof v === "number" ? `${v.toFixed(1)}%` : "—")} />
      <Legend wrapperStyle={LEGEND_STYLE} />
      <Line dataKey="Promoter holding" stroke={p.teal} strokeWidth={2} dot={{ r: 2, fill: p.teal }} connectNulls />
      <Line dataKey="Pledge (% of holding)" stroke={p.rose} strokeWidth={1.5} strokeDasharray="4 3" dot={false} connectNulls />
    </ComposedChart>
  );
}

type ChartTone = "teal" | "emerald" | "amber" | "rose" | "slate";
const TONE_HUES: ChartTone[] = ["teal", "emerald", "amber", "rose", "slate"];

function toneHex(p: { teal: string; emerald: string; amber: string; rose: string; slate: string }, tone: ChartTone): string {
  return p[tone];
}

function fmtRsCompact(v: number): string {
  if (Math.abs(v) >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (Math.abs(v) >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  if (Math.abs(v) >= 1e3) return `₹${(v / 1e3).toFixed(1)}k`;
  return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
}

function ChartEmptyNote({ note, height }: { note: string; height: number }) {
  return (
    <div
      className="flex items-center justify-center rounded-md border border-dashed border-term-border bg-term-inset/40 px-4 text-center"
      style={{ height }}
      role="status"
    >
      <p className="text-13 leading-relaxed text-term-subtle">{note}</p>
    </div>
  );
}

export interface DonutSlice {
  label: string;

  value: number | null;
  tone?: ChartTone;
}

export function DonutChart({
  slices,
  centerLabel,
  centerValue,
  height = 190,
  width,
  fmtValue = fmtRsCompact,
  emptyNote = "No allocation to show yet — nothing is fabricated to fill this chart.",
}: {
  slices: DonutSlice[];
  centerLabel?: string;
  centerValue?: string;
  height?: number;
  width?: number;
  fmtValue?: (v: number) => string;
  emptyNote?: string;
}) {
  const p = useChartPalette();
  const real = slices.filter((s) => s.value !== null && s.value > 0) as (DonutSlice & { value: number })[];
  const total = real.reduce((a, s) => a + s.value, 0);
  if (real.length === 0 || total <= 0) return <ChartEmptyNote note={emptyNote} height={height} />;

  const data = real.map((s, i) => ({
    name: s.label,
    value: s.value,
    fill: toneHex(p, s.tone ?? TONE_HUES[i % TONE_HUES.length]),
  }));
  const outer = Math.min(width ?? 240, 320);
  const inner = Math.max(Math.round(outer * 0.62), 40);

  return (
    <div className="flex flex-wrap items-center gap-4" style={{ minHeight: height }}>
      <div className="relative shrink-0" style={{ width: outer, height: outer }} aria-hidden>
        <PieChart width={outer} height={outer}>
          <Pie
            data={data}
            dataKey="value"
            nameKey="name"
            cx="50%"
            cy="50%"
            innerRadius={inner / 2}
            outerRadius={outer / 2}
            paddingAngle={2}
            strokeWidth={0}
            isAnimationActive={false}
          >
            {data.map((d) => (
              <Cell key={d.name} fill={d.fill} />
            ))}
          </Pie>
          <Tooltip
            contentStyle={TOOLTIP_STYLE}
            formatter={(v: number, name: string) => [`${fmtValue(v)} (${((v / total) * 100).toFixed(1)}%)`, name]}
          />
        </PieChart>
        {(centerValue || centerLabel) && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            {centerValue && <span className="font-mono text-15 font-semibold tabular-nums text-term-fg">{centerValue}</span>}
            {centerLabel && <span className="mt-1 text-12 text-term-faint">{centerLabel}</span>}
          </div>
        )}
      </div>
      <ul className="min-w-35 flex-1 space-y-2">
        {slices.map((s, i) => {
          const tone = s.tone ?? TONE_HUES[i % TONE_HUES.length];
          const pct = s.value && total > 0 ? (s.value / total) * 100 : null;
          return (
            <li key={s.label} className="flex items-center gap-2 text-13">
              <span className="h-3 w-3 shrink-0 rounded-sm" style={{ background: toneHex(p, tone) }} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-term-muted" title={s.label}>{s.label}</span>
              <span className="shrink-0 font-mono tabular-nums text-term-fg">
                {s.value === null ? "—" : fmtValue(s.value)}
              </span>
              <span className="w-12 shrink-0 text-right font-mono tabular-nums text-term-faint">
                {pct === null ? "—" : `${pct.toFixed(1)}%`}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function DrawdownChart({
  data,
  xKey,
  ddKey,
  height = 160,
  width,
  emptyNote = "Drawdown needs at least three stored snapshots — it fills in automatically as daily snapshots accumulate.",
}: {
  data: Record<string, number | string | null | undefined>[];
  xKey: string;

  ddKey: string;
  height?: number;
  width?: number;
  emptyNote?: string;
}) {
  const p = useChartPalette();
  const rows = data
    .map((d) => ({
      x: d[xKey] as string,
      dd: typeof d[ddKey] === "number" && Number.isFinite(d[ddKey]) ? (d[ddKey] as number) : null,
    }))
    .filter((r) => r.dd !== null);
  if (rows.length < 3) return <ChartEmptyNote note={emptyNote} height={height} />;

  return (
    <AreaChart data={rows} width={width} height={height} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
      <defs>
        <linearGradient id="ddFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={p.rose} stopOpacity={0.28} />
          <stop offset="100%" stopColor={p.rose} stopOpacity={0.05} />
        </linearGradient>
      </defs>
      <CartesianGrid stroke={p.grid} vertical={false} />
      <XAxis dataKey="x" tick={{ fill: p.axis, fontSize: 11 }} tickLine={false} axisLine={{ stroke: p.grid }} minTickGap={28} />
      <YAxis
        tick={{ fill: p.axis, fontSize: 11 }}
        tickLine={false}
        axisLine={false}
        width={44}
        domain={[(dataMin: number) => Math.floor(dataMin * 1.15 - 0.5), 0]}
        tickFormatter={(v: number) => (Number.isFinite(v) ? `${v.toFixed(0)}%` : "—")}
      />
      <Tooltip
        contentStyle={TOOLTIP_STYLE}
        formatter={(v: number) => (typeof v === "number" && Number.isFinite(v) ? `${v.toFixed(1)}% below peak` : "—")}
      />
      <ReferenceLine y={0} stroke={p.slate} strokeOpacity={0.5} />
      <Area dataKey="dd" stroke={p.rose} strokeWidth={1.5} fill="url(#ddFill)" isAnimationActive={false} connectNulls />
    </AreaChart>
  );
}
