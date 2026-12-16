import assert from "node:assert/strict";
import { test } from "node:test";
import { tally } from "./tally.ts";

const now = 1_000_000_000;
const hit = (agoMs: number, hz: number, name = "Unlisted") => ({
  t: now - agoMs,
  hz,
  db: -60,
  name,
  where: "test",
});

test("counts key-ups and channels in the last 15 minutes, not people", () => {
  const t = tally(
    [
      hit(1_000, 146_520_000),
      hit(2_000, 146_521_000),
      hit(70_000, 446_000_000),
      hit(16 * 60_000, 162_475_000),
    ],
    now,
  );
  assert.equal(t.keyups15, 3);
  assert.equal(t.channels15, 2, "146.520 and 146.521 share one 5 kHz channel");
  assert.equal(t.activeNow, 1, "only 146.520 keyed up in the last minute");
});

test("recent list is newest first and drops anything older than five minutes", () => {
  const t = tally(
    [
      hit(240_000, 446_000_000, "446.000 calling"),
      hit(5_000, 146_520_000, "2 m calling"),
      hit(400_000, 162_475_000),
    ],
    now,
  );
  assert.deepEqual(
    t.recent.map((c) => c.name),
    ["2 m calling", "446.000 calling"],
  );
});

test("empty log is all zeros", () => {
  assert.deepEqual(tally([], now), { activeNow: 0, keyups15: 0, channels15: 0, recent: [] });
});

test("the same frequency on two receivers is two channels, each keeping its own place", () => {
  const now = 1_000_000;
  const hits = [
    { t: now - 10_000, hz: 146_940_000, db: 20, name: "Repeater", where: "This antenna" },
    { t: now - 5_000, hz: 146_940_000, db: 25, name: "Repeater", where: "DB0SLF" },
  ];
  const result = tally(hits, now);
  assert.equal(result.activeNow, 2);
  assert.equal(result.channels15, 2);
  assert.equal(result.recent.length, 2);
  const mine = result.recent.find((c) => c.where === "This antenna");
  assert.ok(mine, "James's antenna lost its own row");
  assert.equal(mine.count, 1);
});
