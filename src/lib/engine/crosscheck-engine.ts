import {
  crosscheckQuote,
  crosscheckNumericField,
  DEFAULT_QUOTE_TOLERANCE,
  type QuoteFields,
  type QuoteCrosscheckResult,
} from "./data-verification";

export type CrosscheckLegValue = QuoteFields;

export interface CrosscheckLeg {
  sourceId: string;
  fetch: () => Promise<CrosscheckLegValue | null>;
}

export interface CrosscheckAttempt {
  sourceId: string;
  ok: boolean;
  ms: number;
  note: string;
}

export interface CrosscheckRepair {
  from: string;
  to: string;
  reason: string;
}

export type CrosscheckVerdict = "VERIFIED" | "REPAIRED" | "PARTIAL" | "REJECTED" | "UNVERIFIED";

export interface CrosscheckOutcome {
  verdict: CrosscheckVerdict;
  accepted: CrosscheckLegValue;
  servedBy: string | null;
  confirmedBy: string[];
  dissentBy: string[];
  conflicts: string[];
  lagging: string[];
  attempts: CrosscheckAttempt[];
  repairs: CrosscheckRepair[];
  reason: string;
}

export const CROSSCHECK_PRICE_TOL_PCT = DEFAULT_QUOTE_TOLERANCE.pricePct;

function isCooldownNote(note: string): boolean {
  return /circuit OPEN|cooling down|rate.?limit|HTTP 429|cooldown/i.test(note);
}

function legValueValid(v: CrosscheckLegValue | null): boolean {
  return v != null && v.price != null && Number.isFinite(v.price) && (v.price as number) > 0;
}

function priceCheck(xc: QuoteCrosscheckResult): { verdict: string; diffPct: number | null } {
  const f = xc.fields.find((x) => x.field === "price");
  return { verdict: f?.verdict ?? "UNVERIFIED", diffPct: f?.diffPct ?? null };
}

