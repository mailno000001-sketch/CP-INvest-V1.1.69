import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  httpFetch,
  readBodyBoundedAsBytes,
  resetHttpStateForTests,
  HTTP_UA,
} from "../../src/lib/market-data/http";

const realFetch = globalThis.fetch;
const HOST_A = "http://host-a.test";
const HOST_B = "http://host-b.test";

function signalAwareFetch(handler: (url: string, init?: RequestInit) => Response | Promise<Response> | undefined) {
  return (async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    const immediate = handler(u, init);
    if (immediate instanceof Response) return immediate;
    return new Promise<Response>((resolve, reject) => {
      const abort = () => {
        const e = new Error("The operation was aborted");
        e.name = "AbortError";
        reject(e);
      };
      const sig = init?.signal;
      if (sig) {
        if (sig.aborted) {
          abort();
          return;
        }
        sig.addEventListener("abort", abort);
      }
      if (immediate !== undefined) {
        Promise.resolve(immediate).then(resolve, reject);
      }

    });
  }) as typeof fetch;
}

beforeEach(() => {
  resetHttpStateForTests();
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("httpFetch — the per-host circuit breaker", () => {
  test("6 consecutive 429s open the breaker; the 7th call is skipped INSTANTLY (no fetch)", async () => {
    let calls = 0;
    globalThis.fetch = (async (_u: RequestInfo | URL) => {
      calls++;
      return new Response("Too Many Requests", { status: 429 });
    }) as typeof fetch;

    for (let i = 0; i < 6; i++) {
      const res = await httpFetch(`${HOST_A}/x`);
      expect(res.status).toBe(429);
    }
    expect(calls).toBe(6);

    await expect(httpFetch(`${HOST_A}/x`)).rejects.toThrow("circuit OPEN");
    expect(calls).toBe(6);
  });

  test("an OPEN circuit is bypassed by noCircuit (cookie/session warm-ups)", async () => {
    let calls = 0;
    globalThis.fetch = (async (_u: RequestInfo | URL) => {
      calls++;
      return new Response("Too Many Requests", { status: 429 });
    }) as typeof fetch;

    for (let i = 0; i < 6; i++) await httpFetch(`${HOST_A}/x`);
    await expect(httpFetch(`${HOST_A}/x`)).rejects.toThrow("circuit OPEN");

    const res = await httpFetch(`${HOST_A}/warmup`, { noCircuit: true });
    expect(res.status).toBe(429);
    expect(calls).toBe(7);
  });

  test("the breaker is PER-HOST — host B serves while host A's circuit is open", async () => {
    globalThis.fetch = (async (url: RequestInfo | URL) =>
      String(url).includes("host-a") ? new Response("", { status: 429 }) : new Response("ok", { status: 200 })) as typeof fetch;

    for (let i = 0; i < 6; i++) await httpFetch(`${HOST_A}/x`);
    await expect(httpFetch(`${HOST_A}/x`)).rejects.toThrow("circuit OPEN");

    const res = await httpFetch(`${HOST_B}/y`);
    expect(res.status).toBe(200);
  });

  test("resetHttpStateForTests clears an open circuit (the JOURNAL #87 house hook)", async () => {
    globalThis.fetch = (async (_u: RequestInfo | URL) => new Response("", { status: 429 })) as typeof fetch;
    for (let i = 0; i < 6; i++) await httpFetch(`${HOST_A}/x`);
    await expect(httpFetch(`${HOST_A}/x`)).rejects.toThrow("circuit OPEN");

    resetHttpStateForTests();
    const res = await httpFetch(`${HOST_A}/x`);
    expect(res.status).toBe(429);
  });

  test("5xx answers are FAST responses — they NEVER trip the breaker (zero-stacking law)", async () => {
    let calls = 0;
    globalThis.fetch = (async (_u: RequestInfo | URL) => {
      calls++;
      return new Response("boom", { status: 503 });
    }) as typeof fetch;

    for (let i = 0; i < 12; i++) {
      const res = await httpFetch(`${HOST_A}/x`);
      expect(res.status).toBe(503);
    }
    expect(calls).toBe(12);
  });

  test("a timeout-abort streak DOES open the breaker (the expensive class)", async () => {
    let calls = 0;
    globalThis.fetch = signalAwareFetch(() => undefined);
    for (let i = 0; i < 6; i++) {
      await expect(httpFetch(`${HOST_A}/slow`, { timeoutMs: 10 })).rejects.toThrow();
      calls++;
    }
    expect(calls).toBe(6);

    await expect(httpFetch(`${HOST_A}/slow`, { timeoutMs: 10 })).rejects.toThrow("circuit OPEN");
  });

  test("after the cooldown the breaker HALF-OPENS: exactly ONE probe goes through, concurrent callers skip, probe success closes", async () => {
    let calls = 0;
    let releaseProbe: (() => void) | null = null;
    globalThis.fetch = (async (_u: RequestInfo | URL) => {
      calls++;
      if (calls <= 6) return new Response("Too Many Requests", { status: 429 });
      if (calls === 7) await new Promise<void>((r) => { releaseProbe = r; });
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    for (let i = 0; i < 6; i++) await httpFetch(`${HOST_A}/x`);
    const realNow = Date.now;
    let fake = realNow();
    Date.now = () => fake;
    try {
      fake += 61_000;
      const probe = httpFetch(`${HOST_A}/probe`);
      await new Promise((r) => setTimeout(r, 20));
      await expect(httpFetch(`${HOST_A}/x`)).rejects.toThrow("circuit OPEN");
      await expect(httpFetch(`${HOST_A}/x`)).rejects.toThrow("half-open probe");
      releaseProbe!();
      const res = await probe;
      expect(res.status).toBe(200);
      const after = await httpFetch(`${HOST_A}/after`);
      expect(after.status).toBe(200);
      expect(calls).toBe(8);
    } finally {
      Date.now = realNow;
    }
  });

  test("a FAILED half-open probe re-opens the breaker with a fresh cooldown", async () => {
    let calls = 0;
    globalThis.fetch = (async (_u: RequestInfo | URL) => {
      calls++;
      return new Response("Too Many Requests", { status: 429 });
    }) as typeof fetch;

    for (let i = 0; i < 6; i++) await httpFetch(`${HOST_A}/x`);
    const realNow = Date.now;
    let fake = realNow();
    Date.now = () => fake;
    try {
      fake += 61_000;
      const probe = await httpFetch(`${HOST_A}/probe`);
      expect(probe.status).toBe(429);
      await expect(httpFetch(`${HOST_A}/x`)).rejects.toThrow("circuit OPEN");
      fake += 30_000;
      await expect(httpFetch(`${HOST_A}/x`)).rejects.toThrow("circuit OPEN");
      fake += 31_000;
      const probe2 = await httpFetch(`${HOST_A}/probe2`);
      expect(probe2.status).toBe(429);
      expect(calls).toBe(8);
    } finally {
      Date.now = realNow;
    }
  });
});

describe("httpFetch — external signal chaining (v1.1.8)", () => {
  test("an external AbortSignal reaches the underlying fetch", async () => {
    const external = new AbortController();
    globalThis.fetch = signalAwareFetch(() => undefined);
    const pending = httpFetch(`${HOST_A}/x`, { signal: external.signal, timeoutMs: 5_000 });
    external.abort();
    await expect(pending).rejects.toThrow();
  });

  test("an ALREADY-aborted signal aborts immediately (a late listener never fires)", async () => {
    const external = new AbortController();
    external.abort();
    globalThis.fetch = signalAwareFetch(() => undefined);
    await expect(httpFetch(`${HOST_A}/x`, { signal: external.signal, timeoutMs: 5_000 })).rejects.toThrow();
  });

  test("a caller signal that never fires changes nothing — the response lands", async () => {
    const external = new AbortController();
    globalThis.fetch = signalAwareFetch(() => new Response("ok", { status: 200 }));
    const res = await httpFetch(`${HOST_A}/x`, { signal: external.signal, timeoutMs: 5_000 });
    expect(res.status).toBe(200);
  });
});

describe("httpFetch — per-host concurrency semaphore", () => {
  test("at most 6 requests per host are in flight; the rest queue behind them", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    globalThis.fetch = signalAwareFetch(async () => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 40));
      inFlight--;
      return new Response("ok", { status: 200 });
    });

    const results = await Promise.all(
      Array.from({ length: 14 }, () => httpFetch(`${HOST_A}/slot`, { timeoutMs: 5_000 })),
    );
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(maxInFlight).toBeLessThanOrEqual(6);
  });
});

