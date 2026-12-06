#!/usr/bin/env node

import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "public", "logo.png");
const OUT = path.join(ROOT, "src-tauri", "app-icon.png");

try {
  await stat(SRC);
} catch {
  console.error(`[icon] ${path.relative(ROOT, SRC)} missing — the brand logo is the icon source (restore it from the owner's "CP INvest Logo.png" upload)`);
  process.exit(1);
}

const info = await sharp(SRC)
  .resize(1024, 1024, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .png({ compressionLevel: 9 })
  .toFile(OUT);

const size = (await stat(OUT)).size;
console.log(
  `[icon] wrote ${path.relative(ROOT, OUT)} from ${path.relative(ROOT, SRC)} — ${info.width}×${info.height} px, ${(size / 1024).toFixed(0)} KB`,
);
console.log(`[icon] next: bunx tauri icon src-tauri/app-icon.png  (generates src-tauri/icons/)`);
