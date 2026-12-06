import { describe, expect, test } from "bun:test";

const ROUTE_PATH = require.resolve("../../src/app/api/open-external/route");
if (require.cache[ROUTE_PATH]) delete require.cache[ROUTE_PATH];
const { POST } = (await import(ROUTE_PATH + "?iso=open-external-api-test")) as typeof import("../../src/app/api/open-external/route");

function request(body: unknown): Request {
  return new Request("http://localhost/api/open-external", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function refused(body: unknown): Promise<string> {
  const res = await POST(request(body));
  expect(res.status).toBe(400);
  const json = (await res.json()) as { ok: boolean; error: string };
  expect(json.ok).toBe(false);
  return json.error;
}

describe("POST /api/open-external — the loopback/private-address guard", () => {
  test("missing/invalid/junk url → 400 named honestly", async () => {
    await refused({});
    await refused({ url: "" });
    const res = await POST(request("this is not json"));
    expect(res.status).toBe(400);
  });

  test("non-http schemes are refused", async () => {
    const e1 = await refused({ url: "file:///C:/Windows/System32/calc.exe" });
    expect(e1).toContain("scheme");
    const e2 = await refused({ url: "javascript:alert(1)" });
    expect(e2).toContain("scheme");
  });

  test("dotted-quad loopback/private/link-local blocks (the original law)", async () => {
    for (const host of ["127.0.0.1", "10.1.2.3", "0.0.0.0", "192.168.1.5", "172.16.0.9", "172.31.255.255", "169.254.1.1", "localhost", "sub.localhost"]) {
      const err = await refused({ url: `http://${host}/x` });
      expect(err).toContain("refusing");
    }
  });

  test("alternative loopback encodings can no longer sneak past the guard", async () => {
    const refusedEncodings = [
      "http://127.1/",
      "http://127.1:3000/",
      "http://2130706433/",
      "http://0x7f000001/",
      "http://0177.0.0.1/",
      "http://7f000001/",
      "http://localhost./",
      "http://LOCALHOST/",
      "http://[::1]/",
      "http://[::]/",
      "http://[::ffff:127.0.0.1]/",
      "http://10.0.0.1./",
    ];
    for (const url of refusedEncodings) {
      const err = await refused({ url });
      expect(err).toContain("refusing");
    }
    const rejectedByParser = await refused({ url: "http://0:0:0:0:0:0:0:1/" });
    expect(rejectedByParser).toContain("not a valid absolute link");
  });

  test("ordinary public hostnames pass the guard (the route's purpose stands)", async () => {
    const res = await POST(request({ url: "https://www.screener.in/company/TCS/" }));
    expect([200, 500]).toContain(res.status);
    const body = (await res.json()) as { ok: boolean; url?: string; error?: string };
    if (res.status === 200) {
      expect(body.ok).toBe(true);
      expect(body.url).toContain("screener.in");
    } else {
      expect(body.ok).toBe(false);
      expect(body.error).toContain("could not launch");
    }
  });
});
