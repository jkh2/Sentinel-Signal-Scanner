import assert from "node:assert/strict";
import { test } from "node:test";
import { createObservation, type Observation } from "./observation.ts";
import { dbAt, earStep, emptyWatch, risingSpikes, watchSpectrum, type WatchState } from "./watch.ts";

const quiet = () => new Float32Array(64).fill(-100);

function peak() {
  const bins = quiet();
  bins[19] = 24;
  bins[20] = 30;
  bins[21] = 24;
  return bins;
}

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
  const result = watchSpectrum(emptyWatch(), obs(0, quiet()), 8, 0);
  assert.equal(result.event, "quiet");
  assert.equal(result.state.heldHz, 0);
});

test("one rise is logged once, and the same shape on a new seq does not log again", () => {
  const learned = watchSpectrum(emptyWatch(), obs(0, quiet(), 0), 8, 0);
  const peaked = peak();
  const candidate = watchSpectrum(learned.state, obs(1, peaked, 100), 8, 100);
  assert.equal(candidate.event, "candidate");
  const rise = watchSpectrum(candidate.state, obs(2, peaked, 400), 8, 400);
  assert.equal(rise.event, "rise");
  assert.ok(rise.riseDb > 8);
  const again = watchSpectrum(rise.state, obs(3, peaked, 500), 8, 500);
  assert.equal(again.event, "hold");
  assert.equal(again.state.heldHz, rise.state.heldHz);
});

test("reading the same observation again cannot double-count, and a stall lets go", () => {
  const learned = watchSpectrum(emptyWatch(), obs(0, quiet(), 0), 8, 0);
  const peaked = peak();
  const candidate = watchSpectrum(learned.state, obs(1, peaked, 100), 8, 100);
  const rise = watchSpectrum(candidate.state, obs(2, peaked, 400), 8, 400);
  assert.equal(rise.event, "rise");
  const cached = watchSpectrum(rise.state, rise.state.accepted as Observation, 8, 450);
  assert.equal(cached.event, "ignore");
  assert.equal(cached.state.heldHz, rise.state.heldHz);
  const stalled = watchSpectrum(cached.state, cached.state.accepted as Observation, 8, 400 + 2_001);
  assert.equal(stalled.event, "stalled");
  assert.equal(stalled.state.heldHz, 0);
});

test("a retune drops the hold instead of carrying the old rise across", () => {
  const learned = watchSpectrum(emptyWatch(), obs(0, quiet(), 0), 8, 0);
  const peaked = peak();
  const candidate = watchSpectrum(learned.state, obs(1, peaked, 100), 8, 100);
  const rise = watchSpectrum(candidate.state, obs(2, peaked, 400), 8, 400);
  assert.equal(rise.event, "rise");
  const moved = createObservation({
    ...(rise.state.accepted as Observation),
    seq: 3,
    receivedAt: 500,
    centerHz: 146_520_000,
    bins: quiet(),
  });
  const next = watchSpectrum(rise.state, moved, 8, 500);
  assert.notEqual(next.event, "rise");
  assert.equal(next.state.heldHz, 0);
});

const N = 1024;
const CENTER = 146_000_000;
const BW = 1_024_000;
const LIFT = 10;
const sigBin = 700;

function frame(sigDb: number | null) {
  const bins = new Float32Array(N).fill(-100);
  if (sigDb !== null) {
    bins[sigBin] = sigDb;
    bins[sigBin - 1] = sigDb - 6;
    bins[sigBin + 1] = sigDb - 6;
  }
  return bins;
}

function run(levels: (number | null)[], fps: number) {
  let state: WatchState = emptyWatch();
  const events: { event: "rise" | "release"; t: number; riseDb: number }[] = [];
  levels.forEach((level, seq) => {
    const t = (seq * 1000) / fps;
    const observation = createObservation({
      source: "remote",
      streamId: "s",
      seq,
      acquiredAt: null,
      receivedAt: t,
      centerHz: CENTER,
      bandwidthHz: BW,
      gainDb: null,
      bins: frame(level),
    });
    const result = watchSpectrum(state, observation, LIFT, t);
    state = result.state;
    if (result.event === "rise" || result.event === "release") {
      events.push({ event: result.event, t, riseDb: result.riseDb });
    }
  });
  return events;
}

const quietFrames = (n: number) => Array<number | null>(n).fill(null);

