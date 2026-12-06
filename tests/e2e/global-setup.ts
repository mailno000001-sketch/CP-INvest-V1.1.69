import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(process.cwd());
const CANDIDATES = ["db/custom.db", ".next/db/custom.db", ".next/standalone/db/custom.db"];

function seedDatabase(dbPath: string): boolean {
  const res = spawnSync("bun", ["scripts/e2e-seed.ts"], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
  });
  if (res.status === 0) {
    console.log(`[e2e global-setup] seeded ${path.relative(ROOT, dbPath)}`);
    return true;
  }
  const tail = `${res.stderr ?? ""}${res.stdout ?? ""}`.trim().slice(-400);
  console.error(`[e2e global-setup] seeding ${path.relative(ROOT, dbPath)} failed: ${tail}`);
  return false;
}

export default async function globalSetup(): Promise<void> {
  const targets = CANDIDATES.map((rel) => path.join(ROOT, rel)).filter((p) => existsSync(p));
  if (targets.length === 0) targets.push(path.join(ROOT, "db/custom.db"));
  for (const target of targets) {
    if (!seedDatabase(target)) {
      await new Promise((resolve) => setTimeout(resolve, 2_000));
      if (!seedDatabase(target)) {
        throw new Error(`[e2e global-setup] could not seed ${path.relative(ROOT, target)} — see the errors above`);
      }
    }
  }
}
