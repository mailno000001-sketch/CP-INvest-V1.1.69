const shard = Number(process.argv[2] ?? 0);
const shardCount = Number(process.argv[3] ?? 1);
const budgetSec = Number(process.argv[4] ?? 540);

const { PrismaClient } = await import("@prisma/client");
const db = new PrismaClient();
const { startLiveImport, getSyncStatus } = await import("../src/lib/market-data/live-import.js");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let batches = 0;
let gainedTotal = 0;
let failedTotal = 0;
const t0 = Date.now();
while ((Date.now() - t0) / 1000 < budgetSec) {
  const raw = await db.$queryRawUnsafe(
    `SELECT ticker FROM (
       SELECT c.ticker, ROW_NUMBER() OVER (ORDER BY (c.marketCapCr IS NULL), c.marketCapCr DESC) AS rn
       FROM Company c LEFT JOIN FinancialYear f ON f.companyId = c.id
       WHERE f.id IS NULL GROUP BY c.id
     ) WHERE rn % ${shardCount} = ${shard} LIMIT 40`,
  );
  const tickers = JSON.parse(JSON.stringify(raw, (_, v) => (typeof v === "bigint" ? Number(v) : v))).map((r) => r.ticker);
  if (!tickers.length) {
    console.log(`[shard ${shard}] queue exhausted`);
    break;
  }
  await startLiveImport({ tickers, auto: true });

  const tBatch = Date.now();
  while (Date.now() - tBatch < 480_000) {
    await sleep(5_000);
    const s = getSyncStatus();
    if (!s.running) break;
  }
  const s = getSyncStatus();
  const results = s.results ?? [];
  const gained = results.filter((r) => (r.rowsAdded ?? 0) > 0).length;
  const failed = results.filter((r) => !r.ok).length;
  gainedTotal += gained;
  failedTotal += failed;
  batches++;
  console.log(`[shard ${shard}] batch ${batches}: ${results.length} processed · ${gained} gained · ${failed} failed · current=${s.current ?? "-"}`);
}
const fy = await db.$queryRawUnsafe("SELECT COUNT(DISTINCT companyId) n FROM FinancialYear");
const zero = await db.$queryRawUnsafe(
  "SELECT COUNT(*) n FROM (SELECT c.id FROM Company c LEFT JOIN FinancialYear f ON f.companyId=c.id WHERE f.id IS NULL GROUP BY c.id)",
);
console.log(
  `[shard ${shard}] DONE: ${batches} batches · gained ${gainedTotal} · failed ${failedTotal} · withFy=${Number(fy[0].n)} · zeroFy=${Number(zero[0].n)}`,
);
await db.$disconnect();
