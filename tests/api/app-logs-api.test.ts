import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";

let bootFixture: Record<string, unknown> = {};
let appLogFixture: string[] = [];
let terminalLogFixture: string[] = [];
let tailCalls: number[] = [];
let recorded: Array<Record<string, unknown>> = [];
let bootThrows = false;

const realAppLogModule = await import("../../src/lib/app-log");
const realAppLogModuleSnapshot = { ...realAppLogModule };
const appLogModule = () => ({
  ...realAppLogModule,
  bootInfo: () => {
    if (bootThrows) throw new Error("boot info gone");
    return { ...bootFixture };
  },
  tailAppLog: (lines: number) => {
    tailCalls.push(lines);
    return [...appLogFixture];
  },
  tailTerminalLog: (_lines: number) => [...terminalLogFixture],
  appendClientError: (entry: Record<string, unknown>) => {
    recorded.push(entry);
    return recorded.length;
  },
});

mock.module("@/lib/app-log", appLogModule);
mock.module(require.resolve("@/lib/app-log"), appLogModule);

const { GET, POST } = await import("../../src/app/api/app-logs/route");
afterAll(() => {
  mock.module("@/lib/app-log", () => ({ ...realAppLogModuleSnapshot }));
  mock.module(require.resolve("@/lib/app-log"), () => ({ ...realAppLogModuleSnapshot }));
});


const req = (url: string): Request => new Request(url);
const post = (body: unknown): Request =>
  new Request("http://localhost/api/app-logs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

beforeEach(() => {
  bootFixture = { bootedAt: "2026-12-04T08:00:00Z", version: "1.1.59" };
  appLogFixture = ["app line 1", "app line 2"];
  terminalLogFixture = ["rust boot ok"];
  tailCalls = [];
  recorded = [];
  bootThrows = false;
});

describe("GET /api/app-logs — the log tails", () => {
  test("default 200 lines, both tails + boot info + note", async () => {
    const res = await GET(req("http://localhost/api/app-logs"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; boot: Record<string, unknown>; appLog: string[]; terminalLog: string[]; note: string };
    expect(body.ok).toBe(true);
    expect(body.boot).toEqual(bootFixture);
    expect(body.appLog).toEqual(appLogFixture);
    expect(body.terminalLog).toEqual(terminalLogFixture);
    expect(body.note).toContain("terminal.log is the Rust shell's boot trace");
    expect(tailCalls).toEqual([200]);
  });

  test("?lines=5 respected, ?lines=abc falls back to 200, ?lines=9999 clamps to 500", async () => {
    await GET(req("http://localhost/api/app-logs?lines=5"));
    await GET(req("http://localhost/api/app-logs?lines=abc"));
    await GET(req("http://localhost/api/app-logs?lines=9999"));
    expect(tailCalls).toEqual([5, 200, 500]);
  });

  test("read failure → honest 500", async () => {
    bootThrows = true;
    const res = await GET(req("http://localhost/api/app-logs"));
    expect(res.status).toBe(500);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
  });
});

describe("POST /api/app-logs — the client error sink", () => {
  test("message required → 400 when missing", async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toBe("message is required");
    expect(recorded).toHaveLength(0);
  });

  test("full error report → recorded verbatim, count relayed", async () => {
    const res = await POST(post({ message: "TypeError boom", digest: "d1", stack: "at x", view: "screener" }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; recorded: number };
    expect(body.ok).toBe(true);
    expect(body.recorded).toBe(1);
    expect(recorded).toEqual([{ message: "TypeError boom", digest: "d1", stack: "at x", view: "screener" }]);
  });

  test("non-string optional fields degrade to null, never guessed", async () => {
    const res = await POST(post({ message: "err", digest: 5 }));
    expect(res.status).toBe(200);
    expect(recorded[0]).toEqual({ message: "err", digest: null, stack: null, view: null });
  });
});

