const G = globalThis as typeof globalThis & { __ccWarmupGated?: boolean };

export function setWarmupGate(gated: boolean): void {
  G.__ccWarmupGated = gated;
}

export function isWarmupGated(): boolean {
  return G.__ccWarmupGated === true;
}
