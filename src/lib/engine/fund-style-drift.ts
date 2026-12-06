import { DAY_MS } from "./order-tracking";

export interface FundStyleFacts {

  medianHoldingMcapCr: number | null;

  top10WeightPct: number | null;

  resolvedWeightPct: number | null;

  topSectors: { sector: string; weightPct: number }[];
}

export interface FundStyleSnapshotLite {
  asOfKey: string;
  managerName: string | null;
  category: string | null;
  style: FundStyleFacts;
}

export const MANAGER_UNPROVEN_WINDOW_DAYS = 548;

export const DRIFT_MCAP_SHIFT_PCT = 50;

export const DRIFT_MCAP_SEVERE_PCT = 75;

export const DRIFT_TOP10_PP = 5;

export const DRIFT_SECTOR_PP = 10;

export const STYLE_WATCH_WIDENING = {
  "MANAGER UNPROVEN": 3,
  DRIFTING: 2,
  STABLE: 0,
  "NO HISTORY YET": 0,
} as const;

export type FundStyleWatchStatus = "NO HISTORY YET" | "STABLE" | "DRIFTING" | "MANAGER UNPROVEN";

export interface ManagerChange {
  from: string;
  to: string;
  onKey: string;
}

export interface CategoryChange {
  from: string;
  to: string;
  onKey: string;
}

export interface StyleDriftFinding {
  metric: string;
  from: number | null;
  to: number | null;
  deltaNote: string;
  verdict: "STABLE" | "DRIFT";
}

export interface FundStyleWatch {
  status: FundStyleWatchStatus;
  managerChanges: ManagerChange[];

  managerSinceKey: string | null;

  managerTenureDays: number | null;
  categoryChanges: CategoryChange[];
  driftFindings: StyleDriftFinding[];
  bandWideningPp: number;
  notes: string[];
}

export function daysBetweenKeys(a: string, b: string): number | null {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return null;
  return Math.round((tb - ta) / DAY_MS);
}

export function describeStyleDays(days: number): string {
  if (days <= 0) return "0 days";
  if (days === 1) return "1 day";
  if (days < 45) return `${days} days`;
  if (days < 2 * 365.25) return `${Math.max(1, Math.round(days / 30.44))} months`;
  return `${(days / 365.25).toFixed(1)} years`;
}

function fmtCr(v: number): string {
  return `${Math.round(v).toLocaleString("en-IN")} Cr`;
}

export function buildStyleFacts(
  holdings: { ticker: string | null; weightPct: number }[],
  companiesByTicker: Map<string, { sector: string | null; marketCapCr: number | null }>,
): FundStyleFacts {
  const finite = holdings
    .map((h) => ({ ticker: h.ticker, weightPct: Number.isFinite(h.weightPct) ? h.weightPct : 0 }))
    .filter((h) => h.weightPct > 0);

  const mcaps: number[] = [];
  for (const h of finite) {
    if (h.ticker == null) continue;
    const cap = companiesByTicker.get(h.ticker)?.marketCapCr;
    if (cap != null && Number.isFinite(cap) && cap > 0) mcaps.push(cap);
  }
  mcaps.sort((a, b) => a - b);
  const medianMcap =
    mcaps.length === 0
      ? null
      : mcaps.length % 2 === 1
        ? mcaps[(mcaps.length - 1) / 2]
        : (mcaps[mcaps.length / 2 - 1] + mcaps[mcaps.length / 2]) / 2;

  const weights = [...finite].map((h) => h.weightPct).sort((a, b) => b - a);
  const top10WeightPct = weights.slice(0, 10).reduce((s, w) => s + w, 0);

  const resolvedWeightPct = finite.filter((h) => h.ticker != null).reduce((s, h) => s + h.weightPct, 0);

  const bySector = new Map<string, number>();
  for (const h of finite) {
    if (h.ticker == null) continue;
    const sector = companiesByTicker.get(h.ticker)?.sector;
    const key = sector != null && sector.trim() !== "" ? sector : "Unclassified";
    bySector.set(key, (bySector.get(key) ?? 0) + h.weightPct);
  }
  const topSectors = [...bySector.entries()]
    .sort((a, b) => (b[1] - a[1] !== 0 ? b[1] - a[1] : a[0].localeCompare(b[0])))
    .slice(0, 3)
    .map(([sector, weightPct]) => ({ sector, weightPct: Math.round(weightPct * 100) / 100 }));

  return {
    medianHoldingMcapCr: medianMcap,
    top10WeightPct: Math.round(top10WeightPct * 100) / 100,
    resolvedWeightPct: Math.round(resolvedWeightPct * 100) / 100,
    topSectors,
  };
}

