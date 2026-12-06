import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  compositeWeightFit,
  compositeWeightPromotion,
  COMPOSITE_MULTIPLIERS_SETTING_KEY,
  appliedMultipliersFromPayload,
  parseAppliedMultipliers,
  serializeAppliedMultipliers,
  type AppliedCompositeMultipliers,
} from "@/lib/engine/composite-weight-fit";
import { readScoringOutcomeRows } from "@/lib/market-data/scoring-outcome-rows";
import { istDateKey } from "@/lib/market-data/market-indicators";
import { invalidateCache } from "@/lib/analytics-service";
import { readJsonBody, jsonBodyErrorResponse, type JsonBodyResult } from "@/lib/api-helpers";
import { adminGateOk } from "@/lib/admin-gate";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const read = await readScoringOutcomeRows();
    const rows = read.rows.map((r) => ({
      ii: r.ii,
      quality: r.quality,
      compounder: r.compounder,
      ltis: r.ltis,
      realizedForwardPct: r.realized12mPct,
    }));
    const fit = compositeWeightFit({ rows });
    const promotion = compositeWeightPromotion({ rows });

    let appliedMultipliers: AppliedCompositeMultipliers | null = null;
    try {
      const row = await db.appSetting.findUnique({
        where: { key: COMPOSITE_MULTIPLIERS_SETTING_KEY },
        select: { value: true },
      });
      appliedMultipliers = parseAppliedMultipliers(row?.value ?? null);
    } catch {
      appliedMultipliers = null;
    }
    return NextResponse.json({
      fit,
      promotion,
      appliedMultipliers,
      rowsRead: read.rowsRead,
      rowsComplete: fit.rowsComplete,
      read: {
        rowsRead: read.rowsRead,
        distinctTickers: read.distinctTickers,
        rowsRealized: read.rowsRealized,
        note: read.note,
      },
      note:
        `${read.note} · the prediction side learns its weights from outcomes; this is the scoring side's challenger — ` +
        `the hand-set weights stand until the evidence separates · the promotion gate (${promotion.verdict}) rides the same champion-challenger law the prediction side enforces` +
        (appliedMultipliers !== null
          ? ` · composite multipliers APPLIED (Wave K1, owner order — applied at ${appliedMultipliers.appliedAtKey}; the WeightLearnLog carries the trail)`
          : ""),
    });
  } catch (err) {
    console.error("[api/composite-fit] GET failed:", err);
    return NextResponse.json(
      { ok: false, error: "The composite weight-fit study failed — could not read the stored snapshots. Try again in a moment." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {

  let parsed: JsonBodyResult<unknown>;
  try {
    parsed = await readJsonBody<unknown>(request);
  } catch (readErr) {
    console.error("[api/composite-fit] request body read failed:", readErr);
    return NextResponse.json({ ok: false, error: "The request body could not be read — nothing was changed." }, { status: 500 });
  }
  if (!parsed.ok) return jsonBodyErrorResponse(parsed);
  const body = parsed.body;
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json(
      { ok: false, error: "The apply request body must be an object { action, multipliers, reason? } — nothing was changed." },
      { status: 400 },
    );
  }
  const rec = body as Record<string, unknown>;
  if (rec.action !== "apply") {
    return NextResponse.json(
      { ok: false, error: `Unknown action "${String(rec.action)}" — the only supported action is "apply". Nothing was changed.` },
      { status: 400 },
    );
  }
  if (!adminGateOk(request.headers)) {
    return NextResponse.json(
      { ok: false, error: "admin token required (x-admin-token) to apply composite multipliers — CP_INVEST_ADMIN_TOKEN is set" },
      { status: 403 },
    );
  }
  const reason =
    typeof rec.reason === "string" && rec.reason.trim().length > 0
      ? rec.reason.trim().slice(0, 500)
      : "owner-ordered apply (no reason given)";
  const appliedAtKey = istDateKey(new Date());

  const payload = appliedMultipliersFromPayload(rec.multipliers, appliedAtKey, reason);
  if (payload === null) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "The multipliers payload was refused — it must be the promotion payload's array with ALL FOUR members (II, BQ, Compounder, LTS), " +
          "each a finite multiplier inside the [0.50, 1.50] band the fit itself enforces. Nothing was changed; the hand-set weights stand.",
      },
      { status: 400 },
    );
  }

  try {

    const existingRow = await db.appSetting.findUnique({
      where: { key: COMPOSITE_MULTIPLIERS_SETTING_KEY },
      select: { value: true },
    });
    const existing = parseAppliedMultipliers(existingRow?.value ?? null);
    if (
      existing !== null &&
      existing.ii === payload.ii &&
      existing.quality === payload.quality &&
      existing.compounder === payload.compounder &&
      existing.ltis === payload.ltis
    ) {
      return NextResponse.json({
        applied: false,
        alreadyApplied: true,
        appliedMultipliers: existing,
        note:
          `these exact multipliers are already applied (applied at ${existing.appliedAtKey}) — nothing was written again. ` +
          `The WeightLearnLog trail of the original apply order stands.`,
      });
    }

    const storeJson = serializeAppliedMultipliers(payload);
    await db.appSetting.upsert({
      where: { key: COMPOSITE_MULTIPLIERS_SETTING_KEY },
      create: { key: COMPOSITE_MULTIPLIERS_SETTING_KEY, value: storeJson },
      update: { value: storeJson },
    });

    const priorApplies = await db.weightLearnLog.count({ where: { trigger: "composite-promotion" } });
    await db.weightLearnLog.create({
      data: {
        fromVersion: priorApplies,
        toVersion: priorApplies + 1,
        changesJson: JSON.stringify({
          appliedAtKey,
          reason,
          multipliers: [
            { component: "II", multiplier: payload.ii },
            { component: "BQ", multiplier: payload.quality },
            { component: "Compounder", multiplier: payload.compounder },
            { component: "LTS", multiplier: payload.ltis },
          ],
        }),
        summary:
          `Wave K1 — owner applied promoted composite multipliers: II ×${payload.ii.toFixed(3)}, BQ ×${payload.quality.toFixed(3)}, ` +
          `CMPD ×${payload.compounder.toFixed(3)}, LTS ×${payload.ltis.toFixed(3)} (reason: ${reason})`,
        trigger: "composite-promotion",
      },
    });
  } catch (persistErr) {
    console.error("[api/composite-fit] apply persist failed:", persistErr);
    return NextResponse.json(
      {
        ok: false,
        error:
          "The apply order was validated but the store write failed — nothing was half-applied; the hand-set weights stand. Try again in a moment.",
      },
      { status: 500 },
    );
  }

  try {
    invalidateCache();
  } catch (cacheErr) {
    console.warn("[api/composite-fit] analytics cache invalidate failed (the next TTL rebuild picks the store up):", cacheErr);
  }

  return NextResponse.json({
    applied: true,
    alreadyApplied: false,
    appliedMultipliers: payload,
    note:
      `composite multipliers applied (Wave K1, owner order — applied at ${appliedAtKey}): II ×${payload.ii.toFixed(3)}, ` +
      `BQ ×${payload.quality.toFixed(3)}, CMPD ×${payload.compounder.toFixed(3)}, LTS ×${payload.ltis.toFixed(3)}. ` +
      `The WeightLearnLog carries the trail (trigger "composite-promotion"); the served composite multiplies them through from the next read.`,
  });
}
