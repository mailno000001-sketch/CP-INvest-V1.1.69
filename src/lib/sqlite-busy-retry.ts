export async function withSqliteBusyRetry<T>(fn: () => Promise<T>, attempts = 3): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    const busy =
      msg.includes("database is locked") ||
      msg.includes("SQLITE_BUSY") ||
      msg.includes("Socket timeout") ||
      msg.includes("socket_timeout");
    if (!busy || attempts <= 1) throw e;
    const base = 500 * (4 - attempts);
    const jitter = Math.floor(Math.random() * 250);
    await new Promise((r) => setTimeout(r, base + jitter));
    return withSqliteBusyRetry(fn, attempts - 1);
  }
}
