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

let virtualize = true;
const memFiles = new Map<string, string>();
const writeCalls: Array<{ file: string; data: string }> = [];
const rmCalls: string[] = [];
let rmSyncError: Error | null = null;

const fsFactory = () => ({
  ...rawFs,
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
      if (rmSyncError) throw rmSyncError;
      memFiles.delete(key);
      return;
    }
    return (rawFs.rmSync as unknown as (...a: unknown[]) => unknown)(p, ...rest);
  },
});
mock.module("node:fs", fsFactory);
mock.module("fs", fsFactory);
const fsPromisesFactory = () => {
  const mod = {
    ...rawFsPromises,
    writeFile: async (p: unknown, ...rest: unknown[]) => {
      const key = String(p);
      if (virtualize && chainPaths.has(key)) {
        writeCalls.push({ file: key, data: String(rest[0]) });
        memFiles.set(key, String(rest[0]));
        return;
      }
      return (rawFs.writeFileSync as unknown as (...a: unknown[]) => unknown)(p, ...rest);
    },
  };
  return { ...mod, default: mod };
};
mock.module("node:fs/promises", fsPromisesFactory);
mock.module("fs/promises", fsPromisesFactory);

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
      if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(dbFactory().db);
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

const realUniversal = (await import(
  require.resolve("../../src/lib/ai/universal") + "?iso=app-settings-universal-real"
)) as typeof import("../../src/lib/ai/universal");
let invalidateCalls = 0;
const universalFactory = () => ({
  ...realUniversal,
  invalidateAiClientCache: () => {
    invalidateCalls++;
  },
});
mock.module("@/lib/ai/universal", universalFactory);
mock.module(require.resolve("@/lib/ai/universal"), universalFactory);

const SUT = (await import(
  require.resolve("../../src/lib/app-settings") + "?iso=app-settings-test"
)) as typeof import("../../src/lib/app-settings");

beforeEach(() => {
  memFiles.clear();
  writeCalls.length = 0;
  rmCalls.length = 0;
  rmSyncError = null;
  appSettingRows.clear();
  upsertCalls.length = 0;
  deleteManyCalls.length = 0;
  invalidateCalls = 0;
  counts = defaultCounts();
  researchDayFirst = null;
  deepResearchFirst = null;
});

afterAll(() => {

  virtualize = false;
  memFiles.clear();
  writeCalls.length = 0;
  rmCalls.length = 0;
});

