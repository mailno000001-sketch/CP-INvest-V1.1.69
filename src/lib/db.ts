import { PrismaClient } from '@prisma/client'

import { ensureDatabaseFile } from './db-bootstrap'

if (process.env.DATABASE_URL?.startsWith('file:')) {
  try {
    const raw = process.env.DATABASE_URL.slice(5)
    process.env.DATABASE_URL = `file:${decodeURIComponent(raw).replace(/\\/g, '/')}`
  } catch {
    process.env.DATABASE_URL = `file:${process.env.DATABASE_URL.slice(5).replace(/\\/g, '/')}`
  }
  if (!/[?&]connection_limit=/.test(process.env.DATABASE_URL)) {
    process.env.DATABASE_URL += (process.env.DATABASE_URL.includes('?') ? '&' : '?') + 'connection_limit=1'
  }
}

try {
  const boot = ensureDatabaseFile()
  if (boot.created || !boot.dbPath) {
    console.log(`[db] ${boot.note}`)
  }
} catch (e) {
  console.error('[db] bootstrap check failed (continuing):', e instanceof Error ? e.message : e)
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: ['error', 'warn'],
  })

const ensureWalMode = async (attempt = 1): Promise<void> => {
  const backoff = [0, 1_000, 4_000, 9_000, 16_000, 25_000][attempt - 1] ?? 25_000
  if (backoff > 0) await new Promise((resolve) => setTimeout(resolve, backoff))
  try {
    await db.$queryRawUnsafe('PRAGMA busy_timeout=5000')
    const result = await db.$queryRawUnsafe<{ journal_mode?: string }>('PRAGMA journal_mode=WAL')
    const mode = Array.isArray(result) ? (result[0]?.journal_mode ?? 'unknown') : 'unknown'
    if (mode === 'wal') {
      if (attempt > 1) console.log(`[db] WAL engaged on retry #${attempt}`)
      return
    }
    if (attempt < 6) return ensureWalMode(attempt + 1)
    console.error(`[db] WAL did not engage after ${attempt} attempts (mode=${mode}) — reads may queue behind write bursts`)
  } catch (e) {
    if (attempt < 6) return ensureWalMode(attempt + 1)
    console.error(
      '[db] WAL switch failed (continuing in default journal mode):',
      e instanceof Error ? e.message : e,
    )
  }
}
void ensureWalMode()

globalForPrisma.prisma = db
