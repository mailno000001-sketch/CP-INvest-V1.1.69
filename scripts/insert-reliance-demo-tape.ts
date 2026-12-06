import { PrismaClient } from "@prisma/client";

function weekdayDatesFrom(startISO: string, count: number): string[] {
  const out: string[] = [];
  const d = new Date(`${startISO}T00:00:00Z`);
  while (out.length < count) {
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6) out.push(d.toISOString().slice(0, 10));
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return out;
}

export async function insertRelianceDemoTape(
  db: PrismaClient,
): Promise<string> {
  const dates = weekdayDatesFrom("2026-07-21", 68);

  const closes: number[] = [];
  let c = 2400;
  for (let i = 0; i < 60; i++) {
    closes.push(c);
    c *= 1.008;
  }
  for (let i = 60; i < 68; i++) {
    c *= 0.98;
    closes.push(c);
  }

  for (let i = 0; i < 68; i++) {
    const close = closes[i]!;
    await db.stockPricePoint.upsert({
      where: { ticker_dateKey: { ticker: "RELIANCE", dateKey: dates[i]! } },
      update: { close, adjustedClose: close, source: "tracked" },
      create: {
        ticker: "RELIANCE",
        dateKey: dates[i]!,
        close,
        adjustedClose: close,
        volume: null,
        source: "tracked",
      },
    });
  }

  const n = await db.stockPricePoint.count({ where: { ticker: "RELIANCE" } });
  const first = await db.stockPricePoint.findFirst({
    where: { ticker: "RELIANCE" },
    orderBy: { dateKey: "asc" },
  });
  const last = await db.stockPricePoint.findFirst({
    where: { ticker: "RELIANCE" },
    orderBy: { dateKey: "desc" },
  });
  return (
    `inserted: ${n} RELIANCE bars, ${first?.dateKey} → ${last?.dateKey}, ` +
    `last close ₹${last?.close.toFixed(2)} (source "tracked", illustrative)`
  );
}

if (import.meta.main) {
  const db = new PrismaClient();
  insertRelianceDemoTape(db)
    .then((line) => {
      console.log(line);
      return db.$disconnect();
    })
    .catch((e) => {
      console.error("insert failed:", e instanceof Error ? e.message : e);
      process.exit(1);
    });
}
