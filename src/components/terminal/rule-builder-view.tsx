"use client";

import * as React from "react";
import type {
  CustomCondition,
  CustomMetricDef,
  CustomNode,
  CustomScreenResponse,
} from "@/lib/engine/types";
import { CUSTOM_METRICS, describeNode, metricDef } from "@/lib/engine/custom-filter";
import { cn } from "@/lib/utils";
import { fmtCr, fmtPct, fmtX, saurabhMukherjeaTone } from "@/lib/format";
import { MetricCell } from "./ui-bits";
import { Filter, Play, Plus, RotateCcw, Trash2, Loader2, ChevronDown } from "lucide-react";
import { ViewHeader } from "./view-header";

type Op = CustomCondition["op"];

interface CondRow {
  id: number;
  metric: string;
  op: Op;
  value: string;
  value2: string;
  enumValue: string;
}

interface Group {
  id: number;
  comb: "and" | "or";
  not: boolean;
  rows: CondRow[];
}

let idSeed = 0;
const id = () => ++idSeed;

const NUMERIC_OPS: { v: Op; l: string }[] = [
  { v: ">", l: ">" },
  { v: ">=", l: "≥" },
  { v: "<", l: "<" },
  { v: "<=", l: "≤" },
  { v: "=", l: "=" },
  { v: "!=", l: "≠" },
  { v: "between", l: "between" },
];

const ENUM_OPS: { v: Op; l: string }[] = [
  { v: "is", l: "is" },
  { v: "is not", l: "is not" },
];

const METRIC_GROUPS: { group: string; defs: CustomMetricDef[] }[] = CUSTOM_METRICS.reduce<{ group: string; defs: CustomMetricDef[] }[]>(
  (acc, m) => {
    const last = acc[acc.length - 1];
    if (last && last.group === m.group) last.defs.push(m);
    else acc.push({ group: m.group, defs: [m] });
    return acc;
  },
  []
);

const DRAFT_KEY = "cc-rule-builder-draft-v1";

interface Draft {
  top: "and" | "or";
  groups: Group[];
}

function reviveDraft(raw: string | null): Draft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<Draft> | null;
    if (!parsed || typeof parsed !== "object") return null;
    const top = parsed.top === "or" ? "or" : "and";
    if (!Array.isArray(parsed.groups)) return null;
    const groups: Group[] = [];
    let maxId = 0;
    for (const g of parsed.groups.slice(0, 12)) {
      if (!g || typeof g !== "object" || !Array.isArray(g.rows)) continue;
      const gid = typeof g.id === "number" ? g.id : id();
      maxId = Math.max(maxId, gid);
      const rows: CondRow[] = [];
      for (const r of g.rows.slice(0, 20)) {
        if (!r || typeof r !== "object" || !metricDef(String(r.metric ?? ""))) continue;
        const rid = typeof r.id === "number" ? r.id : id();
        maxId = Math.max(maxId, rid);
        rows.push({
          id: rid,
          metric: String(r.metric),
          op: (r.op as Op) ?? ">",
          value: String(r.value ?? ""),
          value2: String(r.value2 ?? ""),
          enumValue: String(r.enumValue ?? ""),
        });
      }
      groups.push({ id: gid, comb: g.comb === "or" ? "or" : "and", not: g.not === true, rows });
    }
    if (groups.length === 0) return null;
    idSeed = Math.max(idSeed, maxId);
    return { top, groups };
  } catch {
    return null;
  }
}

function saveDraft(d: Draft): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(d));
  } catch {
  }
}

function clearDraft(): void {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
  }
}

function isNum(s: string): boolean {
  const t = s.trim();
  return t !== "" && Number.isFinite(Number(t));
}

function rowComplete(r: CondRow): boolean {
  const def = metricDef(r.metric);
  if (!def) return false;
  if (def.kind === "enum") {
    return (r.op === "is" || r.op === "is not") && r.enumValue !== "";
  }
  if (r.op === "is" || r.op === "is not") return false;
  if (r.op === "between") return isNum(r.value) && isNum(r.value2);
  return [">", ">=", "<", "<=", "=", "!="].includes(r.op) && isNum(r.value);
}

function toCondition(r: CondRow): CustomCondition {
  const def = metricDef(r.metric)!;
  if (def.kind === "enum") {
    return { metric: r.metric, op: r.op as "is" | "is not", enumValue: r.enumValue };
  }
  if (r.op === "between") {
    return { metric: r.metric, op: "between", value: Number(r.value), value2: Number(r.value2) };
  }
  return { metric: r.metric, op: r.op as CustomCondition["op"], value: Number(r.value) };
}