export function assessFundStyleDrift(snapshots: FundStyleSnapshotLite[], nowMs: number): FundStyleWatch {
  const sorted = [...snapshots].sort((a, b) => (a.asOfKey < b.asOfKey ? -1 : a.asOfKey > b.asOfKey ? 1 : 0));
  const notes: string[] = [];

  if (sorted.length === 0) {
    return {
      status: "NO HISTORY YET",
      managerChanges: [],
      managerSinceKey: null,
      managerTenureDays: null,
      categoryChanges: [],
      driftFindings: [],
      bandWideningPp: 0,
      notes: [
        "NO HISTORY YET — style snapshots are written by every fund sweep (the SWEEP THIS FUND buttons and the daily deep pass); the watch starts with the second snapshot.",
      ],
    };
  }

  const managerChanges: ManagerChange[] = [];
  let lastChangeIdx = -1;
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    if (prev.managerName != null && cur.managerName != null && prev.managerName !== cur.managerName) {
      managerChanges.push({ from: prev.managerName, to: cur.managerName, onKey: cur.asOfKey });
      lastChangeIdx = i;
    }
  }

  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    if (prev.managerName == null && cur.managerName != null) {
      notes.push(
        `Manager "${cur.managerName}" first recorded on ${cur.asOfKey} (the earlier snapshot disclosed no manager name — recorded as the first known name, NOT counted as a change).`,
      );
    }
  }

  const latest = sorted[sorted.length - 1]!;
  let managerSinceKey: string | null = null;
  if (latest.managerName != null) {
    let runStart = sorted.length - 1;
    while (
      runStart > 0 &&
      sorted[runStart - 1]!.managerName === latest.managerName
    ) {
      runStart--;
    }
    managerSinceKey = sorted[runStart]!.asOfKey;
  } else {
    notes.push("The latest snapshot discloses no manager name — the manager line stays honest (—), never guessed.");
  }
  const managerTenureDays =
    managerSinceKey != null
      ? Math.max(0, daysBetweenKeys(managerSinceKey, new Date(nowMs).toISOString().slice(0, 10)) ?? 0)
      : null;

  let managerUnproven = false;
  const lastChange = managerChanges.length > 0 ? managerChanges[managerChanges.length - 1]! : null;
  const nowKey = new Date(nowMs).toISOString().slice(0, 10);
  if (lastChange != null) {
    const snapshotsAfter = sorted.length - 1 - lastChangeIdx;
    const daysSince = daysBetweenKeys(lastChange.onKey, nowKey) ?? 0;
    managerUnproven = daysSince <= MANAGER_UNPROVEN_WINDOW_DAYS || snapshotsAfter < 2;
    const ago = describeStyleDays(daysSince);
    notes.push(
      managerUnproven
        ? `Manager changed ${lastChange.from} → ${lastChange.to} on ${lastChange.onKey} (${ago} ago) — a great fund with an unproven manager deserves wider bands.`
        : `Manager changed ${lastChange.from} → ${lastChange.to} on ${lastChange.onKey} (${ago} ago) — old change, re-observed by ${snapshotsAfter} later snapshot${snapshotsAfter === 1 ? "" : "s"}: no longer flagged unproven.`,
    );
  } else if (latest.managerName != null && managerSinceKey != null) {
    const tenure = managerTenureDays ?? 0;
    notes.push(
      `Manager ${latest.managerName} since first sweep ${managerSinceKey} (${describeStyleDays(tenure)}) — no manager change recorded across ${sorted.length} snapshot${sorted.length === 1 ? "" : "s"}.`,
    );
  }

  const categoryChanges: CategoryChange[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const cur = sorted[i]!;
    if (prev.category != null && cur.category != null && prev.category !== cur.category) {
      categoryChanges.push({ from: prev.category, to: cur.category, onKey: cur.asOfKey });
      notes.push(`Category re-labelled ${prev.category} → ${cur.category} on ${cur.asOfKey} (an engine-side re-classification — noted, never counted as style drift).`);
    }
  }

  const driftFindings: StyleDriftFinding[] = [];
  let severeDrift = false;
  if (sorted.length >= 2) {
    const prev = sorted[sorted.length - 2]!.style;
    const cur = latest.style;

    if (prev.medianHoldingMcapCr != null && cur.medianHoldingMcapCr != null) {
      const shiftPct = ((cur.medianHoldingMcapCr - prev.medianHoldingMcapCr) / prev.medianHoldingMcapCr) * 100;
      const drifting = Math.abs(shiftPct) > DRIFT_MCAP_SHIFT_PCT;
      if (Math.abs(shiftPct) > DRIFT_MCAP_SEVERE_PCT) severeDrift = true;
      driftFindings.push({
        metric: "Median holding market cap",
        from: prev.medianHoldingMcapCr,
        to: cur.medianHoldingMcapCr,
        deltaNote: `${fmtCr(prev.medianHoldingMcapCr)} → ${fmtCr(cur.medianHoldingMcapCr)} (${shiftPct >= 0 ? "+" : "−"}${Math.abs(shiftPct).toFixed(0)}%)`,
        verdict: drifting ? "DRIFT" : "STABLE",
      });
      if (drifting) {
        notes.push(
          `Median holding market cap moved ${fmtCr(prev.medianHoldingMcapCr)} → ${fmtCr(cur.medianHoldingMcapCr)} (${shiftPct >= 0 ? "+" : "−"}${Math.abs(shiftPct).toFixed(0)}%) — the fund is drifting ${shiftPct < 0 ? "down" : "up"} the size curve.`,
        );
      }
    } else if (prev.medianHoldingMcapCr == null && cur.medianHoldingMcapCr != null) {
      notes.push("Median market cap is not comparable (the previous snapshot had no market-cap coverage) — skipped honestly, never guessed.");
    }

    if (prev.top10WeightPct != null && cur.top10WeightPct != null) {
      const deltaPp = cur.top10WeightPct - prev.top10WeightPct;
      const drifting = Math.abs(deltaPp) > DRIFT_TOP10_PP;
      driftFindings.push({
        metric: "Top-10 holdings weight",
        from: prev.top10WeightPct,
        to: cur.top10WeightPct,
        deltaNote: `${prev.top10WeightPct.toFixed(1)}% → ${cur.top10WeightPct.toFixed(1)}% (${deltaPp >= 0 ? "+" : "−"}${Math.abs(deltaPp).toFixed(1)}pp)`,
        verdict: drifting ? "DRIFT" : "STABLE",
      });
      if (drifting) {
        notes.push(
          `Top-10 holdings weight moved ${prev.top10WeightPct.toFixed(1)}% → ${cur.top10WeightPct.toFixed(1)}% (${deltaPp >= 0 ? "+" : "−"}${Math.abs(deltaPp).toFixed(1)}pp) — concentration is ${deltaPp > 0 ? "rising" : "falling"}.`,
        );
      }
    }

    const prevSectors = prev.topSectors;
    const curSectors = cur.topSectors;
    const entered = curSectors.filter(
      (s) => s.weightPct >= DRIFT_SECTOR_PP && !prevSectors.some((p) => p.sector === s.sector),
    );
    const left = prevSectors.filter(
      (s) => s.weightPct >= DRIFT_SECTOR_PP && !curSectors.some((c) => c.sector === s.sector),
    );
    for (const s of entered) {
      driftFindings.push({
        metric: "Sector mix",
        from: null,
        to: s.weightPct,
        deltaNote: `"${s.sector}" entered the top sectors at ${s.weightPct.toFixed(1)}% (absent before)`,
        verdict: "DRIFT",
      });
      notes.push(`Sector "${s.sector}" entered the top sectors at ${s.weightPct.toFixed(1)}% (absent in the previous snapshot) — a new bet is being built.`);
    }
    for (const s of left) {
      driftFindings.push({
        metric: "Sector mix",
        from: s.weightPct,
        to: null,
        deltaNote: `"${s.sector}" left the top sectors (was ${s.weightPct.toFixed(1)}%)`,
        verdict: "DRIFT",
      });
      notes.push(`Sector "${s.sector}" left the top sectors (was ${s.weightPct.toFixed(1)}% in the previous snapshot).`);
    }
    if (entered.length === 0 && left.length === 0) {
      const label = curSectors.length > 0 ? curSectors.map((s) => `${s.sector} ${s.weightPct.toFixed(0)}%`).join(" · ") : "none disclosed";
      driftFindings.push({
        metric: "Sector mix",
        from: prevSectors[0]?.weightPct ?? null,
        to: curSectors[0]?.weightPct ?? null,
        deltaNote: `no ≥${DRIFT_SECTOR_PP}% sector entered or left the top sectors (${label})`,
        verdict: "STABLE",
      });
    }
  } else {
    notes.push(
      `First style snapshot recorded on ${latest.asOfKey} — the drift comparison starts with the next sweep's snapshot (the watch needs two).`,
    );
  }

  const driftCount = driftFindings.filter((f) => f.verdict === "DRIFT").length;
  const drifting = driftCount >= 2 || severeDrift;
  const status: FundStyleWatchStatus = managerUnproven ? "MANAGER UNPROVEN" : drifting ? "DRIFTING" : "STABLE";
  if (drifting) {
    notes.push(
      `Style is DRIFTING across the last two snapshots (${driftCount} drift finding${driftCount === 1 ? "" : "s"}${severeDrift ? ", one severe" : ""}) — treat the fund's label with suspicion until it settles.`,
    );
  } else if (!managerUnproven && sorted.length >= 2) {
    notes.push(`Style is stable across the last two snapshots (${sorted[sorted.length - 2]!.asOfKey} → ${latest.asOfKey}).`);
  }
  const bandWideningPp = STYLE_WATCH_WIDENING[status];
  if (bandWideningPp > 0) {
    notes.push(
      `Projection bands widen +${bandWideningPp}pp while the watch says ${status} — one-sided uncertainty widens BOTH the bear and the bull edge.`,
    );
  }

  return {
    status,
    managerChanges,
    managerSinceKey,
    managerTenureDays,
    categoryChanges,
    driftFindings,
    bandWideningPp,
    notes,
  };
}
