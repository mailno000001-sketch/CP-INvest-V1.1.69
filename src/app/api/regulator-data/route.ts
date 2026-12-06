import { NextResponse } from "next/server";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";
import { db } from "@/lib/db";
import { sweepRegulatorData, getRegulatorSchedule, REGULATOR_METRICS } from "@/lib/market-data/regulator-data";

export const dynamic = "force-dynamic";

const DETERMINISTIC_METRICS = [
  { regulator: "NPCI", metricKey: "UPI_VOLUME_MN", label: "NPCI UPI monthly volume", unit: "Mn" },
  { regulator: "NPCI", metricKey: "UPI_VALUE_CR", label: "NPCI UPI monthly value", unit: "Cr" },
  { regulator: "AMFI", metricKey: "MONTHLY_SIP_CR", label: "AMFI monthly SIP contribution", unit: "Cr" },
  { regulator: "AMFI", metricKey: "MONTHLY_NETFLOW_CR", label: "AMFI monthly net equity flow", unit: "Cr" },
  { regulator: "IMD", metricKey: "MONSOON_ALLINDIA_RAIN_MM", label: "IMD all-India weekly rainfall", unit: "mm" },
  { regulator: "IMD", metricKey: "MONSOON_NORTHWEST_RAIN_MM", label: "IMD northwest weekly rainfall", unit: "mm" },
  { regulator: "IMD", metricKey: "MONSOON_CENTRAL_RAIN_MM", label: "IMD central weekly rainfall", unit: "mm" },
  { regulator: "IMD", metricKey: "MONSOON_SOUTHPENINSULA_RAIN_MM", label: "IMD south peninsula weekly rainfall", unit: "mm" },
  { regulator: "IMD", metricKey: "MONSOON_EASTNORTHEAST_RAIN_MM", label: "IMD east & northeast weekly rainfall", unit: "mm" },
  { regulator: "CEA", metricKey: "POWER_DEMAND_MU", label: "CEA daily power demand met", unit: "MU" },
  { regulator: "PPAC", metricKey: "PETROL_DELHI", label: "PPAC petrol price, Delhi", unit: "₹/L" },
  { regulator: "PPAC", metricKey: "DIESEL_DELHI", label: "PPAC diesel price, Delhi", unit: "₹/L" },
  { regulator: "PPAC", metricKey: "PETROL_MUMBAI", label: "PPAC petrol price, Mumbai", unit: "₹/L" },
  { regulator: "PPAC", metricKey: "DIESEL_MUMBAI", label: "PPAC diesel price, Mumbai", unit: "₹/L" },
  { regulator: "TRAI", metricKey: "WIRELESS_SUBS_MN", label: "TRAI wireless subscribers", unit: "Mn" },
  { regulator: "TRAI", metricKey: "BROADBAND_SUBS_MN", label: "TRAI broadband subscribers", unit: "Mn" },
] as const;

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const regulator = (url.searchParams.get("regulator") ?? "").trim().toUpperCase() || null;
    const points = await db.regulatorDataPoint.findMany({
      where: regulator ? { regulator } : undefined,
      orderBy: [{ periodLabel: "desc" }, { updatedAt: "desc" }],
      take: 150,
    });

    const metricDefs = [
      ...REGULATOR_METRICS.map((m) => ({ regulator: m.regulator, metricKey: m.metricKey, label: m.label, unit: m.unit })),
      ...DETERMINISTIC_METRICS.map((m) => ({ regulator: m.regulator, metricKey: m.metricKey, label: m.label, unit: m.unit })),
    ];
    const metrics = await Promise.all(
      metricDefs.map(async (m) => {
        const latest = await db.regulatorDataPoint.findFirst({
          where: { regulator: m.regulator, metricKey: m.metricKey },
          orderBy: [{ periodLabel: "desc" }, { updatedAt: "desc" }],
        });
        const count = await db.regulatorDataPoint.count({
          where: { regulator: m.regulator, metricKey: m.metricKey },
        });
        return {
          regulator: m.regulator,
          metricKey: m.metricKey,
          label: m.label,
          unit: m.unit,
          pointsStored: count,
          latest:
            latest && Number.isFinite(latest.value)
              ? { periodLabel: latest.periodLabel, value: latest.value, asOfKey: latest.updatedAt.toISOString().slice(0, 10), sourceName: latest.sourceName, note: latest.note }
              : null,
        };
      }),
    );
    return NextResponse.json({
      metrics,
      points,
      schedule: getRegulatorSchedule(),
    });
  } catch (error) {
    console.error("regulator-data error", error);
    return NextResponse.json({ ok: false, error: "Regulator data tracker failed" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const parsed = await readJsonBody<{ regulators?: unknown }>(request, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;
    const regulators = Array.isArray(body?.regulators)
      ? body.regulators.filter((r): r is string => typeof r === "string" && r.trim().length > 0).map((r) => r.trim().toUpperCase()).slice(0, 10)
      : undefined;
    void sweepRegulatorData({ regulators }).catch((e: unknown) => {
      console.error("[regulator-data] background sweep failed:", (e as Error)?.message);
    });
    return NextResponse.json({ ok: true, started: true, schedule: getRegulatorSchedule() });
  } catch (error) {
    console.error("regulator-data sweep error", error);
    return NextResponse.json({ ok: false, error: "Regulator sweep failed to start" }, { status: 500 });
  }
}
