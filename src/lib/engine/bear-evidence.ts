import { subsidiaryStress, type SubsidiaryStressResult, type ConsolidatedFinancials, type SubsidiaryFinancialRow } from "./subsidiary-stress";
import { parseStrictDateKeyMs } from "../date-key";

export interface ShortInterestObs {
  dateKey: string;

  shortQty: number;

  pctOfEquity?: number | null;
  shortValueCr?: number | null;
}

export interface SlbObs {
  dateKey: string;
  lendableQty: number | null;
  borrowedQty: number | null;
  lendingFeePct: number | null;
}

export interface ShortInterestLeg {
  reading: "RISING" | "EASING" | "STEADY" | "ABSTAIN";
  latestDateKey: string | null;
  latestShortQty: number | null;
  priorShortQty: number | null;

  risingPct: number | null;

  pctOfEquity: number | null;
  note: string;
}

export interface SlbLeg {
  reading: "HIGH" | "MODERATE" | "LIGHT" | "ABSTAIN";
  asOfKey: string | null;

  utilizationPct: number | null;
  lendingFeePct: number | null;
  note: string;
}

export interface LegalObs {
  dateKey: string;

  forum: string;

  label: string;
}

export interface LegalLeg {
  reading: "ACTIVE" | "ABSTAIN";

  activeCount: number;

  forums: string[];
  latestDateKey: string | null;
  note: string;
}

export interface BearEvidenceResult {
  shortInterest: ShortInterestLeg;
  slb: SlbLeg;
  subsidiary: SubsidiaryStressResult;
  legal: LegalLeg;

  verdict: string;

  measuredLegs: number;
  notes: string[];
}

export const SHORT_LOOKBACK_DAYS = 30;

export const SHORT_RISING_PCT = 20;

export const SLB_HIGH_UTIL_PCT = 50;
export const SLB_MODERATE_UTIL_PCT = 20;

const LEGAL_LOOKBACK_DAYS = 365;

const parseDateKeyMs = parseStrictDateKeyMs;
const MS_PER_DAY = 86_400_000;

const num = (v: number | null | undefined): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

function shortInterestLeg(obs: ReadonlyArray<ShortInterestObs>, asOfMs: number): ShortInterestLeg {
  const clean: Array<{ ms: number; dateKey: string; qty: number; pctOfEquity: number | null; valueCr: number | null }> = [];
  let dropped = 0;
  for (const o of obs) {
    const ms = parseDateKeyMs(o?.dateKey);
    const qty = num(o?.shortQty);
    if (ms === null || qty === null || qty < 0) {
      dropped++;
      continue;
    }
    if (ms > asOfMs) continue;
    clean.push({ ms, dateKey: o.dateKey, qty, pctOfEquity: num(o?.pctOfEquity ?? null), valueCr: num(o?.shortValueCr ?? null) });
  }
  clean.sort((a, b) => b.ms - a.ms);
  const latest = clean[0] ?? null;

  if (latest === null) {
    return {
      reading: "ABSTAIN",
      latestDateKey: null,
      latestShortQty: null,
      priorShortQty: null,
      risingPct: null,
      pctOfEquity: null,
      note: dropped > 0 ? `no usable short-interest rows (and ${dropped} dropped as undated/non-numeric)` : "no stored short-interest rows for this name — the NSE short-selling disclosure sweep has not stored it yet",
    };
  }

  const cutoffMs = asOfMs - SHORT_LOOKBACK_DAYS * MS_PER_DAY;
  const prior = clean.find((r) => r.ms <= cutoffMs && r.ms < latest.ms) ?? null;
  const risingPct = prior !== null && prior.qty > 0 ? ((latest.qty - prior.qty) / prior.qty) * 100 : null;

  let reading: ShortInterestLeg["reading"];
  if (risingPct === null) {
    reading = "ABSTAIN";
  } else if (risingPct >= SHORT_RISING_PCT) {
    reading = "RISING";
  } else if (risingPct <= -SHORT_RISING_PCT) {
    reading = "EASING";
  } else {
    reading = "STEADY";
  }

  const priorClause =
    prior === null
      ? `no row at/before the ${SHORT_LOOKBACK_DAYS}-day-ago cutoff — no comparison pair`
      : `vs ${prior.qty.toLocaleString("en-IN")} shares on ${prior.dateKey}`;
  const note =
    reading === "ABSTAIN"
      ? `${latest.qty.toLocaleString("en-IN")} shares short on ${latest.dateKey} (${priorClause}) — no honest rise/fall read`
      : `${reading} — ${latest.qty.toLocaleString("en-IN")} shares short on ${latest.dateKey}, ${priorClause} → ${risingPct! >= 0 ? "+" : ""}${risingPct!.toFixed(1)}% over ~${SHORT_LOOKBACK_DAYS} days${latest.pctOfEquity !== null ? ` · the exchange's own figure: ${latest.pctOfEquity.toFixed(2)}% of equity` : ""}${dropped > 0 ? ` · ${dropped} junk row(s) dropped` : ""}`;

  return {
    reading,
    latestDateKey: latest.dateKey,
    latestShortQty: latest.qty,
    priorShortQty: prior?.qty ?? null,
    risingPct,
    pctOfEquity: latest.pctOfEquity,
    note,
  };
}