function buildTree(top: "and" | "or", groups: Group[]): CustomNode | null {
  const groupNodes: CustomNode[] = [];
  for (const g of groups) {
    const conds = g.rows.filter(rowComplete).map((r) => ({ type: "condition" as const, condition: toCondition(r) }));
    if (conds.length === 0) continue;
    const inner: CustomNode = conds.length === 1 ? conds[0] : { type: g.comb, children: conds };
    groupNodes.push(g.not ? { type: "not", child: inner } : inner);
  }
  if (groupNodes.length === 0) return null;
  return groupNodes.length === 1 ? groupNodes[0] : { type: top, children: groupNodes };
}

interface PresetSpec {
  label: string;
  title: string;
  groups: { comb: "and" | "or"; not?: boolean; rows: Omit<CondRow, "id">[] }[];
}

const PRESETS: PresetSpec[] = [
  {
    label: "Worked example",
    title:
      "ROCE above 20% · revenue growth (5y) above 12% · debt/equity below 0.5 · cash conversion above 0.9 · P/E below 25 · promoter pledge 0 — every condition must hold",
    groups: [
      {
        comb: "and",
        rows: [
          { metric: "roce", op: ">", value: "20", value2: "", enumValue: "" },
          { metric: "revenueCagr5y", op: ">", value: "12", value2: "", enumValue: "" },
          { metric: "debtToEquity", op: "<", value: "0.5", value2: "", enumValue: "" },
          { metric: "cfoToPat", op: ">", value: "0.9", value2: "", enumValue: "" },
          { metric: "pe", op: "<", value: "25", value2: "", enumValue: "" },
          { metric: "promoterPledge", op: "=", value: "0", value2: "", enumValue: "" },
        ],
      },
    ],
  },
  {
    label: "Saurabh Mukherjea + value",
    title: "Saurabh Mukherjea verdict is SAURABH MUKHERJEA PASS (a full pass) and P/E below 30",
    groups: [
      {
        comb: "and",
        rows: [
          { metric: "coffeeCan", op: "is", value: "", value2: "", enumValue: "SAURABH MUKHERJEA PASS" },
          { metric: "pe", op: "<", value: "30", value2: "", enumValue: "" },
        ],
      },
    ],
  },
  {
    label: "Order-book compounders",
    title: "Order book ÷ revenue above 100% and ROCE above 15%",
    groups: [
      {
        comb: "and",
        rows: [
          { metric: "obToRevenuePct", op: ">", value: "100", value2: "", enumValue: "" },
          { metric: "roce", op: ">", value: "15", value2: "", enumValue: "" },
        ],
      },
    ],
  },
  {
    label: "Defensive + clean books",
    title: "Defensive Strength verdict is Pass and promoter pledge is 0",
    groups: [
      {
        comb: "or",
        rows: [
          { metric: "defensiveVerdict", op: "is", value: "", value2: "", enumValue: "PASS" },
          { metric: "defensiveVerdict", op: "is", value: "", value2: "", enumValue: "NEAR PASS" },
        ],
      },
      {
        comb: "and",
        rows: [
          { metric: "promoterPledge", op: "=", value: "0", value2: "", enumValue: "" },
        ],
      },
    ],
  },
];

function requiredText(c: CustomCondition): string {
  const def = metricDef(c.metric);
  const unit = def?.unit === "%" ? "%" : def?.unit ? ` ${def.unit}` : "";
  if (c.op === "is" || c.op === "is not") return `${c.op} ${c.enumValue ?? "—"}`;
  if (c.op === "between") return `between ${c.value ?? "—"}${unit} and ${c.value2 ?? "—"}${unit}`;
  return `${c.op} ${c.value ?? "—"}${unit}`;
}

function EvalStatus({ pass }: { pass: boolean | null }) {
  if (pass === null) {
    return (
      <span className="rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-12 font-semibold text-amber-700 dark:text-amber-300" title="No data — this condition can never silently pass">
        No data
      </span>
    );
  }
  return pass ? (
    <span className="rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-12 font-semibold text-emerald-700 dark:text-emerald-300">Pass</span>
  ) : (
    <span className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-12 font-semibold text-rose-700 dark:text-rose-300">Fail</span>
  );
}

