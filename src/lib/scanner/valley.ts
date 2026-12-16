/**
 * Helpers that turn a measured spectrum into rows for the 3D valley.
 * Pure functions, so they can be tested without a GPU.
 */

/** Fold any number of bins into `cols` columns, keeping the strongest bin in each column. */
export function foldBins(bins: Float32Array, cols: number): Float32Array {
  const out = new Float32Array(cols);
  const n = bins.length;
  for (let c = 0; c < cols; c++) {
    const start = Math.floor((c * n) / cols);
    const end = Math.max(start + 1, Math.floor(((c + 1) * n) / cols));
    let peak = Number.NEGATIVE_INFINITY;
    for (let i = start; i < end && i < n; i++) if (bins[i] > peak) peak = bins[i];
    out[c] = peak;
  }
  return out;
}

/**
 * Tracks the floor of the window: a slow average of the median bin, plus a small
 * margin so ordinary noise lies flat and only real energy rises.
 * Height in the valley is measured from here, so two receivers with different
 * scales still read the same way. The span is fixed, so a strong signal stays strong.
 */
export class ValleyFloor {
  floorDb: number | null = null;
  readonly spanDb: number;
  readonly marginDb: number;
  constructor(spanDb = 38, marginDb = 3) {
    this.spanDb = spanDb;
    this.marginDb = marginDb;
  }
  observe(row: Float32Array) {
    const finite = Array.from(row)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    if (!finite.length) return;
    const level = finite[Math.floor(finite.length * 0.5)] + this.marginDb;
    this.floorDb = this.floorDb === null ? level : this.floorDb * 0.95 + level * 0.05;
  }
}

/** Write 0..255 heights for one row: 0 at the floor, 255 at floor + span. */
export function levelRow(row: Float32Array, floor: ValleyFloor, out: Uint8Array) {
  const base = floor.floorDb ?? 0;
  for (let i = 0; i < out.length; i++) {
    const v = row[i];
    const t = Number.isFinite(v) ? (v - base) / floor.spanDb : 0;
    out[i] = Math.round(Math.max(0, Math.min(1, t)) * 255);
  }
}

/**
 * A cheap fingerprint of a frame's contents. Receivers may hand back the same
 * array object every time, so "is this new?" has to be asked of the values.
 * Two frames with identical contents are one measurement, not two.
 */
export function frameSignature(bins: Float32Array): number {
  let a = 0;
  let b = 0;
  for (let i = 0; i < bins.length; i++) {
    const v = Number.isFinite(bins[i]) ? bins[i] : 0;
    a += v;
    b += v * ((i % 97) + 1);
  }
  return a * 1.000_003 + b;
}