export async function crosscheckVerifiedFetch(args: {
  entityKey: string;
  legs: readonly CrosscheckLeg[];
}): Promise<CrosscheckOutcome> {
  const attempts: CrosscheckAttempt[] = [];
  const repairs: CrosscheckRepair[] = [];
  const served: Array<{ sourceId: string; value: CrosscheckLegValue }> = [];

  for (const leg of args.legs) {
    const t0 = Date.now();
    let value: CrosscheckLegValue | null = null;
    let note = "";
    try {
      value = await leg.fetch();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err ?? "");
      note = isCooldownNote(msg) ? `cooldown: ${msg.slice(0, 120)}` : `unavailable: ${msg.slice(0, 120)}`;
    }
    const ms = Date.now() - t0;
    if (!legValueValid(value)) {
      attempts.push({ sourceId: leg.sourceId, ok: false, ms, note: note || "no valid price served" });
      continue;
    }
    attempts.push({ sourceId: leg.sourceId, ok: true, ms, note: "served" });
    served.push({ sourceId: leg.sourceId, value: value as CrosscheckLegValue });
  }

  if (served.length === 0) {
    return {
      verdict: "UNVERIFIED",
      accepted: {},
      servedBy: null,
      confirmedBy: [],
      dissentBy: [],
      conflicts: [],
      lagging: [],
      attempts,
      repairs,
      reason: `no source served a valid price for ${args.entityKey} (${attempts.length} leg(s) consulted in priority order)`,
    };
  }

  const primary = served[0];
  const others = served.slice(1);

  if (others.length === 0) {
    return {
      verdict: "UNVERIFIED",
      accepted: { ...primary.value },
      servedBy: primary.sourceId,
      confirmedBy: [],
      dissentBy: [],
      conflicts: [],
      lagging: [],
      attempts,
      repairs,
      reason: `single-source price from ${primary.sourceId} for ${args.entityKey} — no independent second source available this pass, honestly unverified`,
    };
  }

  const confirmations: string[] = [];
  const dissents: string[] = [];
  let accepted: CrosscheckLegValue = { ...primary.value };
  let conflicts: string[] = [];
  let lagging: string[] = [];
  let confirmedXc: QuoteCrosscheckResult | null = null;
  let repairedTo: { sourceId: string; value: CrosscheckLegValue } | null = null;

  for (const other of others) {
    const xc = crosscheckQuote(primary.value, other.value);
    const price = priceCheck(xc);
    if (price.verdict === "MATCH") {
      confirmedXc = xc;
      confirmations.push(other.sourceId);
      accepted = xc.accepted;
      conflicts = xc.conflicts;
      lagging = xc.lagging;
      break;
    }
    dissents.push(other.sourceId);
    const cluster = crosscheckNumericField(
      [primary, ...others.filter((o) => dissents.includes(o.sourceId))].map((s) => ({ source: s.sourceId, value: s.value.price as number })),
      CROSSCHECK_PRICE_TOL_PCT,
    );
    if (cluster.verdict === "AGREE" && cluster.consensus != null) {
      const agreesWithPrimary = Math.abs((primary.value.price as number) - cluster.consensus) / Math.max(Math.abs(cluster.consensus), 1e-9) <= CROSSCHECK_PRICE_TOL_PCT / 100;
      if (agreesWithPrimary) {
        confirmedXc = xc;
        accepted = { ...primary.value };
        conflicts = xc.conflicts;
        lagging = xc.lagging;
        break;
      }
      repairedTo = other;
      accepted = { ...other.value };
      repairs.push({
        from: primary.sourceId,
        to: other.sourceId,
        reason: `2-of-3 majority: ${dissents.join(", ")} + ${other.sourceId} cluster at ${cluster.consensus.toFixed(2)} within ${CROSSCHECK_PRICE_TOL_PCT}% — the primary ${primary.sourceId} value (${primary.value.price}) is the outlier, overruled`,
      });
      break;
    }
  }

  if (confirmations.length > 0 && confirmedXc) {
    const price = priceCheck(confirmedXc);
    const verdict: CrosscheckVerdict = conflicts.length === 0 && lagging.length === 0 ? "VERIFIED" : "PARTIAL";
    return {
      verdict,
      accepted,
      servedBy: primary.sourceId,
      confirmedBy: [primary.sourceId, ...confirmations],
      dissentBy: dissents,
      conflicts,
      lagging,
      attempts,
      repairs,
      reason: `${args.entityKey} price ${primary.value.price} from ${primary.sourceId} confirmed by ${confirmations.join(", ")}${price.diffPct != null ? ` (Δ ${price.diffPct.toFixed(2)}% within ${CROSSCHECK_PRICE_TOL_PCT}%)` : ""}${dissents.length ? `; dissent: ${dissents.join(", ")} (named, never a veto)` : ""}${lagging.length ? `; lagging derived fields: ${lagging.join(", ")}` : ""}`,
    };
  }

  if (repairedTo) {
    return {
      verdict: "REPAIRED",
      accepted,
      servedBy: repairedTo.sourceId,
      confirmedBy: [repairedTo.sourceId, ...dissents.filter((d) => d !== repairedTo!.sourceId)],
      dissentBy: [primary.sourceId],
      conflicts,
      lagging,
      attempts,
      repairs,
      reason: `${args.entityKey} auto-repair: ${repairs[0]?.reason ?? ""} — repaired value ${accepted.price} from ${repairedTo.sourceId}`,
    };
  }

  conflicts = ["price"];
  return {
    verdict: "REJECTED",
    accepted: { ...primary.value },
    servedBy: primary.sourceId,
    confirmedBy: [],
    dissentBy: dissents,
    conflicts,
    lagging,
    attempts,
    repairs,
    reason: `${args.entityKey} price conflict: ${primary.sourceId} ${primary.value.price} vs ${dissents.map((d) => `${d} ${served.find((s) => s.sourceId === d)?.value.price}`).join(" vs ")} — no majority within ${CROSSCHECK_PRICE_TOL_PCT}%, the primary value is kept for display but NEVER written (verification-gated)`,
  };
}

