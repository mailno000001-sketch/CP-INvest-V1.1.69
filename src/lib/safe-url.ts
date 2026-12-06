export function safeExternalHref(url: unknown): string | undefined {
  if (typeof url !== "string") return undefined;
  const trimmed = url.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return undefined;
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (!parsed.hostname) return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}
