export type Row = Record<string, unknown>;
export type Seed = Record<string, Row[]>;

export function matches(row: Row, where: Row | undefined): boolean {
  for (const [k, v] of Object.entries(where ?? {})) {
    const cell = row[k];
    if (v != null && typeof v === "object" && !Array.isArray(v)) {
      const cond = v as Record<string, unknown>;

      if ("gte" in cond && !(cmpVal(cell, cond.gte) >= 0)) return false;
      if ("lte" in cond && !(cmpVal(cell, cond.lte) <= 0)) return false;
      if ("lt" in cond && !(cmpVal(cell, cond.lt) < 0)) return false;
      if ("gt" in cond && !(cmpVal(cell, cond.gt) > 0)) return false;
      if ("not" in cond) {
        const nv = (cond as Record<string, unknown>).not;
        if (nv === null) {
          if (cell == null) return false;
        } else if (cell === nv) {
          return false;
        }
      }
      if ("in" in cond) {
        const list = (cond as Record<string, unknown>).in as unknown[];
        if (!list.includes(cell as never)) return false;
      }
    } else if (cell !== v) {
      return false;
    }
  }
  return true;
}

export function cmpVal(a: unknown, b: unknown): number {
  const av = a instanceof Date ? a.getTime() : a;
  const bv = b instanceof Date ? b.getTime() : b;
  if (av == null && bv == null) return 0;
  if (av == null) return -1;
  if (bv == null) return 1;
  if (typeof av === "number" && typeof bv === "number") return av - bv;
  return String(av) < String(bv) ? -1 : String(av) > String(bv) ? 1 : 0;
}

export function sortRows(rows: Row[], orderBy: unknown): Row[] {
  const out = [...rows];
  const ords: Array<[string, string]> = [];
  if (Array.isArray(orderBy)) {
    for (const o of orderBy) for (const [k, d] of Object.entries(o as Row)) ords.push([k, String(d)]);
  } else if (orderBy != null && typeof orderBy === "object") {
    for (const [k, d] of Object.entries(orderBy as Row)) ords.push([k, String(d)]);
  }
  out.sort((a, b) => {
    for (const [k, dir] of ords) {
      const c = cmpVal(a[k], b[k]);
      if (c !== 0) return dir === "desc" ? -c : c;
    }
    return 0;
  });
  return out;
}

export function queryRows(rows: Row[], q: { where?: Row; orderBy?: unknown; take?: number } | undefined): Row[] {
  const where = (q?.where ?? {}) as Row;
  let out = rows.filter((r) => matches(r, where));
  if (q?.orderBy != null) out = sortRows(out, q.orderBy);
  if (typeof q?.take === "number" && q?.take >= 0) out = out.slice(0, q.take);
  return out;
}
