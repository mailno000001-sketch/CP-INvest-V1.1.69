"use server";

import { db } from "@/lib/db";
import { withSqliteBusyRetry } from "@/lib/sqlite-busy-retry";

export interface VerificationEntry {

  entityKind:
    | "order"
    | "stock-quote"
    | "mf-nav"
    | "mf-facts"
    | "insider"
    | "corporate-action"
    | "ipo"
    | "lender-metric"
    | "analyst-consensus"

    | "capex-project"
    | "subsidiary-financial";
  entityKey: string;
  field?: string | null;

  verdict: "VERIFIED" | "PARTIAL" | "REJECTED" | "UNVERIFIED";
  reason?: string | null;

  values?: Record<string, unknown> | null;
}

export async function logVerification(entry: VerificationEntry): Promise<void> {
  try {

    await withSqliteBusyRetry(() =>
      db.verificationLog.create({
        data: {
          entityKind: entry.entityKind,
          entityKey: entry.entityKey.slice(0, 180),
          field: entry.field ?? null,
          verdict: entry.verdict,
          reason: entry.reason ? entry.reason.slice(0, 400) : null,
          valuesJson: entry.values ? JSON.stringify(entry.values).slice(0, 900) : null,
        },
      }),
    );
  } catch (err) {
    console.warn("[verification] log write failed:", (err as Error).message?.slice(0, 120));
  }
}

export async function logVerificationBatch(entries: VerificationEntry[]): Promise<void> {
  if (!entries.length) return;
  try {

    await withSqliteBusyRetry(() =>
      db.verificationLog.createMany({
        data: entries.map((e) => ({
          entityKind: e.entityKind,
          entityKey: e.entityKey.slice(0, 180),
          field: e.field ?? null,
          verdict: e.verdict,
          reason: e.reason ? e.reason.slice(0, 400) : null,
          valuesJson: e.values ? JSON.stringify(e.values).slice(0, 900) : null,
        })),
      }),
    );
  } catch (err) {
    console.warn("[verification] batch log write failed:", (err as Error).message?.slice(0, 120));
  }
}

export interface KindVerificationEntry {

  entityKind?: string;
  entityKey: string;
  field?: string | null;
  verdict: "VERIFIED" | "PARTIAL" | "REJECTED" | "UNVERIFIED";
  reason?: string | null;
  values?: Record<string, unknown> | null;
}

export async function logVerificationBatchForKind(
  entityKind: string,
  entries: KindVerificationEntry[],
  logPrefix: string,
): Promise<void> {
  if (!entries.length) return;
  try {

    await withSqliteBusyRetry(() =>
      db.verificationLog.createMany({
        data: entries.map((e) => ({
          entityKind: e.entityKind ?? entityKind,
          entityKey: e.entityKey.slice(0, 180),
          field: e.field ?? null,
          verdict: e.verdict,
          reason: e.reason ? e.reason.slice(0, 400) : null,
          valuesJson: e.values ? JSON.stringify(e.values).slice(0, 900) : null,
        })),
      }),
    );
  } catch (err) {
    console.warn(`[${logPrefix}] verification log write failed:`, (err as Error).message?.slice(0, 120));
  }
}

export async function logVerificationRowForKind(
  entityKind: string,
  entry: KindVerificationEntry,
  logPrefix: string,
): Promise<void> {
  try {

    await withSqliteBusyRetry(() =>
      db.verificationLog.create({
        data: {
          entityKind,
          entityKey: entry.entityKey.slice(0, 180),
          field: entry.field ?? null,
          verdict: entry.verdict,
          reason: entry.reason ? entry.reason.slice(0, 400) : null,
          valuesJson: entry.values ? JSON.stringify(entry.values).slice(0, 900) : null,
        },
      }),
    );
  } catch (err) {
    console.warn(`[${logPrefix}] verification log write failed:`, (err as Error).message?.slice(0, 120));
  }
}

export interface VerificationStats {
  total: number;

  verified: number;

  partial: number;
  rejected: number;
  unverified: number;
  byKind: Array<{ entityKind: string; verified: number; partial: number; rejected: number; unverified: number }>;
  recentRejected: Array<{
    entityKind: string;
    entityKey: string;
    field: string | null;
    reason: string | null;
    valuesJson: string | null;
    createdAt: string;
  }>;
}

export async function getVerificationStats(): Promise<VerificationStats> {
  const [total, verified, partial, rejected, unverified, byKindRaw, recentRejectedRaw] = await Promise.all([
    db.verificationLog.count(),
    db.verificationLog.count({ where: { verdict: "VERIFIED" } }),
    db.verificationLog.count({ where: { verdict: "PARTIAL" } }),
    db.verificationLog.count({ where: { verdict: "REJECTED" } }),
    db.verificationLog.count({ where: { verdict: "UNVERIFIED" } }),
    db.verificationLog.groupBy({
      by: ["entityKind"],
      _count: { _all: true },
      where: { verdict: { in: ["VERIFIED", "PARTIAL", "REJECTED", "UNVERIFIED"] } },
    }),
    db.verificationLog.findMany({
      where: { verdict: "REJECTED" },
      orderBy: { createdAt: "desc" },
      take: 25,
    }),
  ]);

  const kinds = [...new Set(byKindRaw.map((k) => k.entityKind))];
  const byKind: VerificationStats["byKind"] = [];
  for (const kind of kinds) {
    const [v, p, r, u] = await Promise.all([
      db.verificationLog.count({ where: { entityKind: kind, verdict: "VERIFIED" } }),
      db.verificationLog.count({ where: { entityKind: kind, verdict: "PARTIAL" } }),
      db.verificationLog.count({ where: { entityKind: kind, verdict: "REJECTED" } }),
      db.verificationLog.count({ where: { entityKind: kind, verdict: "UNVERIFIED" } }),
    ]);
    byKind.push({ entityKind: kind, verified: v + p, partial: p, rejected: r, unverified: u });
  }
  return {
    total,
    verified: verified + partial,
    partial,
    rejected,
    unverified,
    byKind,
    recentRejected: recentRejectedRaw.map((r) => ({
      entityKind: r.entityKind,
      entityKey: r.entityKey,
      field: r.field,
      reason: r.reason,
      valuesJson: r.valuesJson,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function pruneVerificationLogs(keep = 5000): Promise<void> {
  try {
    const total = await db.verificationLog.count();
    if (total <= keep) return;
    const cutoff = await db.verificationLog.findMany({
      orderBy: { createdAt: "desc" },
      skip: keep,
      take: 1,
      select: { createdAt: true },
    });
    if (cutoff.length) {
      await db.verificationLog.deleteMany({ where: { createdAt: { lt: cutoff[0].createdAt } } });
    }
  } catch {
  }
}
