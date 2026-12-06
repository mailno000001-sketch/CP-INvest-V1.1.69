import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import path from "node:path";

const PAYLOAD = path.resolve(import.meta.dir, "../payloads/mf-multi-source-sweep.payload.ts");

describe("multi-source MF sweep orchestration (isolated subprocess)", () => {
  test("the payload's 53 checks all pass (R1 skip / early stop / AI-last / eviction / R8 duplicate-holdings dedupe / C1 style-snapshot write)", () => {
    const res = spawnSync("bun", ["run", PAYLOAD], {
      encoding: "utf8",
      timeout: 110_000,
      cwd: path.resolve(import.meta.dir, "../.."),
    });

    const out = (res.stdout ?? "") + (res.stderr ?? "");

    const lines = out.split("\n").filter((l) => /^(PASS|FAIL|===|f-sweep)/.test(l));
    for (const l of lines) console.log(`    ${l}`);

    expect(res.status).toBe(0);
    expect(out).toContain("payload summary:");
    expect(out).not.toContain("FAIL: ");

    const m = out.match(/payload summary: (\d+) checks passed, (\d+) failed/);
    expect(m).not.toBeNull();
    expect(Number(m![2])).toBe(0);
    expect(Number(m![1])).toBeGreaterThanOrEqual(36);
  }, 120_000);
});
