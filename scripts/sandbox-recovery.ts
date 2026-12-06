import { PrismaClient } from "@prisma/client";
import { insertRelianceDemoTape } from "./insert-reliance-demo-tape";

const db = new PrismaClient();

async function resetTrackedFileModes(): Promise<string> {
  try {
    const proc = Bun.spawnSync(["bash", "-c", "git diff --name-only"], {
      cwd: process.cwd(),
    });
    const out = new TextDecoder().decode(proc.stdout).trim();
    const files = out ? out.split("\n").filter((f) => f.length > 0) : [];
    if (files.length === 0) return "git modes: clean (nothing to reset)";
    for (const f of files) {
      const chmod = Bun.spawnSync(["bash", "-c", `chmod 644 "${f}"`], {
        cwd: process.cwd(),
      });
      if (chmod.exitCode !== 0) {
        return `git modes: PARTIAL — chmod failed on ${f} (continuing; run manually)`;
      }
    }
    return `git modes: reset ${files.length} file(s) to 644`;
  } catch (e) {
    return `git modes: skipped (${e instanceof Error ? e.message : String(e)}) — run: git diff --name-only | while read f; do chmod 644 "$f"; done`;
  }
}

async function ensureSandboxNoNetFlag(): Promise<string> {
  try {
    const path = ".env";
    const existing = await Bun.file(path).text().catch(() => null);
    if (existing !== null) {
      const hasVar = /^\s*(?:export\s+)?SANDBOX_NO_NET\s*=/m.test(existing);
      if (hasVar) return ".env: SANDBOX_NO_NET already present — untouched";
      const next =
        (existing.endsWith("\n") || existing === "" ? existing : existing + "\n") +
        "# S5 sandbox guard (appended by scripts/sandbox-recovery.ts; the boot recreates .env fresh each reboot)\n" +
        "SANDBOX_NO_NET=1\n";
      await Bun.write(path, next);
      return ".env: SANDBOX_NO_NET=1 appended (S5 guard restored)";
    }
    await Bun.write(
      path,
      "# Sandbox-only .env (recreated by scripts/sandbox-recovery.ts after each reboot).\n" +
        "SANDBOX_NO_NET=1\n",
    );
    return ".env: created with SANDBOX_NO_NET=1 (S5 guard restored)";
  } catch (e) {
    return `.env: skipped (${e instanceof Error ? e.message : String(e)}) — append SANDBOX_NO_NET=1 to .env manually`;
  }
}

async function main() {
  console.log(await resetTrackedFileModes());

  console.log(await ensureSandboxNoNetFlag());

  const companies = await db.company.count();
  if (companies === 0) {
    console.log("db is empty (wiped by the reboot) — running the deterministic seed…");
    const seed = Bun.spawnSync(["bash", "-c", "bun run db:seed"], {
      cwd: process.cwd(),
      stdout: "inherit",
      stderr: "inherit",
    });
    if (seed.exitCode !== 0) {
      throw new Error("db:seed failed — run it manually: bun run db:seed");
    }
  } else {
    console.log(`db already seeded (${companies} companies) — seed skipped, existing data untouched`);
  }

  await db.appSetting.upsert({
    where: { key: "autoFetchEnabled" },
    update: { value: "false" },
    create: { key: "autoFetchEnabled", value: "false" },
  });
  console.log('AppSetting.autoFetchEnabled = "false" (sandbox auto-fetch stays OFF)');

  console.log(await insertRelianceDemoTape(db));

  const cos = await db.company.count();
  const fy = await db.financialYear.count();
  const setting = await db.appSetting.findFirst({ where: { key: "autoFetchEnabled" } });
  console.log(`\nrecovered state: ${cos} companies · ${fy} financialYear rows · autoFetchEnabled=${setting?.value}`);
  console.log(await resetTrackedFileModes());
  console.log("the dev server is NOT running — start it per AGENTS.md R18");
  console.log("NOTE: re-check `git status` once more ~15 min after boot — the sandbox's async restore pass can");
  console.log("re-apply executable bits after this script ran; cure with: git diff --name-only | xargs chmod 644");
  await db.$disconnect();
}

main().catch((e) => {
  console.error("sandbox recovery failed:", e instanceof Error ? e.message : e);
  process.exit(1);
});