describe("saveAiConfig — validation + persistence", () => {
  test("a key shorter than 8 chars (after trim) is rejected BEFORE any write", async () => {
    const res = await SUT.saveAiConfig(null, "short");
    expect(res.ok).toBe(false);
    expect(res.error).toContain("too short");
    expect(res.wrote).toBe("");
    expect(upsertCalls).toHaveLength(0);
    expect(writeCalls).toHaveLength(0);
    expect(invalidateCalls).toBe(0);

    const padded = await SUT.saveAiConfig("https://openrouter.ai/api/v1", "   short   ");
    expect(padded.ok).toBe(false);
    expect(padded.error).toContain("too short");
    expect(upsertCalls).toHaveLength(0);
    expect(writeCalls).toHaveLength(0);
  });

  test("happy path: THREE AppSetting rows + the ./.z-ai-config file, baseUrl normalised (OpenRouter)", async () => {
    const res = await SUT.saveAiConfig("openrouter.ai", "sk-or-v1-0123456789abcdef");
    expect(res.ok).toBe(true);
    expect(res.error).toBeNull();

    expect(upsertCalls.map((c) => c.key)).toEqual(["aiApiKey", "aiApiBaseUrl", "aiModel", "aiModelLatest", "aiModelLatestAt"]);
    expect(appSettingRows.get("aiModelLatest")?.value).toBe("openrouter/auto");
    expect(upsertCalls[0]!.value).toBe("sk-or-v1-0123456789abcdef");
    expect(upsertCalls[1]!.value).toBe("https://openrouter.ai/api/v1");
    expect(upsertCalls[2]!.value).toBe("");
    expect(appSettingRows.get("aiApiKey")?.value).toBe("sk-or-v1-0123456789abcdef");

    expect(writeCalls.map((w) => w.file)).toEqual([projectFile]);
    expect(JSON.parse(memFiles.get(projectFile)!)).toEqual({
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "sk-or-v1-0123456789abcdef",
    });

    expect(invalidateCalls).toBe(1);
  });

  test("second provider: bare groq host normalises to its /openai/v1 endpoint", async () => {
    const res = await SUT.saveAiConfig("api.groq.com", "gsk_abc123456789");
    expect(res.ok).toBe(true);
    expect(appSettingRows.get("aiApiBaseUrl")?.value).toBe("https://api.groq.com/openai/v1");
    expect(JSON.parse(memFiles.get(projectFile)!).baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(res.wrote).toContain("Groq");
  });

  test("baseUrl null + an existing project config file → the file's baseUrl is preserved", async () => {
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "https://api.deepseek.com", apiKey: "sk-old-key-000000" }));
    const res = await SUT.saveAiConfig(null, "sk-new-key-999888");
    expect(res.ok).toBe(true);
    expect(appSettingRows.get("aiApiBaseUrl")?.value).toBe("https://api.deepseek.com");
    expect(JSON.parse(memFiles.get(projectFile)!).baseUrl).toBe("https://api.deepseek.com");
    expect(res.wrote).toContain("DeepSeek");
  });

  test("baseUrl null + NO file + a DB row → the DB row's baseUrl is used (and normalised)", async () => {
    appSettingRows.set("aiApiBaseUrl", { key: "aiApiBaseUrl", value: "https://api.together.xyz" });
    const res = await SUT.saveAiConfig(null, "sk-new-key-999888");
    expect(res.ok).toBe(true);
    expect(appSettingRows.get("aiApiBaseUrl")?.value).toBe("https://api.together.xyz/v1");
    expect(JSON.parse(memFiles.get(projectFile)!).baseUrl).toBe("https://api.together.xyz/v1");
  });

  test("baseUrl null + nothing anywhere → the z.ai public default", async () => {
    const res = await SUT.saveAiConfig(null, "sk-fresh-key-777777");
    expect(res.ok).toBe(true);
    expect(appSettingRows.get("aiApiBaseUrl")?.value).toBe("https://api.z.ai/v1");
    expect(res.wrote).toContain("Z.AI");
  });

  test("model undefined → the existing DB model is preserved (and trimmed)", async () => {
    appSettingRows.set("aiModel", { key: "aiModel", value: "  glm-4.6  " });
    const res = await SUT.saveAiConfig("openrouter.ai", "sk-or-v1-0123456789abcdef");
    expect(res.ok).toBe(true);
    expect(appSettingRows.get("aiModel")?.value).toBe("glm-4.6");
    expect(res.wrote).toContain("model glm-4.6");
  });

  test('model "" CLEARS the override — the provider default applies again', async () => {
    appSettingRows.set("aiModel", { key: "aiModel", value: "glm-4.6" });
    const res = await SUT.saveAiConfig("openrouter.ai", "sk-or-v1-0123456789abcdef", "");
    expect(res.ok).toBe(true);
    expect(appSettingRows.get("aiModel")?.value).toBe("");
    expect(res.wrote).toContain("default model");
    expect(res.wrote).not.toContain("model glm");
  });

  test("an explicit model is saved verbatim (trimmed) and named in the wrote-string", async () => {
    const res = await SUT.saveAiConfig("openrouter.ai", "sk-or-v1-0123456789abcdef", "  llama-3.3-70b-versatile  ");
    expect(res.ok).toBe(true);
    expect(appSettingRows.get("aiModel")?.value).toBe("llama-3.3-70b-versatile");
    expect(res.wrote).toContain("model llama-3.3-70b-versatile");
  });
});

