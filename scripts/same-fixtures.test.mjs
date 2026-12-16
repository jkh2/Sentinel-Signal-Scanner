// Independent, offline checks of the vectors. These small batch references
// have no acquisition, framing, live receiver, persistence or alert behavior.
import assert from "node:assert/strict";
import { test } from "node:test";
import { headerCases, registerSameTests, symbolCases } from "./same-fixtures.mjs";

// Compare energy at the nominal mark and space frequencies on a known clock.
// Keep absolute sample indices so rounding doesn't accumulate over the blocks.
function readBits({ chunks, sampleRate }) {
  const samples = chunks.flatMap((chunk) => Array.from(chunk));
  const boundary = (n) => Math.ceil((n * sampleRate * 192) / 100000);
  let bits = "";
  for (let n = 0; boundary(n + 1) <= samples.length; n++) {
    function energy(hz) {
      let x = 0;
      let y = 0;
      for (let i = boundary(n); i < boundary(n + 1); i++) {
        const angle = (2 * Math.PI * i * hz) / sampleRate;
        x += samples[i] * Math.cos(angle);
        y += samples[i] * Math.sin(angle);
      }
      return x * x + y * y;
    }
    bits += energy(2083.3) > energy(1562.5) ? "1" : "0";
  }
  return bits;
}

const header =
  /^ZCZC-([A-Z]{3})-([A-Z]{3})-(\d{6}(?:-\d{6}){0,30})\+(\d{4})-(\d{3})(\d{2})(\d{2})-([A-Z0-9/ ]{8})-$/;
const utc = (ms) => new Date(ms).toISOString().replace(".000Z", "Z");

// Limited to the NWR cases in this suite. Equality applies to entire header
// strings, before parsing. A date without a year can straddle New Year's Day.
function readGroup({ slots, now }) {
  const end = slots.indexOf("NNNN");
  const copies = slots.slice(0, end < 0 ? slots.length : end);
  const pair = copies.find((value, i) => value !== null && copies.indexOf(value) !== i);
  const fields = pair && header.exec(pair);
  if (!fields) return null;
  const [, originator, event, codes, duration, day, hh, mm, sender] = fields;
  if (!/^(00(15|30|45)|0[1-5](00|30)|0600)$/.test(duration)) return null;
  if (+day < 1 || +hh > 23 || +mm > 59) return null;
  const minutes = Number(duration.slice(0, 2)) * 60 + Number(duration.slice(2));
  const clock = Date.parse(now);
  const year = new Date(clock).getUTCFullYear();
  for (const y of [year - 1, year, year + 1]) {
    const start = Date.UTC(y, 0, +day, +hh, +mm);
    if (new Date(start).getUTCFullYear() !== y) continue;
    const expiry = start + minutes * 60_000;
    if (start > clock + 900_000 || expiry <= clock) continue;
    return {
      originator,
      event,
      locations: codes.split("-"),
      sender,
      issuedAt: utc(start),
      expiresAt: utc(expiry),
    };
  }
  return null;
}

registerSameTests({ decodeGroup: readGroup, demodulateBits: readBits });

test("fixtures stay simulated and supply independent inputs", () => {
  for (const make of [headerCases, symbolCases]) {
    const cases = make();
    assert.ok(cases.length);
    assert.equal(new Set(cases.map((c) => c.name)).size, cases.length);
    for (const { input } of cases) {
      assert.equal(input.source, "simulated");
      assert.ok(!("expected" in input));
      if (input.slots) assert.equal(input.slots.length, 3);
    }
  }
  const first = symbolCases()[0].input.chunks[0];
  first.fill(0);
  assert.notDeepEqual(first, symbolCases()[0].input.chunks[0]);
});

test("the symbol vectors carry neither a preamble nor an alert header", () => {
  for (const { input } of symbolCases()) {
    const decoded = readBits(input);
    assert.ok(decoded.length < 16 * 8);
    for (const byte of ["01000011", "11000010"]) {
      // ZCZC in either bit order. Z is unchanged by bit reversal.
      assert.ok(!decoded.includes(("01011010" + byte).repeat(2)));
    }
  }
});
