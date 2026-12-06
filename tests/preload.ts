import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const SANDBOX = process.env.CC_TEST_DATABASE_URL ?? "file:/tmp/cc-test-sandbox.db";
process.env.DATABASE_URL = SANDBOX;

process.env.CC_TEST_RUNNER = "1";

process.env.CC_AI_SIMULATE_KEYLESS = "1";

const filePath = SANDBOX.replace(/^file:/, "");
try {
  mkdirSync(dirname(filePath), { recursive: true });
  if (!existsSync(filePath)) writeFileSync(filePath, "");
} catch {

}
