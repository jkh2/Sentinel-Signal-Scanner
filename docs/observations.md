# Spectrum observations

This contract is for the receiver adapters and the two displays. It adds no live receiver, storage, or alert behavior.

## Produce one snapshot per new spectrum

Call `createObservation` in `src/lib/scanner/observation.ts` before reusing the input buffer. It copies the bins. The snapshot is shared, so consumers must copy it again before writing to the bins or transferring their buffer to a worker.

- Use a new opaque `streamId` for every open, reconnect, station change or replay seek. Detach old callbacks. Keep `seq` increasing across retunes within a stream. Increment it on production of a fresh FFT, even when the bins are identical. A poll, animation frame or stale read cannot advance it.
- On USB, the current spectrum getter can return a cached FFT. Track new sample blocks before publishing, and use the block's actual frequency. After a retune, wait for a complete window from that tuning. For OpenWebRX, count decoded FFT messages. A local counter cannot reveal losses upstream.
- `acquiredAt` is monotonic producer time in milliseconds, or `null` if unavailable. `receivedAt` is monotonic consumer time in milliseconds on first delivery. Never subtract across clocks. For a dated journal, store a separate wall-clock anchor per stream.
- Bins run from low to high across the full sampled span. Keep receiver-relative dB and preserve negative infinity for zero magnitude. Exclude nonfinite samples from baseline arithmetic. Use `gainDb: null` when gain is automatic or unknown. A matched gain setting alone does not calibrate two receivers.
- Show `SOURCE_LABELS[frame.source]` in both views, separately from freshness. Replay uses `recording` even for an old USB capture. Keep simulated and recorded input out of live activity, alerts and automations. Remote observations describe the remote antenna. Keep audio, IQ, transcripts and device identifiers out of these frames.

## Consume each accepted frame once

Compare with `observationStep(lastAccepted, incoming)` before combining rows.

| Result    | Consumer action                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------- |
| `ignore`  | Keep the previous cursor and last receipt time.                                                                           |
| `reset`   | Seed a new baseline, discard incompatible history and clear rise markers. Accept the new frame.                           |
| `advance` | Accept the frame. Inspect both `missing` (sequence loss) and `elapsedMs` (time between observations on the stated clock). |

While a feed is stalled, use the consumer clock against the last accepted receipt to mark unavailable time. A gap means unknown coverage. Never fill it with zeros or repeated peaks. A three-second stall can have zero missing sequence numbers. Merge only fresh spectra within a display slot. Pre-merge samples are the inputs for timing and duty cycle.

## Reproduce without hardware

Run `node --experimental-strip-types --test src/lib/scanner/observation.test.ts` from the project root.

Iterate `simulateObservations("demo-1")` from `src/lib/scanner/observation-simulator.ts` using its virtual timestamps. The generator runs synchronously, without network or wall-clock waits. The default sequence produces a steady peak, an identical fresh frame, one burst, two dropped spectra, a three-second pause, a retune and a gain change. Pass custom steps as the second argument. Start each run with a new stream ID.
