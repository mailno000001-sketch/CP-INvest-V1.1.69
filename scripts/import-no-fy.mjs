const batchSize = Number(process.argv[2] ?? 40);
const { PrismaClient } = await import("@prisma/client");
const db = new PrismaClient();
const raw = await db.$queryRawUnsafe(
  "SELECT c.ticker FROM Company c LEFT JOIN FinancialYear f ON f.companyId = c.id WHERE f.id IS NULL GROUP BY c.id ORDER BY (c.marketCapCr IS NULL), c.marketCapCr DESC LIMIT ?",
  batchSize,
);
const tickers = JSON.parse(JSON.stringify(raw, (_, v) => (typeof v === "bigint" ? Number(v) : v))).map((r) => r.ticker);
await db.$disconnect();
if (!tickers.length) {
  console.log(JSON.stringify({ queue: "empty" }));
  process.exit(0);
}
const { startLiveImport } = await import("../src/lib/market-data/live-import.js");
const t0 = Date.now();
const status = await startLiveImport({ tickers, auto: true });
const durS = Math.round((Date.now() - t0) / 1000);
const results = status.results ?? [];
const gained = results.filter((r) => (r.rowsAdded ?? 0) > 0);
const failed = results.filter((r) => !r.ok);
console.log(
  JSON.stringify(
    {
      processed: results.length,
      companiesGainedFy: gained.length,
      rowsAdded: results.reduce((a, r) => a + (r.rowsAdded ?? 0), 0),
      failed: failed.length,
      durationSec: durS,
      failures: failed.slice(0, 6).map((r) => `${r.ticker}: ${(r.error ?? "?").slice(0, 60)}`),
    },
    null,
    1,
  ),
);
