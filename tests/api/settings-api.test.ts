import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { homedir } from "node:os";
import * as realFs from "node:fs";
import * as realFsPromises from "node:fs/promises";

const rawFs: Record<string, unknown> = { ...realFs };
const rawFsPromises: Record<string, unknown> = { ...realFsPromises };
import path from "node:path";

const projectFile = path.join(process.cwd(), ".z-ai-config");
const homeFile = path.join(homedir(), ".z-ai-config");
const systemFile = "/etc/.z-ai-config";
const chainPaths = new Set<string>([projectFile, homeFile, systemFile]);

await import("next/server");

let virtualize = true;
const memFiles = new Map<string, string>();
const writeCalls: Array<{ file: string; data: string }> = [];
const rmCalls: string[] = [];

const fsFactory = () => ({
  ...realFs,
  existsSync: (p: unknown) => {
    const key = String(p);
    if (virtualize && chainPaths.has(key)) return memFiles.has(key);
    return (rawFs.existsSync as unknown as (p: never) => boolean)(p as never);
  },
  readFileSync: (...args: unknown[]) => {
    const key = String(args[0]);
    if (virtualize && memFiles.has(key)) return memFiles.get(key);
    return (rawFs.readFileSync as unknown as (...a: unknown[]) => unknown)(...args);
  },
  writeFileSync: (p: unknown, ...rest: unknown[]) => {
    const key = String(p);
    if (virtualize && chainPaths.has(key)) {
      writeCalls.push({ file: key, data: String(rest[0]) });
      memFiles.set(key, String(rest[0]));
      return;
    }
    return (rawFs.writeFileSync as unknown as (...a: unknown[]) => unknown)(p, ...rest);
  },
  rmSync: (p: unknown, ...rest: unknown[]) => {
    const key = String(p);
    if (virtualize && chainPaths.has(key)) {
      rmCalls.push(key);
      memFiles.delete(key);
      return;
    }
    return (rawFs.rmSync as unknown as (...a: unknown[]) => unknown)(p, ...rest);
  },
});
mock.module("node:fs", fsFactory);
mock.module("fs", fsFactory);
const settingsApiFsPromisesFactory = () => {
  const virtualWriteFile = async (p: unknown, ...rest: unknown[]) => {
    const key = String(p);
    if (virtualize && chainPaths.has(key)) {
      writeCalls.push({ file: key, data: String(rest[0]) });
      memFiles.set(key, String(rest[0]));
      return;
    }
    return (rawFs.writeFileSync as unknown as (...a: unknown[]) => unknown)(p, ...rest);
  };
  const mod = { ...rawFsPromises, writeFile: virtualWriteFile };
  return { ...mod, default: mod };
};
mock.module("node:fs/promises", settingsApiFsPromisesFactory);
mock.module("fs/promises", settingsApiFsPromisesFactory);

const appSettingRows = new Map<string, { key: string; value: string }>();
const upsertCalls: Array<{ key: string; value: string }> = [];
const deleteManyCalls: Array<{ keys: string[] }> = [];

function defaultCounts() {
  return {
    company: 5408,
    liveStock: 6735,
    researchResult: 8123,
    mutualFund: 14120,
    fundNavPoint: 1_960_000,
    orderWin: 77,
    announcement: 4102,
    deepResearchRow: 55,
    ipoEvent: 31,
  };
}
let counts = defaultCounts();
let researchDayFirst: { dateKey: string } | null = null;
let deepResearchFirst: { refreshedAt: Date } | null = null;

const dbFactory = () => ({
  db: {
    $transaction: async (arg: unknown) => {
      if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)((dbFactory().db));
      if (Array.isArray(arg)) return Promise.all(arg);
      throw new Error("fake $transaction: unsupported shape");
    },
    appSetting: {
      findUnique: async ({ where }: { where: { key: string } }) => appSettingRows.get(where.key) ?? null,
      upsert: async ({
        where,
        update,
        create,
      }: {
        where: { key: string };
        update: { value: string };
        create: { key: string; value: string };
      }) => {
        const value = appSettingRows.has(where.key) ? update.value : create.value;
        appSettingRows.set(where.key, { key: where.key, value });
        upsertCalls.push({ key: where.key, value });
        return { key: where.key, value };
      },
      deleteMany: async ({ where }: { where: { key: { in: string[] } } }) => {
        deleteManyCalls.push({ keys: [...where.key.in] });
        let n = 0;
        for (const k of where.key.in) if (appSettingRows.delete(k)) n++;
        return { count: n };
      },
    },
    company: { count: async () => counts.company },
    liveStock: { count: async () => counts.liveStock },
    researchResult: { count: async () => counts.researchResult },
    mutualFund: { count: async () => counts.mutualFund },
    fundNavPoint: { count: async () => counts.fundNavPoint },
    orderWin: { count: async () => counts.orderWin },
    announcement: { count: async () => counts.announcement },
    deepResearchRow: {
      count: async () => counts.deepResearchRow,
      findFirst: async () => deepResearchFirst,
    },
    ipoEvent: { count: async () => counts.ipoEvent },
    researchDay: { findFirst: async () => researchDayFirst },
  },
});
mock.module("@/lib/db", dbFactory);
mock.module(require.resolve("@/lib/db"), dbFactory);

