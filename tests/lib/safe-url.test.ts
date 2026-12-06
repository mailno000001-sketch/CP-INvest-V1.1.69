import { describe, expect, test } from "bun:test";
import { safeExternalHref } from "../../src/lib/safe-url";

describe("safeExternalHref — the external-link allow gate (http/https only)", () => {
  test("http and https URLs pass and come back normalized", () => {
    expect(safeExternalHref("https://example.com/page")).toBe("https://example.com/page");
    expect(safeExternalHref("http://example.com")).toBe("http://example.com/");
    expect(safeExternalHref("  https://example.com/x  ")).toBe("https://example.com/x");
  });

  test("non-strings (null/undefined/number/object) → undefined, never a throw", () => {
    expect(safeExternalHref(null)).toBeUndefined();
    expect(safeExternalHref(undefined)).toBeUndefined();
    expect(safeExternalHref(123)).toBeUndefined();
    expect(safeExternalHref({})).toBeUndefined();
    expect(safeExternalHref(["https://x"])).toBeUndefined();
  });

  test("javascript:, data:, vnc:, file: and other schemes → undefined", () => {
    expect(safeExternalHref("javascript:alert(1)")).toBeUndefined();
    expect(safeExternalHref("JavaScript:alert(1)")).toBeUndefined();
    expect(safeExternalHref("data:text/html;base64,PHNjcmlwdD4=")).toBeUndefined();
    expect(safeExternalHref("file:///etc/passwd")).toBeUndefined();
    expect(safeExternalHref("vnc://127.0.0.1")).toBeUndefined();
    expect(safeExternalHref("ftp://example.com")).toBeUndefined();
    expect(safeExternalHref("mailto:a@b.c")).toBeUndefined();
  });

  test("empty / whitespace / oversized (>2048) → undefined", () => {
    expect(safeExternalHref("")).toBeUndefined();
    expect(safeExternalHref("   ")).toBeUndefined();
    expect(safeExternalHref(`https://example.com/${"a".repeat(2100)}`)).toBeUndefined();
  });

  test("scheme-relative and protocol-relative forms → undefined (no http(s) prefix)", () => {
    expect(safeExternalHref("//example.com/x")).toBeUndefined();
    expect(safeExternalHref("example.com/x")).toBeUndefined();
    expect(safeExternalHref("https:/example.com")).toBeUndefined();
  });

  test("malformed URLs that pass the prefix check still fail URL parsing → undefined", () => {
    expect(safeExternalHref("https://")).toBeUndefined();
    expect(safeExternalHref("http://[::1")).toBeUndefined();
  });

  test("mixed-case scheme is accepted (URL spec lowercases it)", () => {
    expect(safeExternalHref("HTTPS://EXAMPLE.COM/X")).toBe("https://example.com/X");
  });
});
