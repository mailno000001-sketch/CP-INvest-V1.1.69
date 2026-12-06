import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface AiTestConfigArm {

  fixturePath: string;

  restore: () => void;
}

export function armAiTestConfig(apiKey = "cc-test-key"): AiTestConfigArm {
  const dir = mkdtempSync(join(tmpdir(), "cc-ai-config-"));
  const fixturePath = join(dir, "cc-ai-config.json");
  writeFileSync(fixturePath, JSON.stringify({ apiKey, baseUrl: "" }, null, 2));
  const prev = process.env.CC_AI_CONFIG_FILE;
  process.env.CC_AI_CONFIG_FILE = fixturePath;
  return {
    fixturePath,
    restore: () => {
      if (prev === undefined) delete process.env.CC_AI_CONFIG_FILE;
      else process.env.CC_AI_CONFIG_FILE = prev;
    },
  };
}