export interface CrosscheckSelfTestResult {
  ok: boolean;
  checks: Array<{ name: string; pass: boolean; detail: string }>;
}

export async function crosscheckEngineSelfTest(): Promise<CrosscheckSelfTestResult> {
  const checks: CrosscheckSelfTestResult["checks"] = [];
  const mk = (name: string, pass: boolean, detail: string) => checks.push({ name, pass, detail });

  const confirmed = await crosscheckVerifiedFetch({
    entityKey: "SELFTEST-A",
    legs: [
      { sourceId: "a", fetch: async () => ({ price: 100, marketCapCr: 1000, week52High: 120, week52Low: 80 }) },
      { sourceId: "b", fetch: async () => ({ price: 101, marketCapCr: 1010, week52High: 121, week52Low: 81 }) },
    ],
  });
  mk(
    "agree confirms",
    confirmed.verdict === "VERIFIED" && confirmed.confirmedBy.length === 2 && confirmed.accepted.price === 101,
    `verdict=${confirmed.verdict} confirmedBy=${confirmed.confirmedBy.join("+")} accepted.price=${confirmed.accepted.price}`,
  );

  const repaired = await crosscheckVerifiedFetch({
    entityKey: "SELFTEST-B",
    legs: [
      { sourceId: "a", fetch: async () => ({ price: 100 }) },
      { sourceId: "b", fetch: async () => ({ price: 160 }) },
      { sourceId: "c", fetch: async () => ({ price: 162 }) },
    ],
  });
  mk(
    "majority repairs the outlier primary",
    repaired.verdict === "REPAIRED" && repaired.repairs.length === 1 && (repaired.accepted.price ?? 0) > 150 && repaired.dissentBy.includes("a"),
    `verdict=${repaired.verdict} repair=${repaired.repairs[0]?.from}→${repaired.repairs[0]?.to} accepted.price=${repaired.accepted.price}`,
  );

  const rejected = await crosscheckVerifiedFetch({
    entityKey: "SELFTEST-C",
    legs: [
      { sourceId: "a", fetch: async () => ({ price: 100 }) },
      { sourceId: "b", fetch: async () => ({ price: 160 }) },
    ],
  });
  mk(
    "split with no majority is rejected, primary kept for display",
    rejected.verdict === "REJECTED" && rejected.accepted.price === 100 && rejected.conflicts.includes("price"),
    `verdict=${rejected.verdict} accepted.price=${rejected.accepted.price} conflicts=${rejected.conflicts.join(",")}`,
  );

  const failing = await crosscheckVerifiedFetch({
    entityKey: "SELFTEST-D",
    legs: [
      { sourceId: "a", fetch: async () => null },
      { sourceId: "b", fetch: async () => { throw new Error("[http] circuit OPEN for example.com (30s left) — skipped instantly"); } },
      { sourceId: "c", fetch: async () => ({ price: 55 }) },
    ],
  });
  mk(
    "cooldown/failing legs are skipped, the next source serves (sequential failover)",
    failing.verdict === "UNVERIFIED" && failing.servedBy === "c" && failing.attempts.some((a) => a.note.startsWith("cooldown:")),
    `verdict=${failing.verdict} servedBy=${failing.servedBy} attempts=${failing.attempts.map((a) => `${a.sourceId}:${a.ok ? "ok" : a.note.slice(0, 12)}`).join(" | ")}`,
  );

  const single = await crosscheckVerifiedFetch({
    entityKey: "SELFTEST-E",
    legs: [{ sourceId: "a", fetch: async () => ({ price: 42 }) }],
  });
  mk(
    "single source stays honestly UNVERIFIED (never claimed verified)",
    single.verdict === "UNVERIFIED" && single.accepted.price === 42,
    `verdict=${single.verdict} accepted.price=${single.accepted.price}`,
  );

  return { ok: checks.every((c) => c.pass), checks };
}
