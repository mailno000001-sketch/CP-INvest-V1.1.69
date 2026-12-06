export interface BlockDealObs {
  dateKey: string;
  buyerName: string;
  sellerName: string;
  qty: number;
  price: number;
  valueCr: number;
  dayClose?: number | null;
}

export interface BlockDealTilt {
  tilt: number | null;
  verdict: string;
  sampleCount: number;
  serialBuyers: string[];
  premiumMedianPct: number | null;
  notes: string[];
}

export const BLOCK_DEAL_WINDOW_DAYS = 120;

const BLOCK_DEAL_SERIAL_MIN_DEALS = 3;

const BLOCK_DEAL_SERIAL_STEP = 0.3;

const BLOCK_DEAL_SERIAL_CAP = 0.5;

const BLOCK_DEAL_PREMIUM_MAX = 0.4;

const BLOCK_DEAL_PREMIUM_SCALE_PCT = 10;

const BLOCK_DEAL_PREMIUM_BAND_PCT = 2;

const BLOCK_DEAL_LARGE_DEAL_WEIGHT = 0.3;

const MS_PER_DAY = 86400000;

const NEGOTIATED_CROSS_CAVEAT =
  "block deals may be negotiated crosses, not open-market conviction";

function parseDateKeyMs(key: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (m === null) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const ms = Date.UTC(y, mo - 1, d);
  const dt = new Date(ms);
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return ms;
}

function msToDateKey(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const mo = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${mo}-${d}`;
}

function normalizeName(name: string): string {
  return name.trim().toUpperCase();
}

function isPositiveFinite(v: number | null | undefined): v is number {
  return v != null && Number.isFinite(v) && v > 0;
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function signedPct(v: number): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`;
}