test("a steady 8 second key-up is one rise and is not muted while it is still up", () => {
  const events = run([...quietFrames(20), ...Array<number | null>(80).fill(-75), ...quietFrames(20)], 10);
  const rises = events.filter((item) => item.event === "rise");
  const releases = events.filter((item) => item.event === "release");
  assert.equal(rises.length, 1);
  assert.equal(rises[0].t, 2_300);
  assert.equal(rises[0].riseDb, 25);
  assert.equal(releases.length, 1);
  assert.equal(releases[0].t, 11_200);
});

test("voice with short pauses is one key-up, not one per syllable", () => {
  const voice: (number | null)[] = [];
  for (let second = 0; second < 6; second++) voice.push(...Array<number | null>(7).fill(-75), ...Array<number | null>(3).fill(null));
  const events = run([...quietFrames(20), ...voice, ...quietFrames(20)], 10);
  const rises = events.filter((item) => item.event === "rise");
  assert.equal(rises.length, 1);
  assert.equal(rises[0].riseDb, 25);
  assert.deepEqual(
    events.filter((item) => item.event === "release").map((item) => item.t),
    [8_900],
  );
});

test("a one-frame blip is not logged", () => {
  const events = run([...quietFrames(20), -75, ...quietFrames(20)], 10);
  assert.deepEqual(events, []);
});

test("dbAt reads the same bin risingSpikes reported", () => {
  const center = 146_000_000;
  const width = 1_024_000;
  for (const i of [1, 20, 500, 1022]) {
    const bins = new Float32Array(1024).fill(-100);
    bins[i] = -40;
    const base = new Float32Array(1024).fill(-100);
    const spike = risingSpikes(bins, base, center, width, 10).spikes[0];
    assert.equal(spike.index, i);
    assert.equal(dbAt(bins, center, width, spike.hz), -40, `bin ${i}`);
  }
});

test("a one-bin signal stays held while it is up", () => {
  const narrow = () => {
    const bins = quiet();
    bins[20] = 30;
    return bins;
  };
  let state: WatchState = emptyWatch();
  let t = 0;
  for (let seq = 0; seq < 5; seq++) state = watchSpectrum(state, obs(seq, quiet(), (t += 100)), 10, t).state;
  const events: string[] = [];
  for (let seq = 5; seq < 45; seq++) {
    const result = watchSpectrum(state, obs(seq, narrow(), (t += 100)), 10, t);
    state = result.state;
    events.push(result.event);
  }
  assert.ok(events.includes("rise"));
  assert.ok(!events.includes("release"), "released while the carrier was still up");
});

test("a stall drops a pending candidate, so a frame ten seconds later cannot confirm it", () => {
  let state: WatchState = emptyWatch();
  for (let seq = 0; seq < 5; seq++) state = watchSpectrum(state, obs(seq, quiet(), seq * 100), 10, seq * 100).state;
  let result = watchSpectrum(state, obs(5, peak(), 600), 10, 600);
  assert.equal(result.event, "candidate");
  state = result.state;
  const seen: string[] = [];
  for (const now of [1_000, 2_200, 5_000, 10_000]) {
    result = watchSpectrum(state, obs(5, peak(), 600), 10, now);
    state = result.state;
    seen.push(result.event);
  }
  assert.ok(seen.includes("stalled"));
  result = watchSpectrum(state, obs(6, peak(), 10_600), 10, 10_600);
  assert.notEqual(result.event, "rise");
});

test("no candidate is confirmed across a long gap even when nothing polled during it", () => {
  let state: WatchState = emptyWatch();
  for (let seq = 0; seq < 5; seq++) state = watchSpectrum(state, obs(seq, quiet(), seq * 100), 10, seq * 100).state;
  state = watchSpectrum(state, obs(5, peak(), 600), 10, 600).state;
  const result = watchSpectrum(state, obs(6, peak(), 10_600), 10, 10_600);
  assert.notEqual(result.event, "rise");
});

test("the ear tunes once per target, stays put through a hold, and mutes when a candidate is rejected", () => {
  let tuned = 0;
  const steps: string[] = [];
  for (const [event, hz] of [
    ["candidate", 146_940_000],
    ["quiet", 0],
    ["candidate", 146_940_000],
    ["rise", 146_940_000],
    ["hold", 146_940_000],
    ["ignore", 146_940_000],
    ["hold", 146_940_000],
    ["release", 0],
  ] as const) {
    const step = earStep(tuned, event, hz);
    tuned = step.tunedHz;
    steps.push(step.tune ? "tune" : step.mute ? "mute" : "-");
  }
  assert.deepEqual(steps, ["tune", "mute", "tune", "-", "-", "-", "-", "mute"]);
});