describe("getAiConfigStatus — the masked, safe read", () => {
  test("nothing anywhere → the honest all-null status", async () => {
    const st = await SUT.getAiConfigStatus();
    expect(st).toEqual({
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
  });

  test("a project config with an apiKey → configured, source project, masked tail, provider from the baseUrl", async () => {
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-or-v1-0123456789abcdef" }));
    const st = await SUT.getAiConfigStatus();
    expect(st.configured).toBe(true);
    expect(st.source).toBe("project");
    expect(st.baseUrl).toBe("https://openrouter.ai/api/v1");
    expect(st.maskedKey).toBe("…cdef");
    expect(st.provider?.id).toBe("openrouter");
    expect(st.provider?.label).toBe("OpenRouter");
    expect(st.provider?.webSearch).toBe("duckduckgo");
  });

  test("a key of ≤4 chars masks to **** (a tail would leak the whole key)", async () => {
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "https://api.z.ai/v1", apiKey: "abcd" }));
    const st = await SUT.getAiConfigStatus();
    expect(st.configured).toBe(true);
    expect(st.maskedKey).toBe("****");
  });

  test("a home config only (no project file) → source home", async () => {
    memFiles.set(homeFile, JSON.stringify({ baseUrl: "https://api.groq.com/openai/v1", apiKey: "gsk_home12345" }));
    const st = await SUT.getAiConfigStatus();
    expect(st.configured).toBe(true);
    expect(st.source).toBe("home");
    expect(st.provider?.id).toBe("groq");
  });

  test("a system config only → source system (the chain's last resort)", async () => {
    memFiles.set(systemFile, JSON.stringify({ baseUrl: "https://api.openai.com/v1", apiKey: "sk-sys-12345678" }));
    const st = await SUT.getAiConfigStatus();
    expect(st.configured).toBe(true);
    expect(st.source).toBe("system");
    expect(st.provider?.id).toBe("openai");
  });

  test("a keyless project file never shadows a keyed home file — the FIRST config WITH an apiKey wins", async () => {
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "https://api.openai.com/v1" }));
    memFiles.set(homeFile, JSON.stringify({ baseUrl: "https://api.groq.com/openai/v1", apiKey: "gsk_home12345" }));
    const st = await SUT.getAiConfigStatus();
    expect(st.configured).toBe(true);
    expect(st.source).toBe("home");
    expect(st.baseUrl).toBe("https://api.groq.com/openai/v1");
    expect(st.provider?.id).toBe("groq");
  });

  test("savedInApp + the model override come from the DB rows (model trimmed; blank → null)", async () => {
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-or-v1-0123456789abcdef" }));
    appSettingRows.set("aiApiKey", { key: "aiApiKey", value: "sk-or-v1-0123456789abcdef" });
    appSettingRows.set("aiModel", { key: "aiModel", value: "  glm-4.6  " });
    let st = await SUT.getAiConfigStatus();
    expect(st.savedInApp).toBe(true);
    expect(st.model).toBe("glm-4.6");

    appSettingRows.set("aiModel", { key: "aiModel", value: "   " });
    st = await SUT.getAiConfigStatus();
    expect(st.model).toBeNull();

    appSettingRows.clear();
    st = await SUT.getAiConfigStatus();
    expect(st.savedInApp).toBe(false);
    expect(st.model).toBeNull();
  });

  test("a project file without a baseUrl → baseUrl null, provider = the z.ai default chain", async () => {
    memFiles.set(projectFile, JSON.stringify({ apiKey: "sk-z-99999999" }));
    const st = await SUT.getAiConfigStatus();
    expect(st.configured).toBe(true);
    expect(st.baseUrl).toBeNull();
    expect(st.provider?.id).toBe("zai");
    expect(st.provider?.label).toContain("Z.AI");
  });
});

describe("clearAiConfig — the deliberate two-step delete", () => {
  test("without the typed DELETE confirmation → REFUSED, nothing touched (the key never disappears on its own)", async () => {
    appSettingRows.set("aiApiKey", { key: "aiApiKey", value: "sk-x-12345678" });
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-x-12345678" }));
    const refused = await SUT.clearAiConfig(undefined);
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain("protected");
    const wrongWord = await SUT.clearAiConfig("delete");
    expect(wrongWord.ok).toBe(false);
    expect(deleteManyCalls).toHaveLength(0);
    expect(rmCalls).toHaveLength(0);
    expect(appSettingRows.size).toBe(1);
    expect(memFiles.has(projectFile)).toBe(true);
  });

  test("with confirm DELETE → deletes every key row (incl. the latest-model rows) + removes the project file", async () => {
    appSettingRows.set("aiApiKey", { key: "aiApiKey", value: "sk-x-12345678" });
    appSettingRows.set("aiApiBaseUrl", { key: "aiApiBaseUrl", value: "https://openrouter.ai/api/v1" });
    appSettingRows.set("aiModel", { key: "aiModel", value: "glm-4.6" });
    appSettingRows.set("aiModelLatest", { key: "aiModelLatest", value: "glm-4.6" });
    appSettingRows.set("aiModelLatestAt", { key: "aiModelLatestAt", value: String(Date.now()) });
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "https://openrouter.ai/api/v1", apiKey: "sk-x-12345678" }));

    const res = await SUT.clearAiConfig("DELETE");
    expect(res.ok).toBe(true);
    expect(res.error).toBeNull();
    expect(deleteManyCalls).toHaveLength(1);
    expect([...deleteManyCalls[0]!.keys].sort()).toEqual(["aiApiBaseUrl", "aiApiKey", "aiModel", "aiModelLatest", "aiModelLatestAt"]);
    expect(appSettingRows.size).toBe(0);
    expect(rmCalls).toEqual([projectFile]);
    expect(memFiles.has(projectFile)).toBe(false);
    expect(res.wrote).toContain("deliberately removed");
    expect(invalidateCalls).toBe(1);
  });

  test("the file already absent → still ok (nothing to remove)", async () => {
    appSettingRows.set("aiApiKey", { key: "aiApiKey", value: "sk-x-12345678" });
    const res = await SUT.clearAiConfig("DELETE");
    expect(res.ok).toBe(true);
    expect(rmCalls).toHaveLength(0);
    expect(res.wrote).toContain("Cleared");
  });

  test("rmSync throwing → the honest .z-ai-config error", async () => {
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "x", apiKey: "y" }));
    rmSyncError = new Error("EBUSY: resource busy");
    const res = await SUT.clearAiConfig("DELETE");
    expect(res.ok).toBe(false);
    expect(res.error).toContain(".z-ai-config");
    expect(res.error).toContain("EBUSY");
    expect(res.wrote).toBe("");
  });

  test("home + system configs SURVIVE a clear (only the app's own project file goes)", async () => {
    memFiles.set(projectFile, JSON.stringify({ baseUrl: "x", apiKey: "y" }));
    memFiles.set(homeFile, JSON.stringify({ baseUrl: "h", apiKey: "k" }));
    memFiles.set(systemFile, JSON.stringify({ baseUrl: "s", apiKey: "k" }));
    const res = await SUT.clearAiConfig("DELETE");
    expect(res.ok).toBe(true);
    expect(memFiles.has(projectFile)).toBe(false);
    expect(memFiles.has(homeFile)).toBe(true);
    expect(memFiles.has(systemFile)).toBe(true);
  });
});