describe("httpFetch — header persona", () => {
  test("caller headers win over the browser persona (case-normalized, no dupes)", async () => {
    let seen: HeadersInit | undefined;
    globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.headers;
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    await httpFetch(`${HOST_A}/h`, { headers: { "User-Agent": "CP-INvest/1.0", "X-Custom": "yes" } });
    const h = seen as Record<string, string>;
    expect(h["user-agent"]).toBe("CP-INvest/1.0");
    expect(h["x-custom"]).toBe("yes");
    expect(h["accept-language"]).toBe("en-IN,en;q=0.9");
  });

  test("bare:true sends ONLY the caller's headers (the no-UA convention)", async () => {
    let seen: HeadersInit | undefined;
    globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.headers;
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    await httpFetch(`${HOST_A}/bare`, { bare: true, headers: { "X-Only": "1" } });
    const h = seen as Record<string, string>;
    expect(Object.keys(h).sort()).toEqual(["x-only"]);
  });

  test("the default persona is the Chrome identity", async () => {
    let seen: HeadersInit | undefined;
    globalThis.fetch = (async (_u: RequestInfo | URL, init?: RequestInit) => {
      seen = init?.headers;
      return new Response("ok", { status: 200 });
    }) as typeof fetch;

    await httpFetch(`${HOST_A}/persona`);
    const h = seen as Record<string, string>;
    expect(h["user-agent"]).toBe(HTTP_UA);
  });
});

describe("readBodyBoundedAsBytes — the bounded bytes read (v1.1.8 ONE home)", () => {
  test("a slow-drip arrayBuffer rejects AbortError-named within the budget", async () => {
    const never = new Response(new ReadableStream<Uint8Array>({
      start() {  },
    }), { status: 200 });
    const start = Date.now();
    let err: unknown;
    try {
      await readBodyBoundedAsBytes(never, 60);
    } catch (e) {
      err = e;
    }
    expect(err).toBeDefined();
    expect((err as Error).name).toBe("AbortError");
    expect(Date.now() - start).toBeLessThan(2_000);
  });

  test("a prompt body resolves intact", async () => {
    const res = new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 });
    const bytes = await readBodyBoundedAsBytes(res, 1_000);
    expect(new Uint8Array(bytes)).toEqual(new Uint8Array([1, 2, 3, 4]));
  });
});
