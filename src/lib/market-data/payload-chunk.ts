export interface PayloadCandidate {
  name?: string | null;
  snippet?: string | null;
}

function payloadItemJson(c: PayloadCandidate, idx: number): string {
  return JSON.stringify({
    idx,
    title: (c.name ?? "").slice(0, 200),
    snippet: (c.snippet ?? "")?.slice(0, 200),
  });
}

export function chunkByPayloadBudget<T extends PayloadCandidate>(
  candidates: readonly T[],
  cap: number,
  maxItems: number,
): T[][] {
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentChars = 2;
  for (const c of candidates) {

    const itemJson = payloadItemJson(c, current.length);
    const addChars = (current.length > 0 ? 1 : 0) + itemJson.length;
    const overBudget = current.length > 0 && currentChars + addChars > cap;
    const overItems = current.length >= maxItems;
    if (overBudget || overItems) {
      chunks.push(current);
      current = [];
      currentChars = 2;
    }
    current.push(c);
    currentChars += addChars;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}
