import { describe, expect, mock, test } from "bun:test";

type Row = { key: string; value: string } | null;
type SettingRow = { key: string; value: string };
let storedRow: Row = null;
let readShouldFail = false;

const fakeDb = {
  appSetting: {
    findUnique: async () => {
      if (readShouldFail) throw new Error("simulated DB lock");
      return storedRow;
    },
    upsert: async (args: { create: { key: string; value: string } }) => {
      storedRow = { key: args.create.key, value: args.create.value };
      return storedRow;
    },
  },
};

mock.module("@/lib/db", () => ({ db: fakeDb }));
mock.module(require.resolve("@/lib/db"), () => ({ db: fakeDb }));

const AFC_PATH = require.resolve("../../src/lib/auto-fetch-control");
const AFC_FRESH = AFC_PATH + "?iso=auto-fetch-control-test";
if (require.cache[AFC_PATH]) delete require.cache[AFC_PATH];
const {
  autoFetchEnabled,
  setAutoFetchEnabled,
  invalidateAutoFetchCache,
  AUTO_FETCH_SETTING_KEY,
} = (await import(AFC_FRESH)) as typeof import("../../src/lib/auto-fetch-control");

async function probe(): Promise<boolean> {
  invalidateAutoFetchCache();
  return autoFetchEnabled();
}

describe("auto-fetch master switch — the owner's standing order (2026-10-20: AUTO ON by default)", () => {
  test("NO setting row → ON (data fetching is auto-on by default — pin it)", async () => {
    storedRow = null;
    expect(await probe()).toBe(true);
  });

  test("an explicit row is honoured in BOTH directions (the owner's own toggle)", async () => {
    storedRow = { key: AUTO_FETCH_SETTING_KEY, value: "true" };
    expect(await probe()).toBe(true);
    storedRow = { key: AUTO_FETCH_SETTING_KEY, value: "false" };
    expect(await probe()).toBe(false);
  });

  test("a DB read failure falls back to the ON default (mirrors the default)", async () => {
    storedRow = { key: AUTO_FETCH_SETTING_KEY, value: "false" };
    readShouldFail = true;
    invalidateAutoFetchCache();

    expect(await autoFetchEnabled()).toBe(true);
    readShouldFail = false;
  });

  test("setAutoFetchEnabled persists the row and the next read honours it", async () => {
    storedRow = null;
    await setAutoFetchEnabled(false);
    expect(storedRow as SettingRow | null).toEqual({ key: AUTO_FETCH_SETTING_KEY, value: "false" } as SettingRow);
    expect(await probe()).toBe(false);
  });

  test("the setting key is the documented one", () => {
    expect(AUTO_FETCH_SETTING_KEY).toBe("autoFetchEnabled");
  });
});
