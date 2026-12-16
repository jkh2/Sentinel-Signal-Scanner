import assert from "node:assert/strict";
import { test } from "node:test";
import { foldBins, frameSignature, levelRow, ValleyFloor } from "./valley.ts";

test("a reused array with unchanged contents is the same measurement", () => {
  const bins = new Float32Array([-90, -88, -60, -91]);
  const first = frameSignature(bins);
  assert.equal(frameSignature(bins), first);
  bins[2] = -59;
  assert.notEqual(frameSignature(bins), first, "one bin changing makes it a new frame");
});

test("a moved peak is a new measurement even when the sum is the same", () => {
  assert.notEqual(
    frameSignature(new Float32Array([-60, -90])),
    frameSignature(new Float32Array([-90, -60])),
  );
});

test("fold keeps the strongest bin, so a narrow signal is never averaged away", () => {
  const bins = new Float32Array(1024).fill(-100);
  bins[517] = -40;
  const out = foldBins(bins, 512);
  assert.equal(out[258], -40);
  assert.equal(Math.max(...out), -40);
});

test("noise at the floor lies flat; a signal 38 dB up is full height", () => {
  const floor = new ValleyFloor();
  const row = new Float32Array(100).fill(-100);
  row[50] = -100 + 3 + 38;
  floor.observe(row);
  const out = new Uint8Array(100);
  levelRow(row, floor, out);
  assert.equal(out[10], 0);
  assert.equal(out[50], 255);
});
