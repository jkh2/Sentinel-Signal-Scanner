import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createObservation,
  observationStep,
  SOURCE_LABELS,
  type Observation,
} from "./observation.ts";
import { simulateObservations } from "./observation-simulator.ts";

const frame = (overrides: Partial<Observation> = {}) =>
  createObservation({
    source: "usb",
    streamId: "one",
    seq: 0,
    acquiredAt: 0,
    receivedAt: 30,
    centerHz: 98_500_000,
    bandwidthHz: 1_024_000,
    gainDb: null,
    bins: Float32Array.of(-85, -60, -88),
    ...overrides,
  });

test("snapshot survives buffer reuse, preserves zero magnitude and omits unrelated fields", () => {
  const input = { ...frame(), bins: Float32Array.of(-Infinity, -54), extra: 1 };
  const captured = createObservation(input);
  input.bins.fill(-90);
  assert.deepEqual(captured.bins, Float32Array.of(-Infinity, -54));
  assert.ok(!("extra" in captured));
});

test("a fresh identical FFT advances even at coarse timestamp precision", () => {
  const first = frame();
  assert.deepEqual(observationStep(null, first), { kind: "reset", reason: "stream" });
  assert.deepEqual(observationStep(first, frame({ seq: 1 })), {
    kind: "advance",
    missing: 0,
    elapsedMs: 0,
    clock: "acquisition",
  });
});

test("repeated polling and late frames cannot extend a hold or undo a retune", () => {
  const current = frame({ seq: 4 });
  assert.deepEqual(observationStep(current, frame({ seq: 4, receivedAt: 3500 })), {
    kind: "ignore",
    reason: "duplicate",
  });
  assert.deepEqual(observationStep(current, frame({ seq: 2, centerHz: 100e6 })), {
    kind: "ignore",
    reason: "late",
  });
});

test("a new stream or source resets history even if seq starts over", () => {
  for (const next of [
    frame({ streamId: "two" }),
    frame({ source: "recording" }),
    frame({ source: "remote" }),
  ]) {
    assert.deepEqual(observationStep(frame({ seq: 10 }), next), {
      kind: "reset",
      reason: "stream",
    });
  }
  assert.equal(SOURCE_LABELS.recording, "RECORDING");
  assert.equal(SOURCE_LABELS.simulated, "SIMULATED");
});

test("center, span, bin count and fixed or automatic gain changes reseed the baseline", () => {
  for (const change of [
    { centerHz: 99e6 },
    { bandwidthHz: 512000 },
    { bins: Float32Array.of(-51, -62) },
  ]) {
    assert.deepEqual(observationStep(frame(), frame({ seq: 1, ...change })), {
      kind: "reset",
      reason: "window",
    });
  }
  assert.deepEqual(observationStep(frame(), frame({ seq: 1, gainDb: 0 })), {
    kind: "reset",
    reason: "gain",
  });
});

test("network jitter never changes an available acquisition interval", () => {
  const next = frame({ seq: 1, acquiredAt: 100, receivedAt: 480 });
  assert.deepEqual(observationStep(frame(), next), {
    kind: "advance",
    missing: 0,
    elapsedMs: 100,
    clock: "acquisition",
  });
  const firstRemote = frame({ source: "remote", acquiredAt: null });
  const nextRemote = frame({ ...next, source: "remote", acquiredAt: null });
  assert.deepEqual(observationStep(firstRemote, nextRemote), {
    kind: "advance",
    missing: 0,
    elapsedMs: 450,
    clock: "receipt",
  });
});

test("switching time basis or moving either clock backwards breaks continuity", () => {
  const current = frame({ acquiredAt: 10 });
  for (const next of [
    frame({ seq: 1 }),
    frame({ seq: 1, acquiredAt: null }),
    frame({ seq: 1, acquiredAt: 11, receivedAt: 29 }),
  ]) {
    assert.deepEqual(observationStep(current, next), { kind: "reset", reason: "clock" });
  }
});

test("the demo is deterministic, synthetic and distinguishes a burst, loss and a stall", () => {
  const frames = [...simulateObservations("fixture")];
  assert.deepEqual(frames, [...simulateObservations("fixture")]);
  assert.ok(frames.every((f) => f.source === "simulated"));
  assert.deepEqual(
    frames.map((f) => f.seq),
    [0, 1, 2, 5, 6, 7, 8],
  );
  assert.deepEqual(frames[0].bins, frames[1].bins);
  assert.notEqual(frames[0].bins, frames[1].bins);
  assert.deepEqual(
    frames.slice(0, 4).map((f) => f.bins[704] > -50),
    [false, false, true, false],
  );
  assert.deepEqual(observationStep(frames[2], frames[3]), {
    kind: "advance",
    missing: 2,
    elapsedMs: 300,
    clock: "acquisition",
  });
  assert.deepEqual(observationStep(frames[3], frames[4]), {
    kind: "advance",
    missing: 0,
    elapsedMs: 3000,
    clock: "acquisition",
  });
  assert.deepEqual(observationStep(frames[4], frames[5]), { kind: "reset", reason: "window" });
  assert.deepEqual(observationStep(frames[5], frames[6]), { kind: "reset", reason: "gain" });
});

test("malformed frames and impossible simulation steps fail at the boundary", () => {
  for (const change of [
    { seq: -1 },
    { seq: 1.2 },
    { seq: 2 ** 53 },
    { streamId: " " },
    { source: "unknown" as Observation["source"] },
    { receivedAt: NaN },
    { acquiredAt: -1 },
    { gainDb: Infinity },
    { centerHz: 0 },
    { bandwidthHz: -1 },
    { bins: new Float32Array() },
    { bins: Float32Array.of(NaN) },
    { bins: Float32Array.of(Infinity) },
  ]) {
    assert.throws(() => frame(change));
  }
  for (const step of [{ afterMs: -1 }, { afterMs: 1, dropped: -1 }, { afterMs: 0, dropped: 0.5 }]) {
    assert.throws(() => [...simulateObservations("test", [step])], RangeError);
  }
});
