import { describe, expect, test } from "bun:test";
import {
  readForceFlag,
  statusRoute,
  trackerSweepPost,
  resultSweepPost,
  readJsonBody,
  readBoundedText,
  jsonBodyErrorResponse,
  MAX_JSON_BODY_BYTES,
} from "../../src/lib/api-helpers";

function postReq(body: unknown): Request {
  return new Request("http://localhost/api/x", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("readJsonBody — the bounded route-side body read (2026-11-21 fix)", () => {
  test("a normal JSON body parses to its object", async () => {
    const r = await readJsonBody<{ action?: string }>(postReq({ action: "sweep" }));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.body.action).toBe("sweep");
  });

  test("empty / malformed body → the caller's fallback when given (the house .catch convention, now explicit)", async () => {
    const fb = await readJsonBody<{ action?: string }>(postReq(""), { fallback: {} });
    expect(fb.ok).toBe(true);
    if (fb.ok) expect(fb.body).toEqual({});
    const fb2 = await readJsonBody<Record<string, unknown> | null>(postReq("not json"), { fallback: null });
    expect(fb2.ok).toBe(true);
    if (fb2.ok) expect(fb2.body).toBeNull();

    const fb3 = await readJsonBody(postReq("   "), { fallback: { x: 1 } });
    expect(fb3.ok).toBe(true);
    if (fb3.ok) expect((fb3.body as { x: number }).x).toBe(1);
  });

  test("empty / malformed body with NO fallback → the honest 400 client error (junk input is a 4xx, never a thrown 500)", async () => {
    const empty = await readJsonBody(postReq(""));
    expect(empty.ok).toBe(false);
    if (!empty.ok) {
      expect(empty.status).toBe(400);
      expect(empty.error).toContain("empty request body");
    }
    const junk = await readJsonBody(postReq("not json"));
    expect(junk.ok).toBe(false);
    if (!junk.ok) {
      expect(junk.status).toBe(400);
      expect(junk.error).toContain("not valid JSON");
    }
    const res = jsonBodyErrorResponse({ status: 400, error: "request body is not valid JSON" });
    expect(res.status).toBe(400);
  });

  test("an over-cap body → 413 naming the cap, NEVER degraded to the fallback (the stream is cancelled at the cap)", async () => {

    expect(MAX_JSON_BODY_BYTES).toBe(1_000_000);
    const over = await readJsonBody(postReq("x".repeat(17)), { fallback: {}, maxBytes: 16 });
    expect(over.ok).toBe(false);
    if (!over.ok) {
      expect(over.status).toBe(413);
      expect(over.error).toContain("16-byte cap");
      expect(over.error).toContain("17 bytes");
    }

    const at = await readJsonBody(postReq("x".repeat(16)), { maxBytes: 16 });
    expect(at.ok).toBe(false);
    if (!at.ok) expect(at.status).toBe(400);
    const fits = await readJsonBody(postReq('{"a":1}'), { maxBytes: 16 });
    expect(fits.ok).toBe(true);

    const res = jsonBodyErrorResponse({ status: 413, error: "over" });
    expect(res.status).toBe(413);
  });

  test("readBoundedText — the same cap for raw-text bodies (the CSV import leg)", async () => {
    const ok = await readBoundedText(postReq("ticker,qty\nRELIANCE,10"));
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.body).toContain("RELIANCE");
    const over = await readBoundedText(new Request("http://localhost/api/x", { method: "POST", body: "y".repeat(33) }), { maxBytes: 32 });
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.status).toBe(413);

    const none = await readBoundedText(new Request("http://localhost/api/x", { method: "POST" }));
    expect(none.ok).toBe(true);
    if (none.ok) expect(none.body).toBe("");
  });
});

describe("readForceFlag — the optional { force: true } body flag", () => {
  test("true only when the body literally says force: true", async () => {
    expect(await readForceFlag(postReq({ force: true }))).toBe(true);
    expect(await readForceFlag(postReq({ force: false }))).toBe(false);
    expect(await readForceFlag(postReq({}))).toBe(false);
  });

  test("empty / invalid JSON body → false (a normal rate-limited request), never a throw", async () => {
    expect(await readForceFlag(postReq(""))).toBe(false);
    expect(await readForceFlag(new Request("http://localhost/api/x", { method: "POST" }))).toBe(false);
    expect(await readForceFlag(postReq("not json at all"))).toBe(false);
  });
});

