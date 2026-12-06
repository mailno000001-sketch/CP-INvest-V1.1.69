import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { adminGateEnabled, adminGateOk } from "../../src/lib/admin-gate";

const ENV_KEY = "CP_INVEST_ADMIN_TOKEN";
let saved: string | undefined;

beforeEach(() => {
  saved = process.env[ENV_KEY];
});

afterEach(() => {
  if (saved === undefined) delete process.env[ENV_KEY];
  else process.env[ENV_KEY] = saved;
});

describe("adminGate — the destructive-route token gate", () => {
  test("env unset → gate disabled and every request passes (single-user local app)", () => {
    delete process.env[ENV_KEY];
    expect(adminGateEnabled()).toBe(false);
    expect(adminGateOk(new Headers())).toBe(true);
    expect(adminGateOk(new Headers({ "x-admin-token": "anything" }))).toBe(true);
  });

  test("env whitespace-only → gate still disabled (trim before length check)", () => {
    process.env[ENV_KEY] = "   ";
    expect(adminGateEnabled()).toBe(false);
    expect(adminGateOk(new Headers())).toBe(true);
  });

  test("env set + exact token in header → passes", () => {
    process.env[ENV_KEY] = "s3cret-token";
    expect(adminGateEnabled()).toBe(true);
    expect(adminGateOk(new Headers({ "x-admin-token": "s3cret-token" }))).toBe(true);
  });

  test("env set + missing/wrong/empty header → blocked", () => {
    process.env[ENV_KEY] = "s3cret-token";
    expect(adminGateOk(new Headers())).toBe(false);
    expect(adminGateOk(new Headers({ "x-admin-token": "" }))).toBe(false);
    expect(adminGateOk(new Headers({ "x-admin-token": "wrong" }))).toBe(false);
  });

  test("prefix and substring look-alikes never pass (constant-time full compare)", () => {
    process.env[ENV_KEY] = "s3cret-token";
    expect(adminGateOk(new Headers({ "x-admin-token": "s3cret" }))).toBe(false);
    expect(adminGateOk(new Headers({ "x-admin-token": "s3cret-token-extra" }))).toBe(false);
    expect(adminGateOk(new Headers({ "x-admin-token": "3cret-token" }))).toBe(false);
  });

  test("header and env are trimmed before compare", () => {
    process.env[ENV_KEY] = " tok ";
    expect(adminGateOk(new Headers({ "x-admin-token": "tok" }))).toBe(true);
    expect(adminGateOk(new Headers({ "x-admin-token": " tok " }))).toBe(true);
  });

  test("different-length tokens never pass (length flag folds into diff)", () => {
    process.env[ENV_KEY] = "a";
    expect(adminGateOk(new Headers({ "x-admin-token": "ab" }))).toBe(false);
    expect(adminGateOk(new Headers({ "x-admin-token": "b" }))).toBe(false);
    expect(adminGateOk(new Headers({ "x-admin-token": "a" }))).toBe(true);
  });
});