const realAutoFetch = (await import(
  require.resolve("../../src/lib/auto-fetch-control") + "?iso=settings-api-autofetch-real"
)) as typeof import("../../src/lib/auto-fetch-control");
let autoFetchState = true;
const setAutoFetchCalls: boolean[] = [];
const autoFetchFactory = () => ({
  ...realAutoFetch,
  autoFetchEnabled: async () => autoFetchState,
  setAutoFetchEnabled: async (v: boolean) => {
    setAutoFetchCalls.push(v);
    autoFetchState = v;
  },
});
mock.module("@/lib/auto-fetch-control", autoFetchFactory);
mock.module(require.resolve("@/lib/auto-fetch-control"), autoFetchFactory);

const realUniversal = (await import(
  require.resolve("../../src/lib/ai/universal") + "?iso=settings-api-universal-real"
)) as typeof import("../../src/lib/ai/universal");

const fakeAiClient = {
  chat: {
    completions: {
      create: async () => ({ choices: [{ message: { role: "assistant", content: "ok" } }] }),
    },
  },
  provider: { id: "openrouter", label: "OpenRouter" },
  model: "test-model",
};
let aiClientImpl: () => Promise<typeof fakeAiClient> = async () => fakeAiClient;
const universalFactory = () => ({
  ...realUniversal,
  aiClient: () => aiClientImpl(),
});
mock.module("@/lib/ai/universal", universalFactory);
mock.module(require.resolve("@/lib/ai/universal"), universalFactory);

const realAppSettings = (await import(
  require.resolve("../../src/lib/app-settings") + "?iso=settings-api-app-settings-real"
)) as typeof import("../../src/lib/app-settings");
const appSettingsFactory = () => ({ ...realAppSettings });
mock.module("@/lib/app-settings", appSettingsFactory);
mock.module(require.resolve("@/lib/app-settings"), appSettingsFactory);

const { GET, POST } = (await import(
  require.resolve("../../src/app/api/settings/route") + "?iso=settings-api-test"
)) as typeof import("../../src/app/api/settings/route");

const post = (body?: unknown, rawBody?: string) =>
  POST(
    new Request("http://localhost/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: rawBody ?? JSON.stringify(body ?? {}),
    }),
  );

beforeEach(() => {
  memFiles.clear();
  writeCalls.length = 0;
  rmCalls.length = 0;
  appSettingRows.clear();
  upsertCalls.length = 0;
  deleteManyCalls.length = 0;
  counts = defaultCounts();
  researchDayFirst = null;
  deepResearchFirst = null;
  autoFetchState = true;
  setAutoFetchCalls.length = 0;
  aiClientImpl = async () => fakeAiClient;
});

afterAll(() => {

  virtualize = false;
  memFiles.clear();
  writeCalls.length = 0;
  rmCalls.length = 0;
});