describe("statusRoute — the shared status GET shape", () => {
  test("ok: { ok: true, status, ...extra }", async () => {
    const r = await statusRoute(async () => ({ lastRunAt: "2026-09-12T10:00:00Z" }), "live/x", {
      minPointsForRisk: 30,
    });
    expect(r.status).toBe(200);
    const d = (await r.json()) as Record<string, unknown>;
    expect(d.ok).toBe(true);
    expect((d.status as { lastRunAt: string }).lastRunAt).toBe("2026-09-12T10:00:00Z");
    expect(d.minPointsForRisk).toBe(30);
  });

  test("throwing status fn → honest 500 with the message's first 200 chars", async () => {
    const r = await statusRoute(async () => {
      throw new Error("boom".repeat(100));
    }, "live/x");
    expect(r.status).toBe(500);
    const d = (await r.json()) as { ok: boolean; error: string };
    expect(d.ok).toBe(false);
    expect(d.error.length).toBeLessThanOrEqual(200);
    expect(d.error.startsWith("boom")).toBe(true);
  });
});

describe("trackerSweepPost — corporate-actions/insider style sweeps", () => {
  const schedule = (inFlight: boolean, nextEligibleAt: string) => ({ inFlight, nextEligibleAt });

  test("already in flight → { started: false, inFlight: true } and NO sweep call", async () => {
    let swept = 0;
    const r = await trackerSweepPost(postReq({ force: true }), {
      tag: "test",
      getSchedule: () => schedule(true, "2000-01-01T00:00:00Z"),
      sweep: async () => {
        swept++;
      },
      failedLabel: "failed",
    });
    const d = (await r.json()) as Record<string, unknown>;
    expect(d.started).toBe(false);
    expect(d.inFlight).toBe(true);
    expect(swept).toBe(0);
  });

  test("not forced + not yet eligible → rateLimited with the honest error", async () => {
    const future = new Date(Date.now() + 60_000).toISOString();
    let swept = 0;
    const r = await trackerSweepPost(postReq({}), {
      tag: "test",
      getSchedule: () => schedule(false, future),
      sweep: async () => {
        swept++;
      },
      failedLabel: "failed",
    });
    const d = (await r.json()) as Record<string, unknown>;
    expect(d.rateLimited).toBe(true);
    expect(d.started).toBe(false);
    expect(swept).toBe(0);
  });

  test("forced (or eligible) → started: true, sweep launched in the background", async () => {
    let swept = 0;
    const future = new Date(Date.now() + 60_000).toISOString();
    const r = await trackerSweepPost(postReq({ force: true }), {
      tag: "test",
      getSchedule: () => schedule(false, future),
      sweep: async () => {
        swept++;
      },
      failedLabel: "failed",
    });
    const d = (await r.json()) as Record<string, unknown>;
    expect(d.started).toBe(true);
    expect(d.inFlight).toBe(true);

    await new Promise((res) => setTimeout(res, 5));
    expect(swept).toBe(1);
  });

  test("a throwing sweep rejects are caught (never an unhandled rejection), response stays started", async () => {
    const past = new Date(Date.now() - 60_000).toISOString();
    const r = await trackerSweepPost(postReq({}), {
      tag: "test",
      getSchedule: () => schedule(false, past),
      sweep: async () => {
        throw new Error("sweep exploded");
      },
      failedLabel: "failed",
    });
    expect(r.status).toBe(200);
    await new Promise((res) => setTimeout(res, 5));
  });
});

describe("resultSweepPost — ipo/orders style sweeps", () => {
  test("result passes through unchanged when ok", async () => {
    const r = await resultSweepPost(postReq({}), async () => ({ ok: true, inserted: 7 }), "failed");
    const d = (await r.json()) as Record<string, unknown>;
    expect(d.ok).toBe(true);
    expect(d.inserted).toBe(7);
    expect(d.rateLimited).toBeUndefined();
  });

  test("rate-limited result gets rateLimited: true stamped on", async () => {
    const r = await resultSweepPost(postReq({}), async () => ({ ok: false, error: "rate-limited (swept recently)" }), "failed");
    const d = (await r.json()) as Record<string, unknown>;
    expect(d.ok).toBe(false);
    expect(d.rateLimited).toBe(true);
  });

  test("other errors pass through without the rateLimited flag; throwing → 500", async () => {
    const r = await resultSweepPost(postReq({}), async () => ({ ok: false, error: "junk" }), "failed");
    const d = (await r.json()) as Record<string, unknown>;
    expect(d.rateLimited).toBeUndefined();

    const r2 = await resultSweepPost(postReq({}), async () => {
      throw new Error("explode");
    }, "Sweep failed");
    expect(r2.status).toBe(500);
    const d2 = (await r2.json()) as { error: string };
    expect(d2.error).toBe("Sweep failed");
  });
});
