import assert from "node:assert/strict";
import { test } from "node:test";
import { connectChain, detectOs } from "./connect.ts";

test("detects the hosts the driver notes care about", () => {
  assert.equal(detectOs("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140"), "windows");
  assert.equal(detectOs("Mozilla/5.0 (X11; Linux x86_64) Chrome/140"), "linux");
  assert.equal(detectOs("Mozilla/5.0 (Linux; Android 15) Chrome/140"), "android");
  assert.equal(detectOs("Mozilla/5.0 (X11; CrOS x86_64 16000) Chrome/140"), "chromeos");
  assert.equal(detectOs("Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) Chrome/140"), "mac");
});

const base = { hasWebUsb: true, secure: true, deviceOpen: true, sinceFreshMs: 200, spreadDb: 20 };

test("all ok only when every piece of evidence is present", () => {
  assert.deepEqual(
    connectChain(base).map((s) => s.state),
    ["ok", "ok", "ok", "ok", "ok"],
  );
});

test("a later step never shows ok when an earlier one failed", () => {
  const steps = connectChain({ ...base, deviceOpen: false });
  assert.deepEqual(
    steps.map((s) => s.state),
    ["ok", "waiting", "blocked", "blocked", "blocked"],
  );
});

test("a stalled stick is caught at Samples even if the old frame had shape", () => {
  const steps = connectChain({ ...base, sinceFreshMs: 5000 });
  assert.deepEqual(
    steps.map((s) => s.state),
    ["ok", "ok", "waiting", "blocked", "blocked"],
  );
});

test("no WebUSB is the first thing said", () => {
  const steps = connectChain({ ...base, hasWebUsb: false });
  assert.equal(steps[0].state, "waiting");
  assert.match(steps[0].detail, /Chrome or Edge/);
});
