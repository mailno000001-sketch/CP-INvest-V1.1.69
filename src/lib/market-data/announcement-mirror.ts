import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

export async function dedupeInsertAnnouncements(
  category: string,
  annRows: Prisma.AnnouncementCreateManyInput[],
): Promise<number> {
  if (annRows.length === 0) return 0;
  const tickers = [...new Set(annRows.map((a) => a.ticker))];
  const existing = await db.announcement.findMany({
    where: { ticker: { in: tickers }, category },
    select: { ticker: true, dateKey: true, category: true, title: true },
  });
  const seen = new Set(existing.map((e) => `${e.ticker}|${e.dateKey}|${e.category}|${e.title}`));
  const fresh = annRows.filter((a) => {
    const k = `${a.ticker}|${a.dateKey}|${a.category}|${a.title}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (fresh.length === 0) return 0;
  return (await db.announcement.createMany({ data: fresh })).count;
}