describe("POST /api/settings {action:save-ai} — junk optional fields are 400s, never 500s (v4.16.7)", () => {
  test("a NUMBER baseUrl → 400 \"baseUrl must be a string\"; the service never runs", async () => {
    const res = await post({ action: "save-ai", apiKey: "sk-valid-key-123456", baseUrl: 123 });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toContain("baseUrl must be a string");

    expect(upsertCalls).toHaveLength(0);
    expect(writeCalls).toHaveLength(0);
  });

  test("a NUMBER model → 400 \"model must be a string\"", async () => {
    const res = await post({ action: "save-ai", apiKey: "sk-valid-key-123456", model: 999 });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toContain("model must be a string");
    expect(upsertCalls).toHaveLength(0);
  });

  test("no apiKey → 400 \"apiKey is required for save-ai\"", async () => {
    const res = await post({ action: "save-ai" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string };
    expect(body.error).toContain("apiKey is required");
  });

  test("a too-short key → the service's guard surfaces as a 400 (payload rides along)", async () => {
    const res = await post({ action: "save-ai", apiKey: "short" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error?: string; ai?: unknown; storage?: unknown };
    expect(body.error).toContain("too short");

    expect(body.ai).toBeTruthy();
    expect(body.storage).toBeTruthy();
  });

  test("a valid OpenRouter key → 200 {saved names the provider} + the refreshed payload; the REAL service ran", async () => {
    const res = await post({ action: "save-ai", apiKey: "sk-or-v1-0123456789abcdef", baseUrl: "openrouter.ai" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      saved: string;
      ai: { configured: boolean; source: string | null; maskedKey: string | null; provider: { id: string } | null };
      autoFetch: { enabled: boolean };
      storage: { companies: number };
    };
    expect(body.saved).toContain("OpenRouter");
    expect(body.ai.configured).toBe(true);
    expect(body.ai.source).toBe("project");
    expect(body.ai.maskedKey).toBe("…cdef");
    expect(body.ai.provider?.id).toBe("openrouter");
    expect(body.autoFetch.enabled).toBe(true);
    expect(body.storage.companies).toBe(5408);

    expect(appSettingRows.get("aiApiKey")?.value).toBe("sk-or-v1-0123456789abcdef");
    expect(appSettingRows.get("aiApiBaseUrl")?.value).toBe("https://openrouter.ai/api/v1");
    expect(JSON.parse(memFiles.get(projectFile)!).baseUrl).toBe("https://openrouter.ai/api/v1");
  });

  test("a malformed JSON body (and an empty object) → 400 \"Nothing to do\"", async () => {
    const res = await post(undefined, "not json at all{");
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error?: string }).error).toContain("Nothing to do");
    const empty = await post({});
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { error?: string }).error).toContain("Nothing to do");
  });
});

describe("POST /api/settings {autoFetch} — the master switch", () => {
  test("true/false → 200 {autoFetchSet} with the switch recorded and the payload refreshed", async () => {
    const res = await post({ autoFetch: true });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { autoFetchSet: boolean; autoFetch: { enabled: boolean } };
    expect(body.autoFetchSet).toBe(true);
    expect(body.autoFetch.enabled).toBe(true);
    expect(setAutoFetchCalls).toEqual([true]);

    const off = await post({ autoFetch: false });
    expect(off.status).toBe(200);
    const offBody = (await off.json()) as { autoFetchSet: boolean; autoFetch: { enabled: boolean } };
    expect(offBody.autoFetchSet).toBe(false);
    expect(offBody.autoFetch.enabled).toBe(false);
    expect(setAutoFetchCalls).toEqual([true, false]);
  });
});

describe("GET/POST /api/settings tour state — first-run tour persistence (P3 item 11)", () => {
  test("GET payload contains tour.completedAt null on a fresh database", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tour: { completedAt: string | null } };
    expect(body.tour).toEqual({ completedAt: null });
  });

  test("POST tour-done upserts tourCompletedAt and returns completedAt; a later GET sees it", async () => {
    const res = await post({ action: "tour-done" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tour: { completedAt: string | null } };
    const completedAt = body.tour.completedAt;
    if (completedAt === null) throw new Error("tour.completedAt must be a string after tour-done");
    expect(completedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
    expect(upsertCalls).toContainEqual({ key: "tourCompletedAt", value: completedAt });
    expect(appSettingRows.get("tourCompletedAt")?.value).toBe(completedAt);

    const g = await GET();
    expect(g.status).toBe(200);
    const gb = (await g.json()) as { tour: { completedAt: string | null } };
    expect(gb.tour.completedAt).toBe(body.tour.completedAt);
  });

  test("POST tour-clear resets the stored completion to null", async () => {
    appSettingRows.set("tourCompletedAt", { key: "tourCompletedAt", value: "2026-10-20T10:00:00.000Z" });
    const res = await post({ action: "tour-clear" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { tour: { completedAt: string | null } };
    expect(body.tour.completedAt).toBeNull();
    expect(appSettingRows.get("tourCompletedAt")?.value).toBe("");
    expect(upsertCalls).toContainEqual({ key: "tourCompletedAt", value: "" });

    const g = await GET();
    expect(g.status).toBe(200);
    const gb = (await g.json()) as { tour: { completedAt: string | null } };
    expect(gb.tour.completedAt).toBeNull();
  });
});

describe("GET /api/settings", () => {
  test("200 with {ai, autoFetch, storage}; the gated-engines list is the honest FULL 17 (coordinator-led)", async () => {
    autoFetchState = true;
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ai: Record<string, unknown>;
      autoFetch: { enabled: boolean; gatedEngines: string[] };
      storage: Record<string, unknown>;
    };
    expect(body.ai).toEqual({
      configured: false,
      source: null,
      baseUrl: null,
      maskedKey: null,
      savedInApp: false,
      provider: null,
      model: null,

      modelAuto: true,
      modelLatest: null,
      modelLatestAt: null,
    });
    expect(body.autoFetch.enabled).toBe(true);

    expect(body.autoFetch.gatedEngines).toHaveLength(17);
    expect(body.autoFetch.gatedEngines[0]).toContain("CONTINUOUS-SWEEP COORDINATOR");
    expect(body.autoFetch.gatedEngines).toContain("Order tracker sweeps (fallback slots 09:30 + 19:30 IST)");
    expect(body.autoFetch.gatedEngines).toContain("Broker auto-sync (daily 09:00 IST)");
    expect(body.storage.companies).toBe(5408);
    expect(body.storage.liveStocks).toBe(6735);
    expect(body.storage.dbFile).toContain("db/custom.db");
  });

  test("a saved key answers masked + provider-detected; the RAW key never crosses the boundary", async () => {
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-or-v1-0123456789abcdef" }));
    appSettingRows.set("aiApiKey", { key: "aiApiKey", value: "sk-or-v1-0123456789abcdef" });
    appSettingRows.set("aiModel", { key: "aiModel", value: "glm-4.6" });
    const res = await GET();
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      ai: {
        configured: boolean;
        source: string | null;
        maskedKey: string | null;
        savedInApp: boolean;
        model: string | null;
        provider: { label: string } | null;
      };
    };
    expect(body.ai.configured).toBe(true);
    expect(body.ai.source).toBe("project");
    expect(body.ai.maskedKey).toBe("…cdef");
    expect(body.ai.savedInApp).toBe(true);
    expect(body.ai.model).toBe("glm-4.6");
    expect(body.ai.provider?.label).toBe("OpenRouter");

    expect(JSON.stringify(body)).not.toContain("sk-or-v1-0123456789abcdef");
  });
});

