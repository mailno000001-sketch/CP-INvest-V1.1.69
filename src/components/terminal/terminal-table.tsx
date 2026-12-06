"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, Inbox, RotateCcw } from "lucide-react";

function sortValueOf<T>(row: T, key: string, columns: TerminalColumn<T>[]): number | string | null {
  const col = columns.find((c) => c.key === key);
  if (!col?.sortValue) return null;
  const v = col.sortValue(row);
  if (v === undefined) return null;
  return v;
}

export function sortRows<T>(
  rows: T[],
  columns: TerminalColumn<T>[],
  sortKey: string | null,
  sortDir: "asc" | "desc",
  getRowKey: (row: T) => string
): T[] {
  const out = [...rows];
  if (!sortKey) return out;
  out.sort((a, b) => {
    const va = sortValueOf(a, sortKey, columns);
    const vb = sortValueOf(b, sortKey, columns);
    const aNull = va === null || va === undefined;
    const bNull = vb === null || vb === undefined;
    if (aNull && bNull) return getRowKey(a).localeCompare(getRowKey(b));
    if (aNull) return 1;
    if (bNull) return -1;
    let cmp: number;
    if (typeof va === "number" && typeof vb === "number") cmp = va - vb;
    else cmp = String(va).localeCompare(String(vb));
    if (cmp === 0) return getRowKey(a).localeCompare(getRowKey(b));
    return sortDir === "asc" ? cmp : -cmp;
  });
  return out;
}

export function useTerminalSort<T>(
  columns: TerminalColumn<T>[],
  getRowKey: (row: T) => string,
  initialKey: string | null = null,
  initialDir: "asc" | "desc" = "desc"
) {
  const [sortKey, setSortKey] = React.useState<string | null>(initialKey);
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">(initialDir);
  const onSort = React.useCallback((key: string) => {

    if (sortKey === key) {
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
      return;
    }

    const col = columns.find((c) => c.key === key);
    setSortKey(key);
    setSortDir(col?.sortType === "text" ? "asc" : "desc");
  }, [columns, sortKey]);
  const sorted = React.useCallback(
    (rows: T[]) => sortRows(rows, columns, sortKey, sortDir, getRowKey),
    [columns, sortKey, sortDir, getRowKey]
  );
  return { sortKey, sortDir, onSort, sorted };
}

export interface TerminalColumn<T> {
  key: string;
  label: React.ReactNode;

  sortable?: boolean;

  sortType?: "text" | "number";
  align?: "left" | "right" | "center";
  headerTitle?: string;

  render: (row: T) => React.ReactNode;

  sortValue?: (row: T) => number | string | null | undefined;

  className?: string;
}

