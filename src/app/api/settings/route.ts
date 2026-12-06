import { NextResponse } from "next/server";
import { aiClient } from "@/lib/ai/universal";
import { adminGateOk } from "@/lib/admin-gate";
import {
  getAiConfigStatus,
  saveAiConfig,
  clearAiConfig,
  getStorageStats,
  getTourState,
  completeTour,
  clearTour,
} from "@/lib/app-settings";
import { autoFetchEnabled, setAutoFetchEnabled } from "@/lib/auto-fetch-control";
import { readJsonBody, jsonBodyErrorResponse } from "@/lib/api-helpers";

export const dynamic = "force-dynamic";

const GATED_ENGINES = [
  "CONTINUOUS-SWEEP COORDINATOR — with auto-fetch ON it sweeps EVERYTHING continuously until current, then one full sweep per 30-minute cooldown (order-wins · IPO · mutual funds · master pass · user-list research inside its sweeps)",
  "Auto-import pilot (delta-driven re-reads)",
  "Live-sync auto cycles",
  "Daily research engine (18:45 IST master pass — fallback slot)",
  "Order tracker sweeps (fallback slots 09:30 + 19:30 IST)",
  "IPO tracker sweep (fallback slot 20:00 IST)",
  "Mutual funds deep sweep (daily 20:30 IST — all pending funds per pass)",
  "Mutual fund NAV backfill engine",
  "Self-heal passes (30-min + daily)",
  "App improvement sweep (hourly)",
  "Alert digest engine",
  "Peer benchmark history (weekly)",
  "Engine refresh service",
  "Deep-history pilot",
  "Price backfill engine",
  "User-list research (portfolio/watchlist dossiers — inside the coordinator's sweeps)",
  "Broker auto-sync (daily 09:00 IST)",
];

async function payload() {
  const [ai, enabled, storage, continuousSweep, tour] = await Promise.all([
    getAiConfigStatus().catch(() => null),
    autoFetchEnabled().catch(() => true),
    getStorageStats().catch((err: unknown) => {
      console.error("[settings] storage stats failed (reported, not fatal):", (err as Error).message);
      return null;
    }),
    import("@/lib/market-data/continuous-sweep-service")
      .then((m) => m.getContinuousSweepStatus())
      .catch(() => null),
    getTourState().catch(() => ({ completedAt: null })),
  ]);
  return {
    ai,
    autoFetch: { enabled, gatedEngines: GATED_ENGINES },
    continuousSweep,
    storage,
    tour,
  };
}

export async function GET() {
  try {
    return NextResponse.json(await payload());
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}

export async function POST(req: Request) {

  if (!adminGateOk(req.headers)) {
    return NextResponse.json({ ok: false, error: "admin token required (x-admin-token) — CP_INVEST_ADMIN_TOKEN is set" }, { status: 403 });
  }
  try {

    const parsed = await readJsonBody<{
      action?: string;
      baseUrl?: string | null;
      apiKey?: string;
      model?: string | null;
      autoFetch?: boolean;
      confirm?: string;
    }>(req, { fallback: {} });
    if (!parsed.ok) return jsonBodyErrorResponse(parsed);
    const body = parsed.body;

    if (body.action === "save-ai") {
      if (!body.apiKey || typeof body.apiKey !== "string") {
        return NextResponse.json({ ok: false, error: "apiKey is required for save-ai" }, { status: 400 });
      }

      if (body.baseUrl != null && typeof body.baseUrl !== "string") {
        return NextResponse.json({ ok: false, error: "baseUrl must be a string" }, { status: 400 });
      }
      if (body.model != null && typeof body.model !== "string") {
        return NextResponse.json({ ok: false, error: "model must be a string" }, { status: 400 });
      }
      const res = await saveAiConfig(body.baseUrl ?? null, body.apiKey, body.model ?? undefined);
      if (!res.ok) return NextResponse.json({ ok: false, error: res.error, ...(await payload()) }, { status: 400 });
      return NextResponse.json({ saved: res.wrote, ...(await payload()) });
    }

    if (body.action === "clear-ai") {
      if (body.confirm !== "DELETE") {
        return NextResponse.json(
          { ok: false, error: "the saved key is protected — type DELETE in the confirmation field to remove it permanently", ...(await payload()) },
          { status: 400 },
        );
      }
      const res = await clearAiConfig(body.confirm);
      if (!res.ok) return NextResponse.json({ ok: false, error: res.error, ...(await payload()) }, { status: 500 });
      return NextResponse.json({ saved: res.wrote, ...(await payload()) });
    }

    if (body.action === "tour-done") {
      await completeTour();
      return NextResponse.json(await payload());
    }

    if (body.action === "tour-clear") {
      await clearTour();
      return NextResponse.json(await payload());
    }

    if (body.action === "test-ai") {
      const t0 = Date.now();
      try {

        const client = await aiClient();
        const completion = await client.chat.completions.create({
          messages: [{ role: "user", content: "Reply with the single word: ok" }],
        });
        const text = completion?.choices?.[0]?.message?.content ?? "";

        const modelNote = client.modelAuto
          ? `model: auto → ${client.model ?? "the provider's current default (Z.AI picks its latest flagship)"} (auto-updates)`
          : `model: ${client.model}`;
        return NextResponse.json({
          test: {
            ok: true,
            latencyMs: Date.now() - t0,
            reply: text.slice(0, 40) || "(empty reply, but the call succeeded)",
            note: `AI working — provider: ${client.provider.label}, ${modelNote}.`,
          },
          ...(await payload()),
        });
      } catch (err) {
        return NextResponse.json({
          test: {
            ok: false,
            latencyMs: Date.now() - t0,
            reply: null,
            note: `AI call failed: ${(err as Error).message}. Paste ANY provider's key (Settings → AI API key — Z.AI, OpenRouter, OpenAI, Groq, DeepSeek, local Ollama all work) and try again.`,
          },
          ...(await payload()),
        });
      }
    }

    if (typeof body.autoFetch === "boolean") {
      await setAutoFetchEnabled(body.autoFetch);
      if (body.autoFetch) {

        try {
          const { pokeContinuousSweep } = await import("@/lib/market-data/continuous-sweep-service");
          pokeContinuousSweep();
        } catch {
        }
      }
      return NextResponse.json({
        autoFetchSet: body.autoFetch,
        ...(await payload()),
      });
    }

    return NextResponse.json({ ok: false, error: "Nothing to do — send {autoFetch} or {action}." }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message.slice(0, 200) }, { status: 500 });
  }
}
