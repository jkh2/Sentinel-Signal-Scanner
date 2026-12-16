import assert from "node:assert/strict";
import { test } from "node:test";
import { observationStep } from "./observation.ts";
import { USB_FFT, onRemoteFft, onUsbSamples, openUsbFeed, retuneUsbFeed } from "./feeds.ts";

const quiet = () => new Float32Array(32).fill(-100);

test("a cached USB read does not advance seq, and a full new window does", () => {
  let feed = openUsbFeed("usb-1", 162_475_000);
  const bins = quiet();
  const early = onUsbSamples(feed, USB_FFT - 1, feed.tunedHz, bins, 10);
  assert.equal(early.observation, null);
  assert.equal(early.feed.seq, 0);
  feed = early.feed;
  const ready = onUsbSamples(feed, 1, feed.tunedHz, bins, 20);
  assert.equal(ready.observation?.seq, 0);
  assert.equal(ready.observation?.acquiredAt, null);
  assert.equal(ready.observation?.source, "usb");
  bins.fill(-40);
  assert.equal(ready.observation?.bins[0], -100);
  const again = onUsbSamples(ready.feed, 0, ready.feed.tunedHz, quiet(), 30);
  assert.equal(again.observation, null);
  assert.equal(again.feed.seq, 1);
});

test("samples from the previous tuning are dropped after a retune", () => {
  const feed = retuneUsbFeed(openUsbFeed("usb-1", 146_520_000), 162_475_000);
  const stale = onUsbSamples(feed, USB_FFT, 146_520_000, quiet(), 10);
  assert.equal(stale.observation, null);
  assert.equal(stale.feed.pending, 0);
  const fresh = onUsbSamples(stale.feed, USB_FFT, 162_475_000, quiet(), 20);
  assert.equal(fresh.observation?.centerHz, 162_475_000);
  assert.equal(fresh.observation?.seq, 0);
});

test("each remote FFT advances, including one whose bins did not change", () => {
  const bins = quiet();
  const first = onRemoteFft({ streamId: "remote-1", seq: 0 }, { bins, centerHz: 162.475e6, bandwidthHz: 1e6, receivedAt: 5 });
  const second = onRemoteFft(first.feed, { bins, centerHz: 162.475e6, bandwidthHz: 1e6, receivedAt: 15 });
  assert.ok(first.observation && second.observation);
  assert.deepEqual(observationStep(first.observation, second.observation), {
    kind: "advance",
    missing: 0,
    elapsedMs: 10,
    clock: "receipt",
  });
  assert.equal(second.observation?.acquiredAt, null);
});

test("a remote FFT before the window is known does not consume a sequence number", () => {
  const feed = { streamId: "remote-1", seq: 0 };
  const skipped = onRemoteFft(feed, { bins: quiet(), centerHz: 0, bandwidthHz: 0, receivedAt: 1 });
  assert.equal(skipped.observation, null);
  assert.equal(skipped.feed.seq, 0);
});