function slbLeg(obs: ReadonlyArray<SlbObs>, asOfMs: number): SlbLeg {
  const clean: Array<{ ms: number; dateKey: string; lendable: number | null; borrowed: number | null; fee: number | null }> = [];
  for (const o of obs) {
    const ms = parseDateKeyMs(o?.dateKey);
    if (ms === null || ms > asOfMs) continue;
    clean.push({
      ms,
      dateKey: o.dateKey,
      lendable: num(o?.lendableQty),
      borrowed: num(o?.borrowedQty),
      fee: num(o?.lendingFeePct),
    });
  }
  clean.sort((a, b) => b.ms - a.ms);

  const withPair = clean.find((r) => r.lendable !== null && r.lendable > 0 && r.borrowed !== null && r.borrowed >= 0) ?? null;
  if (withPair === null) {
    const anyRow = clean[0] ?? null;
    return {
      reading: "ABSTAIN",
      asOfKey: anyRow?.dateKey ?? null,
      utilizationPct: null,
      lendingFeePct: anyRow?.fee ?? null,
      note:
        anyRow === null
          ? "no stored SLB session rows for this name — the daily SLB leg has not stored it"
          : `an SLB row exists (${anyRow.dateKey}) but carries no lendable/borrowed pair — utilization is not computable`,
    };
  }

  const utilizationPct = ((withPair.borrowed as number) / (withPair.lendable as number)) * 100;
  const reading: SlbLeg["reading"] =
    utilizationPct >= SLB_HIGH_UTIL_PCT ? "HIGH" : utilizationPct >= SLB_MODERATE_UTIL_PCT ? "MODERATE" : "LIGHT";
  const note =
    `${reading} — ${withPair.borrowed!.toLocaleString("en-IN")} of ${withPair.lendable!.toLocaleString("en-IN")} lendable shares on loan in the ${withPair.dateKey} session → ${utilizationPct.toFixed(1)}% utilization` +
    (withPair.fee !== null ? ` · lending fee ${withPair.fee.toFixed(2)}% (the price of borrow)` : " · no lending-fee figure on the row");

  return {
    reading,
    asOfKey: withPair.dateKey,
    utilizationPct: Number(utilizationPct.toFixed(2)),
    lendingFeePct: withPair.fee,
    note,
  };
}

