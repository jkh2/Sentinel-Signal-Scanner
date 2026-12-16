/** Spectrum only. These labels describe origin, never connection health. */
export const SOURCE_LABELS = {
  usb: "LOCAL USB",
  remote: "REMOTE RECEIVER",
  simulated: "SIMULATED",
  recording: "RECORDING",
} as const;

export type ObservationSource = keyof typeof SOURCE_LABELS;

export type Observation = Readonly<{
  source: ObservationSource;
  /** New id for every open, reconnect or replay seek. Never a hardware serial. */
  streamId: string;
  /** Increases for each new spectrum in this stream, even with identical bins. */
  seq: number;
  /** Monotonic milliseconds on the producer clock, null when unavailable. */
  acquiredAt: number | null;
  /** Monotonic milliseconds on the consumer clock at first receipt. */
  receivedAt: number;
  centerHz: number;
  bandwidthHz: number;
  /** Known fixed setting only. null for automatic or unknown gain. */
  gainDb: number | null;
  /** Low to high frequency, receiver-relative dB. Treat as read-only after capture. */
  bins: Float32Array;
}>;

function checkTime(value: number) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError("Invalid observation time");
}

/** Snapshot a borrowed FFT buffer before the producer reuses it. */
export function createObservation(input: Observation): Observation {
  const { source, streamId, seq, acquiredAt, receivedAt, centerHz, bandwidthHz, gainDb, bins } =
    input;
  if (!Object.hasOwn(SOURCE_LABELS, source) || !streamId.trim()) {
    throw new TypeError("Missing observation origin");
  }
  if (!Number.isSafeInteger(seq) || seq < 0) throw new RangeError("Invalid sequence");
  checkTime(receivedAt);
  if (acquiredAt !== null) checkTime(acquiredAt);
  if (
    !Number.isFinite(centerHz) ||
    centerHz <= 0 ||
    !Number.isFinite(bandwidthHz) ||
    bandwidthHz <= 0
  ) {
    throw new RangeError("Invalid frequency window");
  }
  if (gainDb !== null && !Number.isFinite(gainDb)) throw new RangeError("Invalid gain");
  if (!(bins instanceof Float32Array) || !bins.length) throw new TypeError("Missing spectrum");
  const snapshot = new Float32Array(bins);
  // The USB FFT can return -Infinity for zero magnitude. Preserve it, never invent a floor.
  for (const db of snapshot) {
    if (Number.isNaN(db) || db === Infinity) throw new RangeError("Invalid spectrum bin");
  }
  return {
    source,
    streamId,
    seq,
    acquiredAt,
    receivedAt,
    centerHz,
    bandwidthHz,
    gainDb,
    bins: snapshot,
  };
}

export type ObservationStep =
  | { kind: "reset"; reason: "stream" | "window" | "gain" | "clock" }
  | { kind: "ignore"; reason: "duplicate" | "late" }
  | { kind: "advance"; missing: number; elapsedMs: number; clock: "acquisition" | "receipt" };

/**
 * Compare against the last accepted frame. Never advance the cursor on ignore.
 * Reset means seed a fresh baseline with next. No rise is implied by a reset.
 */
export function observationStep(previous: Observation | null, next: Observation): ObservationStep {
  if (!previous || next.source !== previous.source || next.streamId !== previous.streamId) {
    return { kind: "reset", reason: "stream" };
  }
  if (next.seq === previous.seq) return { kind: "ignore", reason: "duplicate" };
  if (next.seq < previous.seq) return { kind: "ignore", reason: "late" };
  if (
    next.centerHz !== previous.centerHz ||
    next.bandwidthHz !== previous.bandwidthHz ||
    next.bins.length !== previous.bins.length
  ) {
    return { kind: "reset", reason: "window" };
  }
  if (next.gainDb !== previous.gainDb) return { kind: "reset", reason: "gain" };

  const missing = next.seq - previous.seq - 1;
  const receiptDelta = next.receivedAt - previous.receivedAt;
  if (receiptDelta < 0) return { kind: "reset", reason: "clock" };
  if (next.acquiredAt === null && previous.acquiredAt === null) {
    return { kind: "advance", missing, elapsedMs: receiptDelta, clock: "receipt" };
  }
  if (
    next.acquiredAt === null ||
    previous.acquiredAt === null ||
    next.acquiredAt < previous.acquiredAt
  ) {
    return { kind: "reset", reason: "clock" };
  }
  return {
    kind: "advance",
    missing,
    elapsedMs: next.acquiredAt - previous.acquiredAt,
    clock: "acquisition",
  };
}
