export const NNLS_PIVOT_FLOOR = 1e-12;

export const NNLS_MAX_PASSES_PER_COLUMN = 100;

export const STACK_MIN_OBS_PER_METHOD = 4;

export const STACK_MIN_METHODS = 2;

export interface StackedMethodForecast {

  name: string;

  forecasts: Array<number | null>;
}

export interface StackedMethodWeight {

  method: string;

  weight: number;
}

export interface StackedWeights {

  weights: StackedMethodWeight[];

  nObservations: number;

  notes: string[];
}

export function nnls(a: number[][], b: number[]): number[] | null {
  if (!Array.isArray(a) || !Array.isArray(b)) return null;
  const m = a.length;
  if (m === 0 || m !== b.length) return null;

  let n = -1;
  for (const row of a) {
    if (!Array.isArray(row)) return null;
    if (n === -1) n = row.length;
    else if (row.length !== n) return null;
    for (const v of row) if (typeof v !== "number" || !Number.isFinite(v)) return null;
  }
  if (n === -1 || n === 0) return null;
  for (const v of b) if (typeof v !== "number" || !Number.isFinite(v)) return null;

  const g: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const c = new Array<number>(n).fill(0);
  for (let j = 0; j < n; j++) {
    for (let k = j; k < n; k++) {
      let s = 0;
      for (let i = 0; i < m; i++) s += a[i][j] * a[i][k];
      g[j][k] = s;
      g[k][j] = s;
    }
    let sj = 0;
    for (let i = 0; i < m; i++) sj += a[i][j] * b[i];
    c[j] = sj;
  }

  let gScale = 0;
  for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) gScale = Math.max(gScale, Math.abs(g[j][k]));
  const pivotFloor = NNLS_PIVOT_FLOOR * Math.max(1, gScale);

  const x = new Array<number>(n).fill(0);
  const passive = new Array<boolean>(n).fill(false);
  const expelled = new Array<boolean>(n).fill(false);

  const maxPasses = NNLS_MAX_PASSES_PER_COLUMN * (n + 1);

  const solvePassive = (): number[] | null => {
    const idx: number[] = [];
    for (let j = 0; j < n; j++) if (passive[j]) idx.push(j);
    const k = idx.length;
    if (k === 0) return [];

    const sys: number[][] = [];
    for (let r = 0; r < k; r++) {
      const row = new Array<number>(k + 1);
      for (let cc = 0; cc < k; cc++) row[cc] = g[idx[r]][idx[cc]];
      row[k] = c[idx[r]];
      sys.push(row);
    }
    for (let col = 0; col < k; col++) {
      let piv = col;
      let best = Math.abs(sys[col][col]);
      for (let r = col + 1; r < k; r++) {
        const v = Math.abs(sys[r][col]);
        if (v > best) {
          best = v;
          piv = r;
        }
      }
      if (best <= pivotFloor) return null;
      if (piv !== col) {
        const tmp = sys[col];
        sys[col] = sys[piv];
        sys[piv] = tmp;
      }
      for (let r = col + 1; r < k; r++) {
        const f = sys[r][col] / sys[col][col];
        if (f === 0) continue;
        for (let cc = col; cc <= k; cc++) sys[r][cc] -= f * sys[col][cc];
      }
    }
    const s = new Array<number>(k).fill(0);
    for (let r = k - 1; r >= 0; r--) {
      let acc = sys[r][k];
      for (let cc = r + 1; cc < k; cc++) acc -= sys[r][cc] * s[cc];
      s[r] = acc / sys[r][r];
    }
    return s;
  };

  let converged = false;
  for (let pass = 0; pass < maxPasses; pass++) {

    let t = -1;
    let bestW = 0;
    for (let j = 0; j < n; j++) {
      if (passive[j] || expelled[j]) continue;
      let wj = c[j];
      for (let k = 0; k < n; k++) if (x[k] !== 0) wj -= g[j][k] * x[k];
      if (wj > bestW) {
        bestW = wj;
        t = j;
      }
    }
    if (t === -1) {
      converged = true;
      break;
    }
    passive[t] = true;

    let degenerate = false;
    for (let inner = 0; inner < maxPasses; inner++) {
      const s = solvePassive();
      if (s === null) {

        passive[t] = false;
        expelled[t] = true;
        degenerate = true;
        break;
      }
      let allPositive = true;
      for (const sv of s) if (sv <= 0) allPositive = false;
      if (allPositive) {
        let p = 0;
        for (let j = 0; j < n; j++) if (passive[j]) x[j] = s[p++];
        for (let j = 0; j < n; j++) if (!passive[j]) x[j] = 0;
        break;
      }

      let alpha = 1;
      let p = 0;
      for (let j = 0; j < n; j++) {
        if (!passive[j]) continue;
        const sj = s[p++];
        if (sj <= 0) {
          const ratio = x[j] / (x[j] - sj);
          if (ratio < alpha) alpha = ratio;
        }
      }
      if (!(alpha > 0)) {

        passive[t] = false;
        expelled[t] = true;
        degenerate = true;
        break;
      }
      p = 0;
      for (let j = 0; j < n; j++) {
        if (passive[j]) {
          x[j] += alpha * (s[p] - x[j]);
          p++;
        }
      }

      for (let j = 0; j < n; j++) {
        if (passive[j] && x[j] <= 0) {
          x[j] = 0;
          passive[j] = false;
        }
      }
      if (inner === maxPasses - 1) return null;
    }
    if (degenerate) continue;
  }

  if (!converged) return null;
  return x;
}

export function stackMethodWeights(
  methods: StackedMethodForecast[],
  realized: Array<number | null>,
): StackedWeights | null {
  if (!Array.isArray(methods) || !Array.isArray(realized)) return null;
  const m = methods.length;
  if (m < STACK_MIN_METHODS) return null;
  if (realized.length === 0) return null;
  for (const method of methods) {
    if (method == null || typeof method !== "object" || !Array.isArray(method.forecasts)) return null;
  }

  let minLen = realized.length;
  for (const method of methods) minLen = Math.min(minLen, method.forecasts.length);

  const rows: number[][] = [];
  const ys: number[] = [];
  for (let i = 0; i < minLen; i++) {
    const yv = realized[i];
    if (yv === null || yv === undefined || typeof yv !== "number" || !Number.isFinite(yv)) continue;
    const row = new Array<number>(m);
    let usable = true;
    for (let j = 0; j < m; j++) {
      const f = methods[j].forecasts[i];
      if (f === null || f === undefined || typeof f !== "number" || !Number.isFinite(f)) {
        usable = false;
        break;
      }
      row[j] = f;
    }
    if (!usable) continue;
    rows.push(row);
    ys.push(yv);
  }

  const n = rows.length;
  if (n < STACK_MIN_OBS_PER_METHOD * m) return null;

  const raw = nnls(rows, ys);
  if (raw === null) return null;

  let sum = 0;
  for (const w of raw) sum += w;
  if (!(sum > 0)) return null;

  const weights: StackedMethodWeight[] = methods.map((method, j) => ({
    method: method.name,
    weight: raw[j] / sum,
  }));

  const notes: string[] = [
    `aligned ${n} of ${minLen} candidate rows across ${m} methods (dropped rows: at least one method's forecast or the realized outcome was null/non-finite)`,
  ];
  for (const w of weights) {
    if (w.weight === 0) {
      notes.push(`the stack allocated nothing to ${w.method} (weight 0) — its forecasts never reduced squared error against the aligned sample`);
    }
  }
  notes.push(`weights normalized to Σ = 1 from the raw NNLS solution (raw sum ${sum})`);

  return { weights, nObservations: n, notes };
}