function signedTilt(v: number): string {
  return `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
}

function rupeeCr(v: number): string {
  return `₹${v.toFixed(1)} cr`;
}

function tiltWord(t: number): string {
  const a = Math.abs(t);
  if (a === 0) return "balanced";
  const dir = t >= 0 ? "accumulation" : "distribution";
  if (a >= 0.5) return `${dir}-leaning`;
  if (a >= 0.2) return `mildly ${dir}-leaning`;
  return `barely ${dir}-leaning`;
}

export function blockDealTilt(
  obs: ReadonlyArray<BlockDealObs>,
  asOfKey: string
): BlockDealTilt {
  const notes: string[] = [NEGOTIATED_CROSS_CAVEAT];

  const asOfMs = parseDateKeyMs(asOfKey);
  if (asOfMs === null) {
    notes.push(
      `the as-of key "${asOfKey}" is not a valid YYYY-MM-DD calendar date — no window could be established, so every supplied deal was ignored`
    );
    return {
      tilt: null,
      verdict: `ABSTAIN — the as-of date "${asOfKey}" is not a valid YYYY-MM-DD calendar date, so the ${BLOCK_DEAL_WINDOW_DAYS}-day window cannot be established; no block-deal tilt is computed.`,
      sampleCount: 0,
      serialBuyers: [],
      premiumMedianPct: null,
      notes,
    };
  }

  const cutoffMs = asOfMs - BLOCK_DEAL_WINDOW_DAYS * MS_PER_DAY;
  const cutoffKey = msToDateKey(cutoffMs);
  notes.push(
    `window: ${cutoffKey} to ${asOfKey} inclusive (${BLOCK_DEAL_WINDOW_DAYS} calendar days)`
  );

  let droppedDate = 0;
  let tooOld = 0;
  let future = 0;
  let staleNewestMs: number | null = null;
  let staleNewestKey: string | null = null;
  const inWindow: Array<{ o: BlockDealObs; premiumPct: number | null }> = [];

  for (const o of obs) {
    const ms = parseDateKeyMs(o.dateKey);
    if (ms === null) {
      droppedDate++;
      continue;
    }
    if (ms > asOfMs) {
      future++;
      continue;
    }
    if (ms < cutoffMs) {
      tooOld++;
      if (staleNewestMs === null || ms > staleNewestMs) {
        staleNewestMs = ms;
        staleNewestKey = o.dateKey;
      }
      continue;
    }
    const priceOk = isPositiveFinite(o.price);
    const dc = typeof o.dayClose === "number" ? o.dayClose : null;
    const closeOk = isPositiveFinite(dc);
    const premiumPct =
      priceOk && closeOk && dc !== null ? ((o.price - dc) / dc) * 100 : null;
    inWindow.push({ o, premiumPct });
  }

  if (droppedDate > 0) {
    notes.push(
      `${droppedDate} deal(s) had an unparseable dateKey (expected YYYY-MM-DD) and were dropped entirely`
    );
  }
  if (tooOld > 0) {
    notes.push(
      `${tooOld} deal(s) predate ${cutoffKey} (outside the ${BLOCK_DEAL_WINDOW_DAYS}-day window) and carry zero weight`
    );
  }
  if (future > 0) {
    notes.push(
      `${future} deal(s) are dated after the as-of date and were excluded — no look-ahead`
    );
  }

  const sampleCount = inWindow.length;

  const buyerCounts = new Map<string, number>();
  let blankBuyer = 0;
  for (const { o } of inWindow) {
    const b = normalizeName(o.buyerName);
    if (b === "") {
      blankBuyer++;
      continue;
    }
    buyerCounts.set(b, (buyerCounts.get(b) ?? 0) + 1);
  }
  if (blankBuyer > 0) {
    notes.push(
      `${blankBuyer} in-window deal(s) have a blank buyer name — they cannot count as serial accumulation or as the largest-deal print`
    );
  }
  const serialBuyers = [...buyerCounts.entries()]
    .filter(([, n]) => n >= BLOCK_DEAL_SERIAL_MIN_DEALS)
    .map(([name]) => name)
    .sort();
  const serialRaw = serialBuyers.length * BLOCK_DEAL_SERIAL_STEP;
  const serialContribution = Math.min(serialRaw, BLOCK_DEAL_SERIAL_CAP);
  if (serialRaw > BLOCK_DEAL_SERIAL_CAP) {
    notes.push(
      `${serialBuyers.length} serial buyer(s) × ${BLOCK_DEAL_SERIAL_STEP.toFixed(2)} = ${serialRaw.toFixed(2)} is capped at +${BLOCK_DEAL_SERIAL_CAP.toFixed(2)} for the serial-buyer leg`
    );
  }

  const premiums: number[] = [];
  for (const { premiumPct } of inWindow) {
    if (premiumPct !== null) premiums.push(premiumPct);
  }
  const premiumMedianPct = median(premiums);
  const usableCloses = premiums.length;
  if (sampleCount > 0 && usableCloses === 0) {
    notes.push(
      "no in-window deal pairs a valid price with a day close — the premium leg is impossible and the largest print's premium sign is unknowable"
    );
  } else if (usableCloses > 0 && usableCloses < sampleCount) {
    notes.push(
      `the premium median rests on ${usableCloses} of ${sampleCount} in-window deals — the other ${sampleCount - usableCloses} lack a usable price/close pair`
    );
  }
  let premiumContribution = 0;
  if (
    premiumMedianPct !== null &&
    Math.abs(premiumMedianPct) > BLOCK_DEAL_PREMIUM_BAND_PCT
  ) {
    premiumContribution =
      BLOCK_DEAL_PREMIUM_MAX *
      clamp(premiumMedianPct / BLOCK_DEAL_PREMIUM_SCALE_PCT, -1, 1);
  } else if (premiumMedianPct !== null) {
    notes.push(
      `the median premium ${signedPct(premiumMedianPct)} sits inside the ±${BLOCK_DEAL_PREMIUM_BAND_PCT}% neutral band — the premium leg contributes ${signedTilt(0)}`
    );
  }

  let selfCrosses = 0;
  let badValue = 0;
  let largestIdx = -1;
  for (let i = 0; i < inWindow.length; i++) {
    const b = normalizeName(inWindow[i].o.buyerName);
    const s = normalizeName(inWindow[i].o.sellerName);
    if (b === "") {
      continue;
    }
    if (b === s) {
      selfCrosses++;
      continue;
    }
    if (!isPositiveFinite(inWindow[i].o.valueCr)) {
      badValue++;
      continue;
    }
    if (
      largestIdx === -1 ||
      inWindow[i].o.valueCr > inWindow[largestIdx].o.valueCr
    ) {
      largestIdx = i;
    }
  }
  if (selfCrosses > 0) {
    notes.push(
      `${selfCrosses} in-window deal(s) are self-crosses (buyer = seller after normalisation) — excluded from the largest-deal leg`
    );
  }
  if (badValue > 0) {
    notes.push(
      `${badValue} in-window deal(s) have a missing or invalid ₹ value — excluded from the largest-deal leg`
    );
  }
  let largeContribution = 0;
  const largest = largestIdx >= 0 ? inWindow[largestIdx] : null;
  if (largest === null) {
    if (sampleCount > 0) {
      notes.push(
        "no in-window deal qualifies as the largest-deal print (needs a named buyer ≠ seller and a valid ₹ value) — the leg contributes 0.00"
      );
    }
  } else if (largest.premiumPct === null) {
    notes.push(
      `the largest in-window deal (${rupeeCr(largest.o.valueCr)}) has no usable day close — its premium sign is treated as neutral, not guessed`
    );
  } else {
    largeContribution =
      BLOCK_DEAL_LARGE_DEAL_WEIGHT * Math.sign(largest.premiumPct);
  }

  if (sampleCount === 1) {
    notes.push(
      "only 1 deal in the window — the premium median and the largest-deal leg are the same single print; treat the tilt as fragile"
    );
  } else if (sampleCount === 2) {
    notes.push("only 2 deals in the window — the evidence base is thin");
  }

  if (sampleCount === 0) {
    const bits: string[] = [];
    if (tooOld > 0) bits.push(`${tooOld} too old`);
    if (future > 0) bits.push(`${future} dated after the as-of date`);
    if (droppedDate > 0) bits.push(`${droppedDate} unparseable`);
    const breakdown = bits.length > 0 ? ` (${bits.join(", ")})` : "";
    const staleClause =
      staleNewestKey !== null && staleNewestMs !== null
        ? ` — the freshest deal on record is ${staleNewestKey}, ${Math.round(
            (asOfMs - staleNewestMs) / MS_PER_DAY
          )} days stale`
        : "";
    notes.push(
      `stale window: 0 deals inside ${cutoffKey} to ${asOfKey}${staleClause}`
    );
    const headline =
      obs.length === 0
        ? `no bulk/block deals were supplied at all, so the ${BLOCK_DEAL_WINDOW_DAYS}-day window ${cutoffKey} to ${asOfKey} is empty`
        : `0 of the ${obs.length} supplied deal(s) fall inside the ${BLOCK_DEAL_WINDOW_DAYS}-day window ${cutoffKey} to ${asOfKey}${breakdown}${staleClause}`;
    return {
      tilt: null,
      verdict: `ABSTAIN — ${headline}; an evidence tilt is withheld rather than invented from nothing.`,
      sampleCount: 0,
      serialBuyers: [],
      premiumMedianPct: null,
      notes,
    };
  }

  if (premiumMedianPct === null && serialBuyers.length === 0) {
    notes.push(
      `abstain: ${sampleCount} in-window deal(s) but none has a usable price/close pair and no buyer reaches ${BLOCK_DEAL_SERIAL_MIN_DEALS} deals — no honest leg to lean on`
    );
    return {
      tilt: null,
      verdict: `ABSTAIN — ${sampleCount} deal(s) sit in the ${BLOCK_DEAL_WINDOW_DAYS}-day window ${cutoffKey} to ${asOfKey}, but none pairs a valid price with a day close (no median premium, and the largest print's sign is unknowable) and no buyer reaches ${BLOCK_DEAL_SERIAL_MIN_DEALS} deals (no serial accumulation); with no usable leg the tilt is withheld, not zero-filled.`,
      sampleCount,
      serialBuyers: [],
      premiumMedianPct: null,
      notes,
    };
  }

  const sum = premiumContribution + serialContribution + largeContribution;
  if (!Number.isFinite(sum)) {
    notes.push(
      "internal guard: the leg sum was not a finite number — no tilt is emitted"
    );
    return {
      tilt: null,
      verdict:
        "ABSTAIN — internal guard: the leg sum was not a finite number (pathological numerics in the input); no block-deal tilt is emitted.",
      sampleCount,
      serialBuyers,
      premiumMedianPct,
      notes,
    };
  }
  const tilt = clamp(sum, -1, 1);

  const premiumSentence =
    premiumMedianPct === null
      ? `Premium leg: no deal pairs a valid price with a day close, so there is no median premium → ${signedTilt(0)}. `
      : Math.abs(premiumMedianPct) > BLOCK_DEAL_PREMIUM_BAND_PCT
        ? `Premium leg: median ${signedPct(premiumMedianPct)} vs the day close → ${signedTilt(premiumContribution)} (${usableCloses} of ${sampleCount} deals with a usable close). `
        : `Premium leg: median ${signedPct(premiumMedianPct)} vs the day close is inside the ±${BLOCK_DEAL_PREMIUM_BAND_PCT}% neutral band → ${signedTilt(0)} (${usableCloses} of ${sampleCount} deals with a usable close). `;

  const serialSentence =
    serialBuyers.length === 0
      ? `Serial-buyer leg: no buyer reaches ${BLOCK_DEAL_SERIAL_MIN_DEALS} deals in-window → ${signedTilt(0)}. `
      : `Serial-buyer leg: ${serialBuyers
          .map((n) => `${n} (${buyerCounts.get(n) ?? 0} deals)`)
          .join(", ")} → ${signedTilt(serialContribution)}${
          serialRaw > BLOCK_DEAL_SERIAL_CAP
            ? ` (capped: ${serialBuyers.length} × ${BLOCK_DEAL_SERIAL_STEP.toFixed(2)} = ${serialRaw.toFixed(2)})`
            : ""
        }. `;

  const largestSentence =
    largest === null
      ? `Largest-deal leg: no qualifying print (needs a named buyer ≠ seller with a valid ₹ value) → ${signedTilt(0)}. `
      : largest.premiumPct === null
        ? `Largest-deal leg: ${rupeeCr(largest.o.valueCr)} — ${normalizeName(
            largest.o.buyerName
          )} bought from ${normalizeName(largest.o.sellerName)} — has no usable day close, so its premium sign is neutral → ${signedTilt(0)}. `
        : `Largest-deal leg: ${rupeeCr(largest.o.valueCr)} — ${normalizeName(
            largest.o.buyerName
          )} bought from ${normalizeName(largest.o.sellerName)} at ${signedPct(
            largest.premiumPct
          )} vs the close → ${signedTilt(largeContribution)}. `;

  const verdict =
    `BLOCK-DEAL TILT ${signedTilt(tilt)} (${tiltWord(tilt)}) from ${sampleCount} deal(s) in the ${BLOCK_DEAL_WINDOW_DAYS}-day window ${cutoffKey} to ${asOfKey}. ` +
    premiumSentence +
    serialSentence +
    largestSentence +
    `Legs sum to ${signedTilt(sum)}, clamped to ${signedTilt(tilt)} on the -1.00 to +1.00 evidence scale.`;

  return {
    tilt,
    verdict,
    sampleCount,
    serialBuyers,
    premiumMedianPct,
    notes,
  };
}