export function RuleBuilderView({
  sectors,
  onSelect,
}: {
  sectors: string[];
  onSelect: (id: string) => void;
}) {
  const [top, setTop] = React.useState<"and" | "or">("and");
  const [groups, setGroups] = React.useState<Group[]>([{ id: 1, comb: "and", not: false, rows: [] }]);
  const [restored, setRestored] = React.useState(false);
  const [result, setResult] = React.useState<CustomScreenResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [expanded, setExpanded] = React.useState<string | null>(null);
  const [showAll, setShowAll] = React.useState(false);

  const [rbSort, setRbSort] = React.useState<"matched" | "name" | "ticker">("matched");

  React.useEffect(() => {
    const draft = reviveDraft(typeof window === "undefined" ? null : window.localStorage.getItem(DRAFT_KEY));
    if (draft) {
      setTop(draft.top);
      setGroups(draft.groups);
    }
    setRestored(true);
  }, []);
  React.useEffect(() => {
    if (restored) saveDraft({ top, groups });
  }, [restored, top, groups]);

  const tree = React.useMemo(() => buildTree(top, groups), [top, groups]);
  const incomplete = React.useMemo(
    () => groups.reduce((n, g) => n + g.rows.filter((r) => !rowComplete(r)).length, 0),
    [groups]
  );
  const canRun = tree !== null && incomplete === 0;

  const runReqRef = React.useRef(0);
  const run = React.useCallback((t: CustomNode | null) => {
    const reqId = ++runReqRef.current;
    setLoading(true);
    setError(null);
    setExpanded(null);
    fetch("/api/custom-screen", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tree: t }),
    })
      .then((r) => r.json())
      .then((d: CustomScreenResponse & { error?: string }) => {
        if (reqId !== runReqRef.current) return;
        if (d.error) {
          setError(d.error);
          setResult(null);
        } else {
          setResult(d);
        }
      })
      .catch(() => {
        if (reqId !== runReqRef.current) return;
        setError("Could not reach the custom-screen engine.");
      })
      .finally(() => {
        if (reqId === runReqRef.current) setLoading(false);
      });
  }, []);

  const addCondition = (gid: number) =>
    setGroups((gs) =>
      gs.map((g) =>
        g.id !== gid
          ? g
          : {
              ...g,
              rows: [...g.rows, { id: id(), metric: "roce", op: ">", value: "", value2: "", enumValue: "" }],
            }
      )
    );

  const removeCondition = (gid: number, rid: number) =>
    setGroups((gs) =>
      gs.map((g) => (g.id !== gid ? g : { ...g, rows: g.rows.filter((r) => r.id !== rid) }))
    );

  const patchCondition = (gid: number, rid: number, patch: Partial<CondRow>) =>
    setGroups((gs) =>
      gs.map((g) => (g.id !== gid ? g : { ...g, rows: g.rows.map((r) => (r.id !== rid ? r : { ...r, ...patch })) }))
    );

  const changeMetric = (gid: number, rid: number, metric: string) =>
    setGroups((gs) =>
      gs.map((g) => {
        if (g.id !== gid) return g;
        return {
          ...g,
          rows: g.rows.map((r) => {
            if (r.id !== rid) return r;
            const def = metricDef(metric);
            const isEnum = def?.kind === "enum";
            const op: Op = isEnum
              ? r.op === "is" || r.op === "is not"
                ? r.op
                : "is"
              : r.op === "is" || r.op === "is not"
                ? ">"
                : r.op;
            return { ...r, metric, op, value: "", value2: "", enumValue: "" };
          }),
        };
      })
    );

  const addGroup = () =>
    setGroups((gs) => [...gs, { id: id(), comb: "and", not: false, rows: [] }]);

  const removeGroup = (gid: number) => setGroups((gs) => gs.filter((g) => g.id !== gid));

  const patchGroup = (gid: number, patch: Partial<Group>) =>
    setGroups((gs) => gs.map((g) => (g.id !== gid ? g : { ...g, ...patch })));

  const applyPreset = (p: PresetSpec) => {
    setTop("and");
    setGroups(p.groups.map((g) => ({ id: id(), comb: g.comb, not: g.not ?? false, rows: g.rows.map((r) => ({ ...r, id: id() })) })));
    run(buildTree("and", p.groups.map((g) => ({ id: 0, comb: g.comb, not: g.not ?? false, rows: g.rows.map((r) => ({ ...r, id: 0 })) }))));
  };

  const reset = () => {
    setTop("and");
    setGroups([{ id: id(), comb: "and", not: false, rows: [] }]);
    setResult(null);
    setError(null);
    setShowAll(false);
    clearDraft();
  };

  const shown = React.useMemo(() => {
    if (!result) return [];
    const base = showAll ? result.rows : result.rows.filter((r) => r.matched);
    const arr = [...base];
    if (rbSort === "name")
      arr.sort((a, b) => a.row.name.localeCompare(b.row.name, "en") || a.row.ticker.localeCompare(b.row.ticker, "en"));
    else if (rbSort === "ticker") arr.sort((a, b) => a.row.ticker.localeCompare(b.row.ticker, "en"));
    else
      arr.sort((a, b) =>
        a.matched === b.matched ? a.row.name.localeCompare(b.row.name) : a.matched ? -1 : 1
      );
    return arr;
  }, [result, showAll, rbSort]);

  const enumValuesFor = (def: CustomMetricDef): string[] =>
    def.key === "sector" ? sectors : (def.values ?? []);

  const inputCls =
    "h-9 rounded-md border border-input bg-term-bg px-2 text-xs tabular-nums text-term-fg placeholder:text-term-faint focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

  return (
    <div className="space-y-4">
      <ViewHeader
        icon={<Filter className="h-5 w-5 text-teal-600 dark:text-teal-400" />}
        plain="Build your own filter: pick the numbers a company must have, then run it over the whole market."
        title="Rule Builder"
        subtitle="Your own screen, fully audited — combine engine metrics with AND / OR / NOT and run it over the whole universe."
        help="Pick any numbers you want (growth, returns, debt, price…) and the builder turns them into a filter for the whole market. EVERY result row expands to show what was required vs what the company actually has — pass, fail or no data. A custom rule only computes — it can never change an engine verdict."
      />

      <div className="rounded-lg border border-term-border bg-term-surface p-4">
        <p className="mb-3 rounded-md border border-term-border/70 bg-term-inset/40 px-3 py-2 text-13 leading-relaxed text-term-muted">
          ALL = every condition must be true. ANY = at least one is enough. NOT excludes the companies a group matches.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-13 font-medium text-term-faint">Start from a preset:</span>
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => applyPreset(p)}
              disabled={loading}
              title={p.title}
              className="rounded-md border border-term-border-strong px-2 py-1 text-13 font-medium text-term-subtle hover:border-teal-500/50 hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {p.label}
            </button>
          ))}
          <span
            className="ml-1 text-12 text-term-faint"
            title="Your rules are saved automatically in this browser and come back when you return. 'Clear' removes the saved draft."
          >
            Saved in this browser
          </span>
          <button
            type="button"
            onClick={reset}
            className="ml-auto inline-flex items-center gap-1 rounded-md border border-term-border-strong px-2 py-1 text-13 text-term-subtle hover:border-rose-500/50 hover:text-rose-700 dark:hover:text-rose-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            aria-label="Clear the builder"
          >
            <RotateCcw className="h-3 w-3" /> Clear
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <div className="inline-flex overflow-hidden rounded-md border border-term-border-strong" role="group" aria-label="Combine groups with AND or OR">
            {([
              ["and", "Match ALL groups (AND)", "ALL — a company must satisfy every group to match"],
              ["or", "Match ANY group (OR)", "ANY — matching any one group is enough"],
            ] as const).map(([v, l, hint]) => (
              <button
                key={v}
                type="button"
                onClick={() => setTop(v)}
                aria-pressed={top === v}
                title={hint}
                className={cn(
                  "px-3 py-2 text-13 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50",
                  top === v ? "bg-teal-500/15 text-teal-700 dark:text-teal-300" : "bg-term-surface text-term-subtle hover:text-term-fg"
                )}
              >
                {l}
              </button>
            ))}
          </div>
          <span className="text-13 text-term-faint">
            {groups.length} group{groups.length === 1 ? "" : "s"}
            {incomplete > 0 && (
              <span className="text-amber-700 dark:text-amber-300"> · {incomplete} incomplete condition{incomplete === 1 ? "" : "s"}</span>
            )}
          </span>
        </div>

        <div className="mt-3 space-y-2">
          {groups.map((g, gi) => (
            <React.Fragment key={g.id}>
              {gi > 0 && (
                <div className="py-1 text-center text-13 font-medium text-term-faint">
                  — {top === "and" ? "AND" : "OR"} —
                </div>
              )}
              <div className={cn("rounded-md border p-3", g.not ? "border-rose-500/30 bg-rose-500/5 dark:bg-rose-500/10" : "border-term-border bg-term-inset/30")}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-13 font-medium text-term-faint">Group {gi + 1}</span>
                  <div className="inline-flex overflow-hidden rounded-md border border-term-border-strong" role="group" aria-label={`Group ${gi + 1} combinator`}>
                    {([
                      ["and", "Match ALL of:", "ALL — every condition in this group must be true"],
                      ["or", "Match ANY of:", "ANY — at least one condition in this group must be true"],
                    ] as const).map(([v, l, hint]) => (
                      <button
                        key={v}
                        type="button"
                        onClick={() => patchGroup(g.id, { comb: v })}
                        aria-pressed={g.comb === v}
                        title={hint}
                        className={cn(
                          "px-3 py-1 text-13 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50",
                          g.comb === v ? "bg-teal-500/15 text-teal-700 dark:text-teal-300" : "bg-term-surface text-term-subtle hover:text-term-fg"
                        )}
                      >
                        {l}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => patchGroup(g.id, { not: !g.not })}
                    aria-pressed={g.not}
                    title="NOT — exclude the companies this group matches. If the data is missing, NOT counts it as not-matched (never as a pass)."
                    className={cn(
                      "rounded-md border px-2 py-1 text-12 font-bold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                      g.not
                        ? "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                        : "border-term-border-strong text-term-subtle hover:text-rose-700 dark:hover:text-rose-300"
                    )}
                  >
                    NOT
                  </button>
                  <span className="hidden text-12 text-term-faint sm:inline">exclude matches</span>
                  <button
                    type="button"
                    onClick={() => removeGroup(g.id)}
                    disabled={groups.length === 1 && g.rows.length === 0}
                    aria-label={`Remove group ${gi + 1}`}
                    className="ml-auto inline-flex items-center gap-1 rounded-md border border-term-border-strong px-2 py-1 text-12 text-term-subtle hover:border-rose-500/50 hover:text-rose-700 dark:hover:text-rose-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                  >
                    <Trash2 className="h-3 w-3" /> remove group
                  </button>
                </div>

                <div className="mt-2 space-y-2">
                  {g.rows.map((r) => {
                    const def = metricDef(r.metric);
                    const isEnum = def?.kind === "enum";
                    const enumVals = def ? enumValuesFor(def) : [];
                    const complete = rowComplete(r);
                    return (
                      <div key={r.id} className="flex flex-wrap items-center gap-2">
                        <label className="sr-only" htmlFor={`metric-${r.id}`}>
                          Metric for condition
                        </label>
                        <select
                          id={`metric-${r.id}`}
                          value={r.metric}
                          onChange={(e) => changeMetric(g.id, r.id, e.target.value)}
                          title={def?.hint}
                          className="h-9 min-w-42.5 flex-1 basis-[52%] rounded-md border border-input bg-term-bg px-2 text-xs text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          {METRIC_GROUPS.map((mg) => (
                            <optgroup key={mg.group} label={mg.group}>
                              {mg.defs.map((m) => (
                                <option key={m.key} value={m.key}>
                                  {m.label}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>

                        <label className="sr-only" htmlFor={`op-${r.id}`}>
                          Operator
                        </label>
                        <select
                          id={`op-${r.id}`}
                          value={r.op}
                          onChange={(e) => patchCondition(g.id, r.id, { op: e.target.value as Op })}
                          className="h-9 w-23 shrink-0 rounded-md border border-input bg-term-bg px-2 text-xs text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          {(isEnum ? ENUM_OPS : NUMERIC_OPS).map((o) => (
                            <option key={o.v} value={o.v}>
                              {o.l}
                            </option>
                          ))}
                        </select>

                        {isEnum ? (
                          <>
                            <label className="sr-only" htmlFor={`enum-${r.id}`}>
                              Value for {def?.label}
                            </label>
                            <select
                              id={`enum-${r.id}`}
                              value={r.enumValue}
                              onChange={(e) => patchCondition(g.id, r.id, { enumValue: e.target.value })}
                              className={cn(
                                "h-9 min-w-37.5 flex-1 basis-[40%] rounded-md border bg-term-bg px-2 text-xs text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                                complete ? "border-input" : "border-rose-500/60"
                              )}
                            >
                              <option value="">select value…</option>
                              {enumVals.map((v) => (
                                <option key={v} value={v}>
                                  {v}
                                </option>
                              ))}
                            </select>
                          </>
                        ) : r.op === "between" ? (
                          <>
                            <label className="sr-only" htmlFor={`v1-${r.id}`}>
                              Lower bound
                            </label>
                            <input
                              id={`v1-${r.id}`}
                              type="number"
                              inputMode="decimal"
                              value={r.value}
                              onChange={(e) => patchCondition(g.id, r.id, { value: e.target.value })}
                              placeholder={def?.unit === "%" ? "e.g. 10" : "min"}
                              aria-label={`${def?.label ?? "metric"} lower bound`}
                              className={cn(inputCls, "w-22 shrink-0", !complete && "border-rose-500/60")}
                            />
                            <span className="text-12 text-term-faint">to</span>
                            <label className="sr-only" htmlFor={`v2-${r.id}`}>
                              Upper bound
                            </label>
                            <input
                              id={`v2-${r.id}`}
                              type="number"
                              inputMode="decimal"
                              value={r.value2}
                              onChange={(e) => patchCondition(g.id, r.id, { value2: e.target.value })}
                              placeholder={def?.unit === "%" ? "e.g. 25" : "max"}
                              aria-label={`${def?.label ?? "metric"} upper bound`}
                              className={cn(inputCls, "w-22 shrink-0", !complete && "border-rose-500/60")}
                            />
                          </>
                        ) : null}

                        {!isEnum && r.op !== "between" && (
                          <>
                            <label className="sr-only" htmlFor={`val-${r.id}`}>
                              Value
                            </label>
                            <input
                              id={`val-${r.id}`}
                              type="number"
                              inputMode="decimal"
                              value={r.value}
                              onChange={(e) => patchCondition(g.id, r.id, { value: e.target.value })}
                              placeholder={def?.unit === "%" ? "e.g. 20" : "value"}
                              aria-label={`${def?.label ?? "metric"} value${def?.unit ? ` in ${def.unit}` : ""}`}
                              title={def?.unit ? `Unit: ${def.unit}` : undefined}
                              className={cn(inputCls, "w-25 shrink-0", !complete && "border-rose-500/60")}
                            />
                          </>
                        )}

                        {def?.unit && !isEnum && <span className="w-9 shrink-0 font-mono text-12 text-term-faint">{def.unit}</span>}

                        <button
                          type="button"
                          onClick={() => removeCondition(g.id, r.id)}
                          aria-label="Remove this condition"
                          className="ml-auto inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-term-border-strong text-term-subtle hover:border-rose-500/50 hover:text-rose-700 dark:hover:text-rose-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    );
                  })}
                  {g.rows.length === 0 && (
                    <p className="rounded-md border border-dashed border-term-border px-2 py-2 text-center text-13 text-term-faint">
                      Empty group — add your first condition below.
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => addCondition(g.id)}
                  className="mt-2 inline-flex items-center gap-1 rounded-md border border-term-border-strong px-2 py-1 text-12 font-medium text-term-subtle hover:border-teal-500/50 hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Plus className="h-3 w-3" /> add condition
                </button>
              </div>
            </React.Fragment>
          ))}

          <button
            type="button"
            onClick={addGroup}
            className="inline-flex items-center gap-1 rounded-md border border-teal-500/40 bg-teal-500/10 px-3 py-2 text-13 font-medium text-teal-700 dark:text-teal-300 hover:bg-teal-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Plus className="h-4 w-4" /> add group
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-end justify-between gap-3 border-t border-term-border pt-3">
          <div className="min-w-0 flex-1">
            <p className="text-13 font-medium text-term-faint">Your rule</p>
            {tree ? (
              <p className="mt-1 break-words font-mono text-13 leading-relaxed text-teal-700 dark:text-teal-300">
                {describeNode(tree)}
              </p>
            ) : (
              <p className="mt-1 text-13 leading-relaxed text-term-faint">
                Nothing built yet — add a condition above, or load a preset.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => run(tree)}
            disabled={!canRun || loading}
            title={
              !canRun
                ? incomplete > 0
                  ? `${incomplete} condition(s) still need a value`
                  : "Add at least one complete condition first"
                : "Run this rule over the whole market"
            }
            className="inline-flex h-10 items-center gap-2 rounded-md border border-teal-600/50 bg-teal-500/20 px-4 text-14 font-bold text-teal-700 dark:text-teal-300 hover:bg-teal-500/30 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
            {loading ? "Running rule…" : "Run rule"}
          </button>
        </div>
      </div>

      {error && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-13 text-rose-700 dark:text-rose-300" role="alert">
          <span className="min-w-0 flex-1">{error}</span>
          <button
            type="button"
            onClick={() => run(tree)}
            disabled={loading}
            className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 text-13 font-semibold text-rose-700 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 dark:text-rose-300"
            title="Run the rule again — transient connection drops (server busy/restarting) are the usual cause."
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <RotateCcw className="h-4 w-4" aria-hidden />} Retry
          </button>
        </div>
      )}

      {loading && (
        <div className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-lg border border-term-border bg-term-surface text-term-faint">
          <Loader2 className="h-6 w-6 animate-spin text-teal-700 dark:text-teal-300" />
          <p className="text-13">Checking every condition for every company…</p>
        </div>
      )}

      {!loading && result && (
        <div className="space-y-2">
          <div className="rounded-lg border border-term-border bg-term-surface p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-13 text-term-subtle">
                <span className="font-mono font-semibold text-term-fg">{result.matched}</span> of{" "}
                {result.totalUniverse} companies match
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-13 text-term-subtle">
                  Sort
                  <select
                    value={rbSort}
                    onChange={(e) => setRbSort(e.target.value as typeof rbSort)}
                    className="h-9 rounded-md border border-input bg-term-bg px-2 text-13 text-term-fg focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                    aria-label="Sort rule results"
                  >
                    <option value="matched">matched first</option>
                    <option value="name">company A→Z</option>
                    <option value="ticker">ticker A→Z</option>
                  </select>
                </label>
              <div className="inline-flex overflow-hidden rounded-md border border-term-border-strong" role="group" aria-label="Result scope">
                {([
                  [false, "Matches only"],
                  [true, "All companies (audit)"],
                ] as const).map(([v, l]) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setShowAll(v)}
                    aria-pressed={showAll === v}
                    className={cn(
                      "px-3 py-1 text-12 font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50",
                      showAll === v ? "bg-teal-500/15 text-teal-700 dark:text-teal-300" : "bg-term-surface text-term-subtle hover:text-term-fg"
                    )}
                  >
                    {l}
                  </button>
                ))}
              </div>
              </div>
            </div>
            <p className="mt-2 break-words rounded-md bg-term-inset/60 px-2 py-2 font-mono text-13 leading-relaxed text-teal-700 dark:text-teal-300">
              {result.expression}
            </p>
            <p className="mt-2 text-13 leading-relaxed text-term-faint">{result.note}</p>
          </div>

          <div className="overflow-x-auto rounded-lg border border-term-border bg-term-surface">
            <table className="w-full min-w-215 text-13">
              <thead className="sticky top-0 z-10 bg-term-surface">
                <tr className="text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                  <th className="px-3 py-3 font-medium">Company</th>
                  <th className="px-3 py-3 text-right font-medium" title="Market value of the whole company, in crore rupees">Size (₹ Cr)</th>
                  <th className="px-3 py-3 text-right font-medium" title="Return on capital employed — the profit earned on all the money in the business">ROCE</th>
                  <th className="px-3 py-3 text-right font-medium" title="Price to earnings — what you pay for ₹1 of yearly profit">P/E</th>
                  <th className="px-3 py-3 text-right font-medium" title="Defensive Strength verdict (rule engine)">Defensive Strength</th>
                  <th className="px-3 py-3 text-right font-medium" title="The Saurabh Mukherjea test — steady growth and high returns for many years in a row">Saurabh Mukherjea</th>
                  <th className="px-3 py-3 text-center font-medium">Rule</th>
                  <th className="w-9 px-1 py-3 font-medium" aria-label="Expand condition audit" />
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <React.Fragment key={r.row.id}>
                    <tr
                      onClick={() => onSelect(r.row.id)}
                      onKeyDown={(e) => {
                        if ((e.target as HTMLElement).closest("button")) return;
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          onSelect(r.row.id);
                        }
                      }}
                      tabIndex={0}
                      role="button"
                      aria-label={`Open ${r.row.name} detail`}
                      className="cursor-pointer border-t border-term-border/60 hover:bg-term-inset/40 focus:bg-term-inset/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                    >
                      <td className="px-3 py-3">
                        <div className="font-semibold text-term-fg">{r.row.name}</div>
                        <div className="text-12 text-term-faint"><span className="font-mono">{r.row.ticker}</span> · {r.row.industry}</div>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <MetricCell v={r.row.marketCapCr}>{fmtCr(r.row.marketCapCr, { compact: true })}</MetricCell>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <MetricCell v={r.row.roce}>{fmtPct(r.row.roce)}</MetricCell>
                      </td>
                      <td className="px-3 py-3 text-right tabular-nums">
                        <MetricCell v={r.row.pe}>{fmtX(r.row.pe, 0)}</MetricCell>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <span className="rounded-md border border-term-border-strong bg-term-inset px-2 py-1 text-12 font-semibold text-term-subtle" title={`Defensive Strength verdict: ${r.row.defensiveVerdict ?? "unavailable"}`}>
                          {r.row.defensiveVerdict === "PASS" ? "Pass" : r.row.defensiveVerdict === "NEAR PASS" ? "Near" : r.row.defensiveVerdict === "FAIL" ? "Fail" : r.row.defensiveVerdict === "DATA GAP" ? "Gap" : "—"}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-right">
                        <span className={cn("rounded-md border px-2 py-1 text-12 font-semibold tabular-nums whitespace-nowrap", saurabhMukherjeaTone(r.row.coffeeCan))} title={`${r.row.coffeeCanYearsPassed ?? "—"}/${r.row.coffeeCanYearsTested ?? "—"} years passed`}>
                          {r.row.coffeeCan === "SAURABH MUKHERJEA PASS" ? "Pass" : r.row.coffeeCan === "NEAR PASS" ? "Near" : r.row.coffeeCan === "FAIL" ? "Fail" : "N/A"}
                        </span>
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span
                          className={cn(
                            "rounded-md border px-2 py-1 text-12 font-semibold",
                            r.matched
                              ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                              : "border-rose-500/40 bg-rose-500/15 text-rose-700 dark:text-rose-300"
                          )}
                        >
                          {r.matched ? "Match" : "No match"}
                        </span>
                      </td>
                      <td className="px-1 py-3 text-center">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setExpanded((x) => (x === r.row.id ? null : r.row.id));
                          }}
                          onKeyDown={(e) => e.stopPropagation()}
                          aria-expanded={expanded === r.row.id}
                          aria-label={`Condition audit for ${r.row.name}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-term-border text-term-subtle hover:border-teal-500/50 hover:text-teal-600 dark:hover:text-teal-300 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          <ChevronDown className={cn("h-4 w-4 transition-transform", expanded === r.row.id && "rotate-180")} />
                        </button>
                      </td>
                    </tr>
                    {expanded === r.row.id && (
                      <tr className="border-t border-term-border/60 bg-term-inset/30">
                        <td colSpan={8} className="px-3 py-3">
                          <p className="mb-2 text-13 font-medium text-term-faint">
                            Condition audit — {r.row.name} ({r.matched ? "matched" : "did not match"})
                          </p>
                          <div className="overflow-x-auto rounded-lg border border-term-border bg-term-surface">
                            <table className="w-full min-w-140 text-13">
                              <thead>
                                <tr className="border-b border-term-border text-left text-11 font-semibold uppercase tracking-wider text-term-faint">
                                  <th className="px-3 py-3 font-medium">Condition</th>
                                  <th className="px-3 py-3 font-medium">Required</th>
                                  <th className="px-3 py-3 font-medium">Actual</th>
                                  <th className="px-3 py-3 font-medium">Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {r.evaluations.map((ev, i) => (
                                  <tr key={i} className="border-b border-term-border/40 last:border-0">
                                    <td className="px-3 py-3 font-medium text-term-fg">{ev.metricLabel}</td>
                                    <td className="px-3 py-3 font-mono text-term-muted">{requiredText(ev.condition)}</td>
                                    <td className="px-3 py-3 font-mono text-term-muted">{ev.actual}</td>
                                    <td className="px-3 py-3">
                                      <EvalStatus pass={ev.pass} />
                                    </td>
                                  </tr>
                                ))}
                                {r.evaluations.length === 0 && (
                                  <tr>
                                    <td colSpan={4} className="px-3 py-3 text-term-faint">
                                      No conditions were evaluated for this company.
                                    </td>
                                  </tr>
                                )}
                              </tbody>
                            </table>
                          </div>
                          <p className="mt-2 text-13 text-term-faint">
                            Click a row to open the full dossier. A condition the data cannot answer shows “No data”
                            and never passes silently.
                          </p>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-term-faint">
                      {result.matched === 0
                        ? "No company passes every condition. That is an honest answer — loosen a number and run again."
                        : "No rows to show in this scope."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!loading && !result && !error && (
        <div className="rounded-lg border border-dashed border-term-border bg-term-surface p-4 sm:p-6">
          <p className="text-14 text-term-muted">
            Start from a preset above, or add your first condition — nothing runs until you press “Run rule”.
          </p>
          <details className="mt-2">
            <summary className="cursor-pointer select-none rounded-sm text-13 font-medium text-term-faint hover:text-term-subtle focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
              How the builder works
            </summary>
            <ul className="mt-2 space-y-2 text-13 leading-relaxed text-term-subtle">
              <li>· Inside a group, conditions combine with <span className="font-semibold text-term-fg">Match ALL (AND)</span> or <span className="font-semibold text-term-fg">Match ANY (OR)</span>.</li>
              <li>· Groups combine at the top level with <span className="font-semibold text-term-fg">ALL groups / ANY group</span>.</li>
              <li>· <span className="font-semibold text-rose-700 dark:text-rose-300">NOT</span> on a group <em>excludes</em> the companies it matches — if the data is missing, NOT counts it as not-matched, never as a pass.</li>
              <li>· Every result row expands into a per-condition audit: required vs actual, pass / fail / no data.</li>
              <li>· The rule runs on the same saved research as the screener — it cannot change any verdict.</li>
            </ul>
          </details>
        </div>
      )}
    </div>
  );
}