export function TerminalTable<T>({
  columns,
  rows,
  getRowKey,
  sortKey,
  sortDir,
  onSort,
  loading = false,
  error = null,
  onRetry,
  emptyState,
  onRowClick,
  rowTitle,

  expandableRow,
  showMoreStep = 200,
  showAll = false,
  footerNote,
  exportSlot,
  minWidth,
  className,
  ariaLabel,
}: {
  columns: TerminalColumn<T>[];
  rows: T[];
  getRowKey: (row: T) => string;
  sortKey?: string | null;
  sortDir?: "asc" | "desc";
  onSort?: (key: string) => void;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyState?: React.ReactNode;
  onRowClick?: (row: T) => void;
  rowTitle?: (row: T) => string;

  expandableRow?: (row: T) => React.ReactNode;

  showMoreStep?: number;

  showAll?: boolean;
  footerNote?: React.ReactNode;
  exportSlot?: React.ReactNode;
  minWidth?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const [visibleCount, setVisibleCount] = React.useState(showMoreStep);

  const rowSignature = `${rows.length}:${sortKey ?? ""}:${sortDir ?? ""}`;
  const [prevSig, setPrevSig] = React.useState(rowSignature);
  if (prevSig !== rowSignature) {
    setPrevSig(rowSignature);
    setVisibleCount(showMoreStep);
  }
  const [expandedKeys, setExpandedKeys] = React.useState<Set<string>>(new Set());
  const toggleExpanded = React.useCallback((key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const visible = showAll ? rows : rows.slice(0, visibleCount);
  const colCount = columns.length + (expandableRow ? 1 : 0);

  return (
    <div className={cn("space-y-2", className)}>
      <div className="overflow-x-auto rounded-lg border border-term-border bg-term-surface">
        <table className="w-full" style={minWidth ? { minWidth } : undefined} aria-label={ariaLabel}>
          <thead className="sticky top-0 z-10 bg-term-surface">
            <tr className="border-b border-term-border">
              {expandableRow && (
                <th scope="col" className="w-8 px-2 py-3" aria-label="Expand row" />
              )}
              {columns.map((col) => {
                const sortable = !!col.sortable && !!onSort && !!col.sortValue;
                const isSorted = sortKey === col.key;
                const ariaSort = isSorted ? (sortDir === "asc" ? "ascending" : "descending") : undefined;
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={ariaSort}
                    title={col.headerTitle}
                    className={cn(
                      "whitespace-nowrap px-3 py-3 text-11 font-semibold uppercase tracking-wider text-term-faint",
                      col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left",
                      col.className
                    )}
                  >
                    {sortable ? (
                      <button
                        type="button"
                        onClick={() => onSort(col.key)}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md px-1 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                          isSorted ? "text-term-fg" : "text-term-faint hover:text-term-muted",
                          col.align === "right" && "flex-row-reverse"
                        )}
                      >
                        {col.label}
                        {isSorted ? (
                          sortDir === "asc" ? (
                            <ArrowUp className="h-3 w-3" aria-hidden />
                          ) : (
                            <ArrowDown className="h-3 w-3" aria-hidden />
                          )
                        ) : (
                          <ArrowUpDown className="h-3 w-3 opacity-40" aria-hidden />
                        )}
                      </button>
                    ) : (
                      col.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: 6 }).map((_, i) => (
                <tr key={`sk-${i}`} className="border-b border-term-border/40 last:border-0">
                  {columns.map((col, j) => (
                    <td key={col.key} className={cn("px-3 py-3", col.align === "right" && "text-right")}>
                      <div
                        className="h-4 animate-pulse rounded-md bg-term-inset"
                        style={{ animationDelay: `${-(i * 150 + j * 40)}ms`, width: j === 0 ? "70%" : "40%" }}
                        aria-hidden
                      />
                    </td>
                  ))}
                </tr>
              ))
            ) : error ? (
              <tr>
                <td colSpan={colCount} className="px-4 py-8">
                  <div className="flex flex-col items-start gap-2 text-13 text-rose-700 dark:text-rose-300" role="alert">
                    <span>{error}</span>
                    {onRetry && (
                      <button
                        type="button"
                        onClick={onRetry}
                        className="inline-flex items-center gap-2 rounded-md border border-term-border px-2 py-1 text-12 text-term-fg transition-colors hover:bg-term-inset/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden /> Try again
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={colCount} className="px-4 py-8">
                  <div className="flex flex-col items-center gap-2 text-center" role="status">
                    <Inbox className="h-5 w-5 text-term-faint" aria-hidden />
                    <div className="max-w-md text-13 leading-relaxed text-term-subtle">
                      {emptyState ?? "Nothing here yet — no data was fabricated to fill this table."}
                    </div>
                  </div>
                </td>
              </tr>
            ) : (
              visible.map((row) => {
                const key = getRowKey(row);
                const clickable = !!onRowClick;
                const expanded = expandableRow ? expandedKeys.has(key) : false;
                return (
                  <React.Fragment key={key}>
                  <tr
                    onClick={clickable ? () => onRowClick!(row) : undefined}
                    onKeyDown={
                      clickable
                        ? (e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              onRowClick!(row);
                            }
                          }
                        : undefined
                    }
                    tabIndex={clickable ? 0 : undefined}
                    title={rowTitle ? rowTitle(row) : undefined}
                    className={cn(
                      "border-b border-term-border/40 last:border-0",
                      clickable &&
                        "cursor-pointer hover:bg-term-inset/40 focus-visible:outline-none focus-visible:bg-term-inset/60 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                    )}
                  >
                    {expandableRow && (
                      <td className="px-2 py-3">
                        <button
                          type="button"
                          onClick={() => toggleExpanded(key)}
                          aria-expanded={expanded}
                          aria-label={expanded ? "Collapse details" : "Expand details"}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-md text-term-faint transition-colors hover:bg-term-inset hover:text-term-fg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <ChevronDown className={cn("h-4 w-4 transition-transform", expanded && "rotate-180")} aria-hidden />
                        </button>
                      </td>
                    )}
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={cn(
                          "whitespace-nowrap px-3 py-3 text-13 text-term-muted",
                          col.align === "right" && "text-right tabular-nums",
                          col.align === "center" && "text-center"
                        )}
                      >
                        {col.render(row)}
                      </td>
                    ))}
                  </tr>
                  {expandableRow && expanded && (
                    <tr className="border-b border-term-border/40">
                      <td colSpan={colCount} className="bg-term-inset/30 px-4 py-4">
                        {expandableRow(row)}
                      </td>
                    </tr>
                  )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {(footerNote || exportSlot || (!loading && !error && rows.length > visible.length)) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <p className="text-12 text-term-faint">
            {footerNote ?? `Showing ${visible.length.toLocaleString("en-IN")} of ${rows.length.toLocaleString("en-IN")} rows`}
          </p>
          <div className="flex items-center gap-2">
            {!loading && !error && !showAll && rows.length > visible.length && (
              <>
                <button
                  type="button"
                  onClick={() => setVisibleCount((c) => c + showMoreStep)}
                  className="rounded-md border border-term-border px-2 py-1 text-12 text-term-muted transition-colors hover:bg-term-inset/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  Show {Math.min(showMoreStep, rows.length - visible.length).toLocaleString("en-IN")} more
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleCount(rows.length)}
                  className="rounded-md border border-term-border px-2 py-1 text-12 text-term-faint transition-colors hover:bg-term-inset/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  Show all {rows.length.toLocaleString("en-IN")}
                </button>
              </>
            )}
            {exportSlot}
          </div>
        </div>
      )}
    </div>
  );
}
