import { mulberry32 } from "../../src/lib/engine/fat-tail-drawdown";

export { mulberry32 };

export function gauss(seed: number, n: number): number[] {
  const rng = mulberry32(seed);
  const out: number[] = [];
  while (out.length < n) {
    const u1 = Math.max(rng(), 1e-9);
    const u2 = rng();
    out.push(Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2));
  }
  return out;
}
