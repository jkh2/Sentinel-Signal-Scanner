import { createObservation, type Observation } from "./observation.ts";

export type SimulationStep = {
  /** Virtual milliseconds since the previous frame. A stall emits nothing. */
  afterMs: number;
  /** Spectra produced but lost before this frame arrived. */
  dropped?: number;
  /** These settings persist until changed. */
  centerHz?: number;
  bandwidthHz?: number;
  gainDb?: number;
  /** Additional peak for this frame only. */
  burst?: boolean;
};

/** A repeatable display fixture. It cannot tune a receiver or play audio. */
export const DEMO_STEPS: readonly SimulationStep[] = [
  { afterMs: 0 },
  { afterMs: 100 }, // fresh, byte-identical
  { afterMs: 100, burst: true },
  { afterMs: 300, dropped: 2 },
  { afterMs: 3000 }, // silence from the producer, no invented frames
  { afterMs: 100, centerHz: 99_500_000 },
  { afterMs: 100, gainDb: 12 },
];

export function* simulateObservations(
  streamId: string,
  steps: Iterable<SimulationStep> = DEMO_STEPS,
): Generator<Observation> {
  let seq = -1;
  let time = 0;
  let centerHz = 98_500_000;
  let bandwidthHz = 1_024_000;
  let gainDb = 0;
  // Deliberately reuse a single buffer, like the browser's USB path.
  const bins = new Float32Array(1024);
  for (const step of steps) {
    const { afterMs, dropped = 0 } = step;
    if (!Number.isFinite(afterMs) || afterMs < 0 || !Number.isSafeInteger(dropped) || dropped < 0) {
      throw new RangeError("Invalid simulation timing");
    }
    time += afterMs;
    seq += 1 + dropped;
    centerHz = step.centerHz ?? centerHz;
    bandwidthHz = step.bandwidthHz ?? bandwidthHz;
    gainDb = step.gainDb ?? gainDb;
    for (let i = 0; i < bins.length; i++) {
      bins[i] = -96 + ((i * 37) % 7) + gainDb;
    }
    bins[320] = -55 + gainDb;
    if (step.burst) bins[704] = -41 + gainDb;
    yield createObservation({
      source: "simulated",
      streamId,
      seq,
      acquiredAt: time,
      receivedAt: time,
      centerHz,
      bandwidthHz,
      gainDb,
      bins,
    });
  }
}