describe("getStorageStats — the local-data panel", () => {
  test("every count field maps; the last-research stamps surface from the newest rows", async () => {
    researchDayFirst = { dateKey: "2026-09-18" };
    deepResearchFirst = { refreshedAt: new Date("2026-09-18T04:30:00.000Z") };
    const s = await SUT.getStorageStats();
    expect(s.dbFile).toContain("db/custom.db");
    expect(s.companies).toBe(5408);
    expect(s.liveStocks).toBe(6735);
    expect(s.researchResults).toBe(8123);
    expect(s.mutualFunds).toBe(14120);
    expect(s.fundNavPoints).toBe(1_960_000);
    expect(s.orderWins).toBe(77);
    expect(s.announcements).toBe(4102);
    expect(s.deepResearchRows).toBe(55);
    expect(s.ipoEvents).toBe(31);
    expect(s.lastResearchDay).toBe("2026-09-18");
    expect(s.lastDeepResearchAt).toBe("2026-09-18T04:30:00.000Z");
  });

  test("no research rows → honest null stamps (counts still reported)", async () => {
    const s = await SUT.getStorageStats();
    expect(s.lastResearchDay).toBeNull();
    expect(s.lastDeepResearchAt).toBeNull();
    expect(s.companies).toBe(5408);
  });
});

describe("ensureAiConfigMaterialized — the packaged-app boot repair", () => {
  test("a DB key with NO file → the file is rewritten with {baseUrl, apiKey}", async () => {
    appSettingRows.set("aiApiKey", { key: "aiApiKey", value: "sk-boot-12345678" });
    appSettingRows.set("aiApiBaseUrl", { key: "aiApiBaseUrl", value: "https://openrouter.ai/api/v1" });
    await SUT.ensureAiConfigMaterialized();
    expect(writeCalls.map((w) => w.file)).toEqual([projectFile]);
    expect(JSON.parse(memFiles.get(projectFile)!)).toEqual({
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: "sk-boot-12345678",
    });
  });

  test("the file already exists → untouched", async () => {
    memFiles.set(projectFile, "ORIGINAL-CONTENT");
    appSettingRows.set("aiApiKey", { key: "aiApiKey", value: "sk-boot-12345678" });
    await SUT.ensureAiConfigMaterialized();
    expect(writeCalls).toHaveLength(0);
    expect(memFiles.get(projectFile)).toBe("ORIGINAL-CONTENT");
  });

  test("no key row → no write at all", async () => {
    await SUT.ensureAiConfigMaterialized();
    expect(writeCalls).toHaveLength(0);
    expect(memFiles.size).toBe(0);
  });

  test("a key row but NO baseUrl row → the z.ai default is written", async () => {
    appSettingRows.set("aiApiKey", { key: "aiApiKey", value: "sk-boot-12345678" });
    await SUT.ensureAiConfigMaterialized();
    expect(JSON.parse(memFiles.get(projectFile)!)).toEqual({
      baseUrl: "https://api.z.ai/v1",
      apiKey: "sk-boot-12345678",
    });
  });
});
