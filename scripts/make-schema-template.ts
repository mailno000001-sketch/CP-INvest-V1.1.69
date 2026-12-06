import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dir, "..");
const templatePath = path.join(projectRoot, "db", "schema-template.db");

console.log(`[make-schema-template] regenerating ${templatePath} from prisma/schema.prisma…`);

if (fs.existsSync(templatePath)) fs.rmSync(templatePath);

execFileSync(
  process.execPath.endsWith("bun") ? process.execPath : "bunx",
  process.execPath.endsWith("bun")
    ? ["x", "prisma", "db", "push", "--skip-generate"]
    : ["prisma", "db", "push", "--skip-generate"],
  {
    cwd: projectRoot,
    stdio: "inherit",
    env: {
      ...process.env,
      DATABASE_URL: `file:${templatePath}`,
    },
  },
);

if (!fs.existsSync(templatePath)) {
  console.error("[make-schema-template] FAILED — the template file was not created");
  process.exit(1);
}

const size = fs.statSync(templatePath).size;
console.log(
  `[make-schema-template] done — schema-only template written (${(size / 1024).toFixed(0)} KB, zero data rows).`,
);
