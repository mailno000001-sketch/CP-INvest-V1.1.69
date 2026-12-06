import { NextResponse } from "next/server";
import { db } from "@/lib/db";

export const MAX_JSON_BODY_BYTES = 1_000_000;

export type JsonBodyResult<T> =
  | { ok: true; body: T }
  | { ok: false; status: 400 | 413; error: string };

export async function readJsonBody<T = Record<string, unknown>>(
  request: Request,
  opts?: { fallback?: T; maxBytes?: number },
): Promise<JsonBodyResult<T>> {
  const cap = opts?.maxBytes ?? MAX_JSON_BODY_BYTES;
  let raw: string;
  if (request.body == null) {
    raw = "";
  } else {
    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value == null) continue;
      total += value.byteLength;
      if (total > cap) {
        void reader.cancel().catch(() => {});
        return {
          ok: false,
          status: 413,
          error: `request body exceeded the ${cap}-byte cap (${total} bytes read before refusal) — the body read is bounded, never silently truncated`,
        };
      }
      chunks.push(value);
    }
    const merged = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
      merged.set(c, off);
      off += c.byteLength;
    }
    raw = new TextDecoder("utf-8").decode(merged);
  }
  if (raw.trim().length === 0) {
    return opts !== undefined && "fallback" in opts
      ? { ok: true, body: opts.fallback as T }
      : { ok: false, status: 400, error: "empty request body — expected a JSON body" };
  }
  try {
    return { ok: true, body: JSON.parse(raw) as T };
  } catch {
    return opts !== undefined && "fallback" in opts
      ? { ok: true, body: opts.fallback as T }
      : { ok: false, status: 400, error: "request body is not valid JSON" };
  }
}

export function jsonBodyErrorResponse(r: { status: 400 | 413; error: string }): NextResponse {
  return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
}

export async function readBoundedText(
  request: Request,
  opts?: { maxBytes?: number },
): Promise<JsonBodyResult<string>> {
  const cap = opts?.maxBytes ?? MAX_JSON_BODY_BYTES;
  if (request.body == null) return { ok: true, body: "" };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value == null) continue;
    total += value.byteLength;
    if (total > cap) {
      void reader.cancel().catch(() => {});
      return {
        ok: false,
        status: 413,
        error: `request body exceeded the ${cap}-byte cap (${total} bytes read before refusal) — the body read is bounded, never silently truncated`,
      };
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return { ok: true, body: new TextDecoder("utf-8").decode(merged) };
}

export async function readBoundedBytes(
  request: Request,
  opts?: { maxBytes?: number },
): Promise<{ ok: true; body: Buffer } | { ok: false; status: 413; error: string }> {
  const cap = opts?.maxBytes ?? MAX_JSON_BODY_BYTES;
  if (request.body == null) return { ok: true, body: Buffer.alloc(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value == null) continue;
    total += value.byteLength;
    if (total > cap) {
      void reader.cancel().catch(() => {});
      return {
        ok: false,
        status: 413,
        error: `request body exceeded the ${cap}-byte cap (${total} bytes read before refusal) — the body read is bounded, never silently truncated`,
      };
    }
    chunks.push(value);
  }
  const merged = Buffer.allocUnsafe(total);
  let off = 0;
  for (const c of chunks) {
    merged.set(c, off);
    off += c.byteLength;
  }
  return { ok: true, body: merged };
}

export async function readForceFlag(request: Request): Promise<boolean> {
  const parsed = await readJsonBody<{ force?: boolean } | null>(request, { fallback: null });
  return parsed.ok ? parsed.body?.force === true : false;
}

async function readSweepFlags(request: Request): Promise<{ force: boolean; backfill: boolean }> {
  const parsed = await readJsonBody<{ force?: boolean; backfill?: boolean } | null>(request, { fallback: null });
  return parsed.ok
    ? { force: parsed.body?.force === true, backfill: parsed.body?.backfill === true }
    : { force: false, backfill: false };
}

export async function statusRoute(
  fn: () => Promise<unknown>,
  label: string,
  extra?: Record<string, unknown>,
): Promise<NextResponse> {
  try {
    const status = await fn();
    return NextResponse.json({ ok: true, status, ...(extra ?? {}) });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[api/${label}] GET failed:`, msg);
    return NextResponse.json(
      { ok: false, error: msg.slice(0, 200) },
      { status: 500 },
    );
  }
}

export async function trackerSweepPost(
  request: Request,
  opts: {
    tag: string;
    getSchedule: () => { inFlight: boolean; nextEligibleAt: string };
    sweep: (opts: { force: boolean; backfill: boolean }) => Promise<unknown>;
    failedLabel: string;
    backfillMonths?: () => Promise<number>;
  },
): Promise<NextResponse> {
  try {
    const { force, backfill } = await readSweepFlags(request);
    const schedule = opts.getSchedule();
    if (schedule.inFlight) {
      return NextResponse.json({ ok: true, started: false, inFlight: true, schedule });
    }
    if (!force && Date.now() < Date.parse(schedule.nextEligibleAt)) {
      return NextResponse.json({
        ok: true,
        started: false,
        rateLimited: true,
        error: "rate-limited (swept recently)",
        schedule,
      });
    }
    void opts.sweep({ force, backfill }).catch((e: unknown) => {
      console.error(`[${opts.tag}] POST sweep failed:`, (e as Error).message?.slice(0, 140));
    });
    let months = 0;
    if (backfill && opts.backfillMonths) {
      try {
        months = await opts.backfillMonths();
      } catch {
        months = 0;
      }
    }
    return NextResponse.json({ ok: true, started: true, inFlight: true, schedule: opts.getSchedule(), backfill: { months } });
  } catch (error) {
    console.error(`${opts.tag} sweep error`, error);

    return NextResponse.json({ ok: false, error: opts.failedLabel }, { status: 500 });
  }
}

export async function resultSweepPost(
  request: Request,
  sweep: (opts: { force: boolean; backfill: boolean }) => Promise<{ ok: boolean; error?: string }>,
  failedLabel: string,
): Promise<NextResponse> {
  try {
    const { force, backfill } = await readSweepFlags(request);
    const result = await sweep({ force, backfill });
    if (!result.ok && result.error && /rate-limited/i.test(result.error)) {
      return NextResponse.json({ ...result, rateLimited: true });
    }
    return NextResponse.json(result);
  } catch (error) {
    console.error(`${failedLabel} sweep error`, error);

    return NextResponse.json({ ok: false, error: failedLabel }, { status: 500 });
  }
}

export async function resolveFundId(id: string): Promise<string | null> {
  const byId = await db.mutualFund.findUnique({ where: { id }, select: { id: true } });
  if (byId) return byId.id;
  if (id.trim().length > 0) {
    const byAmfi = await db.mutualFund.findUnique({ where: { amfiCode: id }, select: { id: true } });
    if (byAmfi) return byAmfi.id;
    const byName = await db.mutualFund.findFirst({ where: { schemeName: id }, select: { id: true } });
    if (byName) return byName.id;
  }
  return null;
}
