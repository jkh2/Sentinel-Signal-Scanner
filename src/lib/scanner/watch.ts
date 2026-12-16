import { isTelephoneHz } from "@/lib/scanner/phones";

export type Spike = { hz: number; db: number; rise: number; index: number };

/**
 * Fingerprint of a frame's contents. The USB ear reuses one array, so a new
 * object is not a new measurement. Same formula as valley.ts frameSignature.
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
const LOW_HZ = 25_000_000;
const HIGH_HZ = 1_750_000_000;

/** Slow baseline, then peaks that rose out of it. A steady carrier is not a key-up. */
export function risingSpikes(
  bins: Float32Array,
  baseline: Float32Array | null,
  centerHz: number,
  bandwidthHz: number,
  liftDb: number,
): { baseline: Float32Array; spikes: Spike[] } {
  const next = baseline && baseline.length === bins.length ? baseline : Float32Array.from(bins);
  const spikes: Spike[] = [];
  if (bandwidthHz <= 0 || bins.length < 16) {
    return { baseline: next, spikes };
  }
  const binHz = bandwidthHz / bins.length;
  const gap = Math.max(2, Math.round(12_500 / binHz));
  for (let i = 1; i < bins.length - 1; i++) {
    if (bins[i] < bins[i - 1] || bins[i] < bins[i + 1]) continue;
    const rise = bins[i] - next[i];
    if (rise < liftDb) continue;
    const hz = Math.round(centerHz - bandwidthHz / 2 + (i + 0.5) * binHz);
    if (hz < LOW_HZ || hz > HIGH_HZ || isTelephoneHz(hz)) continue;
    spikes.push({ hz, db: bins[i], rise, index: i });
  }
  spikes.sort((a, b) => b.rise - a.rise);
  const kept: Spike[] = [];
  for (const spike of spikes) {
    if (kept.some((item) => Math.abs(item.index - spike.index) < gap)) continue;
    kept.push(spike);
    if (kept.length >= 6) break;
  }
  for (let i = 0; i < bins.length; i++) next[i] = next[i] * 0.97 + bins[i] * 0.03;
  return { baseline: next, spikes: kept };
}

export function dbAt(bins: Float32Array, centerHz: number, bandwidthHz: number, hz: number) {
  if (!bins.length || bandwidthHz <= 0) return Number.NEGATIVE_INFINITY;
  const index = Math.round(((hz - (centerHz - bandwidthHz / 2)) / bandwidthHz) * bins.length);
  const clamped = Math.max(0, Math.min(bins.length - 1, index));
  return bins[clamped];
}

/** How far the tuned center stands above the rest of the window. */
export function centerLift(bins: Float32Array, halfBins = 6) {
  if (bins.length < halfBins * 4) return Number.NEGATIVE_INFINITY;
  const mid = bins.length >> 1;
  let peak = Number.NEGATIVE_INFINITY;
  for (let i = mid - halfBins; i <= mid + halfBins; i++) peak = Math.max(peak, bins[i]);
  const sorted = Array.from(bins).sort((a, b) => a - b);
  const median = sorted[sorted.length >> 1];
  return peak - median;
}
