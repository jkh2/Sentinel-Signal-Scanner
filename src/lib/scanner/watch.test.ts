import assert from "node:assert/strict";
import { test } from "node:test";
import { createObservation, type Observation } from "./observation.ts";
import { watchSpectrum, type WatchState } from "./watch.ts";

const quiet = () => new Float32Array(64).fill(-100);

function obs(seq: number, bins: Float32Array, receivedAt = seq * 100): Observation {
  return createObservation({
    source: "usb",
    streamId: "stick",
    seq,
    acquiredAt: null,
    receivedAt,
    centerHz: 162_475_000,
    bandwidthHz: 1_024_000,
    gainDb: null,
    bins,
  });
}

test("the first picture only learns the floor", () => {
  const state: WatchState = { accepted: null, baseline: null, heldHz: 0 };
  const result = watchSpectrum(state, obs(0, quiet()), 8, 0);
  assert.equal(result.event, "quiet");
  assert.equal(result.state.heldHz, 0);
});

test("one rise is logged once, and the same shape on a new seq does not log again", () => {
  const learned = watchSpectrum({ accepted: null, baseline: null, heldHz: 0 }, obs(0, quiet()), 8, 0);
  const peaked = quiet();
  peaked[20] = 30;
  const rise = watchSpectrum(learned.state, obs(1, peaked), 8, 100);
  assert.equal(rise.event, "rise");
  const again = watchSpectrum(rise.state, obs(2, peaked), 8, 200);
  assert.equal(again.event, "hold");
  assert.equal(again.state.heldHz, rise.state.heldHz);
});

test("reading the same observation again cannot double-count, and a stall lets go", () => {
  const learned = watchSpectrum({ accepted: null, baseline: null, heldHz: 0 }, obs(0, quiet()), 8, 0);
  const peaked = quiet();
  peaked[20] = 30;
  const rise = watchSpectrum(learned.state, obs(1, peaked, 100), 8, 100);
  const cached = watchSpectrum(rise.state, rise.state.accepted as Observation, 8, 150);
  assert.equal(cached.event, "ignore");
  assert.equal(cached.state.heldHz, rise.state.heldHz);
  const stalled = watchSpectrum(cached.state, cached.state.accepted as Observation, 8, 100 + 2_001);
  assert.equal(stalled.event, "stalled");
  assert.equal(stalled.state.heldHz, 0);
});

test("a retune drops the hold instead of carrying the old rise across", () => {
  const learned = watchSpectrum({ accepted: null, baseline: null, heldHz: 0 }, obs(0, quiet()), 8, 0);
  const peaked = quiet();
  peaked[20] = 30;
  const rise = watchSpectrum(learned.state, obs(1, peaked), 8, 100);
  const moved = createObservation({
    ...(rise.state.accepted as Observation),
    seq: 2,
    receivedAt: 200,
    centerHz: 146_520_000,
    bins: quiet(),
  });
  const next = watchSpectrum(rise.state, moved, 8, 200);
  assert.notEqual(next.event, "rise");
  assert.equal(next.state.heldHz, 0);
});
