interface DedupeRow {
  companyName: string;
  dateKey: string;
  title?: string | null;
}

export function dedupeWhere(rows: DedupeRow[]): {
  where: { companyName: { in: string[] }; dateKey: { in: string[] } };
  select: { companyName: true; dateKey: true; title: true };
} {
  return {
    where: {
      companyName: { in: [...new Set(rows.map((r) => r.companyName))] },
      dateKey: { in: [...new Set(rows.map((r) => r.dateKey))] },
    },
    select: { companyName: true, dateKey: true, title: true },
  };
}

export async function dedupeAndCreateMany<T extends DedupeRow>(
  rows: T[],
  fns: {

    findExisting: () => Promise<Array<{ companyName: string; dateKey: string; title: string | null }>>;

    createMany: (fresh: T[]) => Promise<number>;
  },
): Promise<number> {
  if (rows.length === 0) return 0;
  const existing = await fns.findExisting();
  const seen = new Set(existing.map((e) => `${e.companyName}|${e.dateKey}|${e.title}`));
  const fresh = rows.filter((r) => {
    const k = `${r.companyName}|${r.dateKey}|${r.title}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  if (fresh.length === 0) return 0;
  try {
    return await fns.createMany(fresh);
  } catch (err) {
    const msg = String((err as Error)?.message ?? err);
    if (!/P2002|UNIQUE constraint|unique constraint/i.test(msg)) throw err;
    const existing2 = await fns.findExisting();
    const seen2 = new Set(existing2.map((e) => `${e.companyName}|${e.dateKey}|${e.title}`));
    const retry = fresh.filter((r) => {
      const k = `${r.companyName}|${r.dateKey}|${r.title}`;
      if (seen2.has(k)) return false;
      seen2.add(k);
      return true;
    });
    if (retry.length === 0) return 0;
    return fns.createMany(retry);
  }
}
