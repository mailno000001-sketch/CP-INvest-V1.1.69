"use client";

import * as React from "react";
import { AlertCircle } from "lucide-react";

export function fmtDateKey(dateKey: string | null | undefined): string {
  if (!dateKey) return "—";
  const d = new Date(`${dateKey}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateKey;
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export function PanelErrorNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-13 text-rose-700 dark:text-rose-300">
      <AlertCircle className="mt-1 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

export function PanelEmptyNote({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-term-border bg-term-inset/30 p-3 text-13 text-term-faint">{children}</div>
  );
}
