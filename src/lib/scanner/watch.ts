import { isTelephoneHz } from "./phones.ts";
import { observationStep, type Observation } from "./observation.ts";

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
  // Bin i covers [i, i + 1) of the window; risingSpikes reports its center (i + 0.5). Floor, not round.
  const index = Math.floor(((hz - (centerHz - bandwidthHz / 2)) / bandwidthHz) * bins.length);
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

export type WatchState = {
  accepted: Observation | null;
  baseline: Float32Array | null;
  heldHz: number;
  pendingHz: number;
  pendingAt: number;
  pendingRise: number;
  quietSince: number;
};

export type WatchEvent = "ignore" | "stalled" | "candidate" | "rise" | "hold" | "release" | "quiet";

const STALL_MS = 2_000;
const CONFIRM_MS = 300;
const RELEASE_MS = 1_200;

export function emptyWatch(): WatchState {
  return {
    accepted: null,
    baseline: null,
    heldHz: 0,
    pendingHz: 0,
    pendingAt: 0,
    pendingRise: 0,
    quietSince: 0,
  };
}

function stillUp(bins: Float32Array, centerHz: number, bandwidthHz: number, hz: number, baseline: Float32Array | null, liftDb: number) {
  const nowDb = dbAt(bins, centerHz, bandwidthHz, hz);
  const floor = baseline ? dbAt(baseline, centerHz, bandwidthHz, hz) : nowDb;
  return nowDb >= floor + liftDb / 2;
}

/**
 * One decision per observation. A repeated seq is not a second key-up.
 * The baseline freezes while a rise is pending or held, and a hold lets go
 * only after the signal has stayed down for 1.2 seconds of receivedAt.
 * A logged rise waits until a later fresh frame, at least 300 ms on, still clears.
 */
export function watchSpectrum(
  state: WatchState,
  next: Observation,
  liftDb: number,
  nowMs: number,
): { state: WatchState; event: WatchEvent; hz: number; riseDb: number } {
  const step = observationStep(state.accepted, next);
  if (step.kind === "ignore") {
    if ((state.heldHz || state.pendingHz) && state.accepted && nowMs - state.accepted.receivedAt > STALL_MS) {
      return {
        state: { ...state, heldHz: 0, pendingHz: 0, pendingAt: 0, pendingRise: 0, quietSince: 0 },
        event: "stalled",
        hz: 0,
        riseDb: 0,
      };
    }
    return { state, event: "ignore", hz: state.heldHz, riseDb: 0 };
  }
  if (step.kind === "reset") {
    const found = risingSpikes(next.bins, null, next.centerHz, next.bandwidthHz, liftDb);
    return {
      state: { ...emptyWatch(), accepted: next, baseline: found.baseline },
      event: "quiet",
      hz: 0,
      riseDb: 0,
    };
  }
  // A gap longer than a stall breaks the chain of measurements: nothing pending
  // or held may be confirmed or carried across it, even if no poll saw the stall.
  if ((state.heldHz || state.pendingHz) && state.accepted && next.receivedAt - state.accepted.receivedAt > STALL_MS) {
    return {
      state: { ...state, accepted: next, heldHz: 0, pendingHz: 0, pendingAt: 0, pendingRise: 0, quietSince: 0 },
      event: "stalled",
      hz: 0,
      riseDb: 0,
    };
  }
  if (state.heldHz) {
    const hot = stillUp(next.bins, next.centerHz, next.bandwidthHz, state.heldHz, state.baseline, liftDb);
    if (hot) {
      return { state: { ...state, accepted: next, quietSince: 0 }, event: "hold", hz: state.heldHz, riseDb: 0 };
    }
    const quietSince = state.quietSince || next.receivedAt;
    if (next.receivedAt - quietSince >= RELEASE_MS) {
      return {
        state: { ...state, accepted: next, heldHz: 0, quietSince: 0 },
        event: "release",
        hz: 0,
        riseDb: 0,
      };
    }
    return { state: { ...state, accepted: next, quietSince }, event: "hold", hz: state.heldHz, riseDb: 0 };
  }
  if (state.pendingHz) {
    const still = stillUp(next.bins, next.centerHz, next.bandwidthHz, state.pendingHz, state.baseline, liftDb);
    if (!still) {
      return {
        state: { ...state, accepted: next, pendingHz: 0, pendingAt: 0, pendingRise: 0 },
        event: "quiet",
        hz: 0,
        riseDb: 0,
      };
    }
    if (next.receivedAt - state.pendingAt >= CONFIRM_MS) {
      const hz = state.pendingHz;
      const riseDb = state.pendingRise;
      return {
        state: { ...state, accepted: next, heldHz: hz, pendingHz: 0, pendingAt: 0, pendingRise: 0, quietSince: 0 },
        event: "rise",
        hz,
        riseDb,
      };
    }
    return { state: { ...state, accepted: next }, event: "candidate", hz: state.pendingHz, riseDb: 0 };
  }
  const found = risingSpikes(next.bins, state.baseline, next.centerHz, next.bandwidthHz, liftDb);
  const spike = found.spikes[0];
  if (!spike) {
    return { state: { ...state, accepted: next, baseline: found.baseline }, event: "quiet", hz: 0, riseDb: 0 };
  }
  return {
    state: {
      ...state,
      accepted: next,
      baseline: found.baseline,
      pendingHz: spike.hz,
      pendingAt: next.receivedAt,
      pendingRise: spike.rise,
    },
    event: "candidate",
    hz: spike.hz,
    riseDb: 0,
  };
}

/**
 * What the speaker should do after a watch event. Tune and unmute only when the
 * target changes; mute whenever nothing is pending or held, so a rejected
 * candidate goes quiet and a hold does not retune on every poll.
 */
export function earStep(tunedHz: number, event: WatchEvent, hz: number): { tune: boolean; mute: boolean; tunedHz: number } {
  if (event === "ignore") return { tune: false, mute: false, tunedHz };
  const live = (event === "candidate" || event === "rise" || event === "hold") && hz !== 0;
  if (!live) return { tune: false, mute: tunedHz !== 0, tunedHz: 0 };
  if (hz === tunedHz) return { tune: false, mute: false, tunedHz };
  return { tune: true, mute: false, tunedHz: hz };
}
