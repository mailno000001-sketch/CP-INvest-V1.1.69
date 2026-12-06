"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { fmtPrice } from "@/lib/format";
import { useChartPalette } from "./charts";

export interface ChartPt {
  date: string;
  close: number;
}

export function PriceChart({ points, height = 200, className }: { points: ChartPt[]; height?: number; className?: string }) {
  const [hover, setHover] = React.useState<{ x: number; pt: ChartPt; idx: number } | null>(null);
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const [width, setWidth] = React.useState(600);

  const gradId = `liveAreaFill-${React.useId().replace(/[^a-zA-Z0-9-]/g, "")}`;
  const p = useChartPalette();

  React.useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setWidth(Math.max(240, e.contentRect.width));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  if (points.length < 2) return <p className="py-8 text-center text-xs text-term-subtle">Not enough data.</p>;

  const W = width;
  const H = height;
  const padL = 6;
  const padR = 54;
  const padT = 8;
  const padB = 18;

  const closes = points.map((p) => p.close);
  const min = Math.min(...closes);
  const max = Math.max(...closes);
  const span = max - min || 1;

  const x = (i: number) => padL + (i / (points.length - 1)) * (W - padL - padR);
  const y = (v: number) => padT + (1 - (v - min) / span) * (H - padT - padB);

  const up = closes[closes.length - 1] >= closes[0];
  const stroke = up ? p.emerald : p.rose;

  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.close).toFixed(1)}`).join(" ");
  const areaPath = `${linePath} L${x(points.length - 1).toFixed(1)},${(H - padB).toFixed(1)} L${x(0).toFixed(1)},${(H - padB).toFixed(1)} Z`;

  const first = points[0];
  const last = points[points.length - 1];

  const chgPct = first.close > 0 ? ((last.close - first.close) / first.close) * 100 : null;

  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "2-digit", timeZone: "Asia/Kolkata" });

  return (
    <div ref={wrapRef} className={cn("relative w-full", className)}>
      <div className="pointer-events-none absolute right-14 top-1 z-10 font-mono text-12 tabular-nums">
        <span className={up ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300"}>
          {fmtPrice(last.close)}
          {chgPct === null ? " · range change not computable (zero base close)" : ` · ${chgPct >= 0 ? "+" : ""}${chgPct.toFixed(1)}% over range`}
        </span>
      </div>
      <svg
        width="100%"
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Price chart from ${fmtDate(first.date)} to ${fmtDate(last.date)}, close ${fmtPrice(last.close)}`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const rect = (e.currentTarget as SVGSVGElement).getBoundingClientRect();
          const px = ((e.clientX - rect.left) / rect.width) * W;
          const rel = (px - padL) / (W - padL - padR);
          const idx = Math.round(rel * (points.length - 1));
          if (idx >= 0 && idx < points.length) setHover({ x: x(idx), pt: points[idx], idx });
        }}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
            <stop offset="100%" stopColor={stroke} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const gy = padT + f * (H - padT - padB);
          const val = max - f * span;
          return (
            <g key={f}>
              <line x1={padL} x2={W - padR} y1={gy} y2={gy} stroke="currentColor" className="text-term-border" strokeWidth="0.5" />
              <text x={W - padR + 6} y={gy + 3} className="fill-term-faint font-mono" fontSize="9">
                {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val.toFixed(0)}
              </text>
            </g>
          );
        })}
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path d={linePath} fill="none" stroke={stroke} strokeWidth="1.6" strokeLinejoin="round" />
        <circle cx={x(points.length - 1)} cy={y(last.close)} r="2.8" fill={stroke} />
        {[0, Math.floor(points.length / 2), points.length - 1].map((i, k) => (
          <text key={k} x={Math.min(W - padR - 30, Math.max(padL, x(i) - 18))} y={H - 5} className="fill-term-faint font-mono" fontSize="9">
            {fmtDate(points[i].date)}
          </text>
        ))}
        {hover && (
          <g pointerEvents="none">
            <line x1={hover.x} x2={hover.x} y1={padT} y2={H - padB} stroke="currentColor" className="text-term-border-strong" strokeWidth="0.75" strokeDasharray="3,3" />
            <circle cx={hover.x} cy={y(hover.pt.close)} r="3.2" fill={stroke} stroke="var(--term-surface)" strokeWidth="1" />
          </g>
        )}
      </svg>
      {hover && (
        <div
          className="pointer-events-none absolute top-6 left-2 z-10 rounded-md border border-term-border bg-term-surface px-2 py-1 font-mono text-12 tabular-nums shadow"
          aria-hidden
        >
          <span className="text-term-subtle">{fmtDate(hover.pt.date)}</span> <span className="font-semibold text-term-fg">{fmtPrice(hover.pt.close)}</span>
        </div>
      )}
    </div>
  );
}