function legalLeg(obs: ReadonlyArray<LegalObs>, asOfMs: number): LegalLeg {
  const clean: Array<{ ms: number; dateKey: string; forum: string; label: string }> = [];
  let dropped = 0;
  for (const o of obs) {
    const ms = parseDateKeyMs(o?.dateKey);
    if (ms === null) {
      dropped++;
      continue;
    }
    if (ms > asOfMs) {
      dropped++;
      continue;
    }
    const forum = typeof o?.forum === "string" && o.forum.trim() !== "" ? o.forum.trim().toUpperCase() : "";
    const label = typeof o?.label === "string" ? o.label : "";
    if (forum === "") {
      dropped++;
      continue;
    }
    clean.push({ ms, dateKey: o.dateKey, forum, label });
  }
  const cutoffMs = asOfMs - LEGAL_LOOKBACK_DAYS * MS_PER_DAY;
  const inWindow = clean.filter((r) => r.ms >= cutoffMs);
  if (inWindow.length === 0) {
    return {
      reading: "ABSTAIN",
      activeCount: 0,
      forums: [],
      latestDateKey: clean.length > 0 ? clean.map((r) => r.dateKey).sort().slice(-1)[0] ?? null : null,
      note:
        clean.length === 0
          ? "no stored legal-proceeding rows for this name — the NCLT/NCLAT/SAT tracker has not stored it (coverage, never a claim of legal cleanliness)"
          : `stored rows exist but none inside the trailing ${LEGAL_LOOKBACK_DAYS}-day window — nothing currently active on the tape`,
    };
  }
  const forums = [...new Set(inWindow.map((r) => r.forum))].sort();
  const latestDateKey = inWindow.map((r) => r.dateKey).sort().slice(-1)[0] ?? null;
  return {
    reading: "ACTIVE",
    activeCount: inWindow.length,
    forums,
    latestDateKey,
    note: `ACTIVE — ${inWindow.length} stored proceeding(s) inside the trailing ${LEGAL_LOOKBACK_DAYS} day(s) across ${forums.join("/")}${latestDateKey ? `, latest ${latestDateKey}` : ""}${dropped > 0 ? ` · ${dropped} undated/future row(s) dropped` : ""} — the schema's own "deepest bear signal for leveraged names", shown not scored`,
  };
}

export function bearEvidence(input: {
  companyName: string;
  shortInterest: ReadonlyArray<ShortInterestObs>;
  slb: ReadonlyArray<SlbObs>;
  consolidated: ConsolidatedFinancials;
  subsidiaries: ReadonlyArray<SubsidiaryFinancialRow>;

  legal?: ReadonlyArray<LegalObs>;
  asOfKey: string;
}): BearEvidenceResult {
  const notes: string[] = [
    "bear evidence is SHOWN, NOT SCORED — the short-interest and SLB histories are young and carry no measured base rates; the reader weighs the legs",
  ];
  const asOfMs = parseDateKeyMs(input?.asOfKey);
  if (asOfMs === null) {
    notes.push(`the as-of key "${input?.asOfKey}" is not a valid YYYY-MM-DD date — the dated comparisons fall back to row order`);
  }
  const effectiveAsOfMs = asOfMs ?? Number.MAX_SAFE_INTEGER;

  const short = shortInterestLeg(input?.shortInterest ?? [], effectiveAsOfMs);
  const slb = slbLeg(input?.slb ?? [], effectiveAsOfMs);
  const sub = subsidiaryStress(input?.consolidated ?? { pat: null, revenue: null }, input?.subsidiaries ?? []);
  const legal = legalLeg(input?.legal ?? [], effectiveAsOfMs);

  const measuredLegs =
    (short.reading !== "ABSTAIN" ? 1 : 0) + (slb.reading !== "ABSTAIN" ? 1 : 0) + (sub.stressScore !== null ? 1 : 0) + (legal.reading !== "ABSTAIN" ? 1 : 0);

  const bits: string[] = [];
  if (short.reading === "RISING") bits.push(`short interest RISING ${short.risingPct!.toFixed(1)}%`);
  if (slb.reading === "HIGH") bits.push(`SLB utilization ${slb.utilizationPct!.toFixed(1)}% (borrow is hard)`);
  if (sub.stressScore !== null && sub.stressScore >= 1) bits.push(`subsidiary stress ${sub.stressScore === 2 ? "SEVERE" : "MODERATE"} (loss-makers at ${sub.lossPct?.toFixed(0) ?? "?"}% of consolidated PAT)`);
  if (legal.reading === "ACTIVE") bits.push(`${legal.activeCount} legal proceeding(s) active (${legal.forums.join("/")})`);
  const verdict =
    bits.length > 0
      ? `BEAR EVIDENCE — ${bits.join(" · ")} (${measuredLegs}/4 legs measured; display-only, the prediction context lists each leg with its source)`
      : `BEAR EVIDENCE — none of the four legs reads bearish right now (${measuredLegs}/4 legs measured, each leg's honest state in its note)`;

  return { shortInterest: short, slb, subsidiary: sub, legal, verdict, measuredLegs, notes };
}