describe("POST /api/settings {action:test-ai} — the universal live ping", () => {
  test("a working provider → {ok:true, latencyMs, reply} with the provider named", async () => {
    const res = await post({ action: "test-ai" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { test: { ok: boolean; latencyMs: number; reply: string; note: string } };
    expect(body.test.ok).toBe(true);
    expect(body.test.latencyMs).toBeGreaterThanOrEqual(0);
    expect(body.test.reply).toBe("ok");
    expect(body.test.note).toContain("AI working");
    expect(body.test.note).toContain("OpenRouter");
  });

  test("a failing provider → honest {ok:false} with the \"Paste ANY provider\" fix hint", async () => {
    aiClientImpl = async () => {
      throw new Error("401 unauthorized (simulated)");
    };
    const res = await post({ action: "test-ai" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { test: { ok: boolean; reply: string | null; note: string } };
    expect(body.test.ok).toBe(false);
    expect(body.test.reply).toBeNull();
    expect(body.test.note).toContain("AI call failed");
    expect(body.test.note).toContain("Paste ANY provider");
  });
});

describe("POST /api/settings {action:clear-ai} — the deliberate two-step delete", () => {
  test("without the typed DELETE confirmation → 400, the key stays exactly where it was", async () => {
    appSettingRows.set("aiApiKey", { key: "aiApiKey", value: "sk-x-12345678" });
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-x-12345678" }));

    const res = await post({ action: "clear-ai" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("protected");
    expect(appSettingRows.get("aiApiKey")?.value).toBe("sk-x-12345678");
    expect(memFiles.has(projectFile)).toBe(true);
    expect(rmCalls).toHaveLength(0);
  });

  test("with confirm DELETE → clears every key row (incl. latest-model rows) + the project file", async () => {
    appSettingRows.set("aiApiKey", { key: "aiApiKey", value: "sk-x-12345678" });
    appSettingRows.set("aiApiBaseUrl", { key: "aiApiBaseUrl", value: "https://openrouter.ai/api/v1" });
    appSettingRows.set("aiModel", { key: "aiModel", value: "glm-4.6" });
    appSettingRows.set("aiModelLatest", { key: "aiModelLatest", value: "glm-4.6" });
    appSettingRows.set("aiModelLatestAt", { key: "aiModelLatestAt", value: String(Date.now()) });
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-x-12345678" }));

    const res = await post({ action: "clear-ai", confirm: "DELETE" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { saved: string; ai: { configured: boolean } };
    expect(body.saved).toContain("deliberately removed");
    expect(appSettingRows.size).toBe(0);
    expect(memFiles.has(projectFile)).toBe(false);
    expect(rmCalls).toEqual([projectFile]);
    expect(body.ai.configured).toBe(false);
  });
});
