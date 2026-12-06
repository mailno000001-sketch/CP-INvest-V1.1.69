import { beforeEach, describe, expect, mock, test } from "bun:test";

let armCalls = 0;
let armError: Error | null = null;

mock.module("@/lib/boot-arms", () => ({
  armAllBootSchedulers: async () => {
    armCalls++;
    if (armError) throw armError;
    return undefined;
  },
}));
mock.module(require.resolve("@/lib/boot-arms"), () => ({
  armAllBootSchedulers: async () => {
    armCalls++;
    if (armError) throw armError;
    return undefined;
  },
}));

const ROUTE_PATH = require.resolve("../../src/app/api/boot-arms/route");

async function freshRoute(): Promise<{ GET: () => Promise<Response> }> {
  if (require.cache[ROUTE_PATH]) delete require.cache[ROUTE_PATH];
  const tag = `?iso=boot-arms-${Math.random().toString(36).slice(2)}`;
  return (await import(ROUTE_PATH + tag)) as { GET: () => Promise<Response> };
}

beforeEach(() => {
  armCalls = 0;
  armError = null;
});

describe("GET /api/boot-arms — the scheduler arm trigger route", () => {
  test("first GET kicks off the arm chain, reports started with 39 slots, and runs it without blocking", async () => {
    const route = await freshRoute();
    const res = await route.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; started?: boolean; armed: number };
    expect(body.ok).toBe(true);
    expect(body.started).toBe(true);
    expect(body.armed).toBe(39);
    await new Promise((r) => setTimeout(r, 10));
    expect(armCalls).toBe(1);
  });

  test("a second GET on the same server reports alreadyRunning and never re-arms", async () => {
    const route = await freshRoute();
    await route.GET();
    await new Promise((r) => setTimeout(r, 10));
    expect(armCalls).toBe(1);
    const res2 = await route.GET();
    const body2 = (await res2.json()) as { ok: boolean; alreadyRunning?: boolean; armed: number };
    expect(body2.ok).toBe(true);
    expect(body2.alreadyRunning).toBe(true);
    expect(body2.armed).toBe(39);
    await new Promise((r) => setTimeout(r, 10));
    expect(armCalls).toBe(1);
  });

  test("arm-chain failure never fails the route (honest degrade)", async () => {
    armError = new Error("arm boom");
    const route = await freshRoute();
    const res = await route.GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean };
    expect(body.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(armCalls).toBe(1);
  });
});
