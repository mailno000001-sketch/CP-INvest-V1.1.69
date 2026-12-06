import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { computeGoalState, getActiveGoalProfile, goalSnapshotHistory, updateGoalProfile } from "@/lib/goal-service";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const [state, history] = await Promise.all([computeGoalState(), goalSnapshotHistory(90)]);

    let changeLog: Array<{
      id: string;
      field: string;
      oldValue: string | null;
      newValue: string;
      reason: string | null;
      createdAt: Date;
    }> = [];
    try {
      changeLog = await db.goalProfileLog.findMany({ orderBy: { createdAt: "desc" }, take: 25 });
    } catch {
      changeLog = [];
    }
    return NextResponse.json({ goal: state, history, changeLog });
  } catch (error) {
    console.error("goal state error", error);
    return NextResponse.json({ ok: false, error: "Failed to compute the goal state" }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const parsed = await readJsonBody<Record<string, unknown>>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const reason = typeof body?.reason === "string" ? body.reason : undefined;
    const result = await updateGoalProfile(body ?? {}, reason);
    if ("error" in result) {
      return NextResponse.json({ ok: false, error: result.error }, { status: 400 });
    }
    const state = await computeGoalState();
    return NextResponse.json({ profile: result.profile, changed: result.changed, goal: state });
  } catch (error) {
    console.error("goal update error", error);
    return NextResponse.json({ ok: false, error: "Failed to update the goal profile" }, { status: 500 });
  }
}

export async function POST() {

  try {
    await getActiveGoalProfile();
    const state = await computeGoalState();
    return NextResponse.json({ goal: state });
  } catch (error) {
    console.error("goal ensure error", error);
    return NextResponse.json({ ok: false, error: "Failed to initialise the goal profile" }, { status: 500 });
  }
}
