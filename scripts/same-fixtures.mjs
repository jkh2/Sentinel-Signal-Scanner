// Test-only receiver inputs. No audio for an alert, no device or UI adapter.
import assert from "node:assert/strict";
import { test } from "node:test";

// A fixed, unrelated bit pattern. It contains no SAME preamble or message.
// Start at a known symbol boundary so this tests discrimination and timing
// separately from synchronization. Split blocks through symbols on purpose.
const bits = "0110111000010110110100010011101011001100010110111011000001100101";

export function symbolCases() {
  return [12000, 44100, 48000].map((sampleRate) => {
    const width = sampleRate * 0.00192;
    const pcm = Float32Array.from({ length: Math.ceil(bits.length * width) }, (_, i) => {
      const t = i / width;
      const symbol = Math.floor(t);
      // Exactly four cycles for mark and three for space in each 1.92 ms interval.
      const cycles = bits[symbol] === "1" ? 4 : 3;
      return 0.35 * Math.sin(0.63 + 2 * Math.PI * cycles * (t - symbol));
    });
    const chunks = [];
    for (let i = 0; i < pcm.length; i += 128) chunks.push(pcm.slice(i, i + 128));
    return {
      name: `symbol timing at ${sampleRate} Hz`,
      input: { source: "simulated", sampleRate, chunks },
      expected: bits,
    };
  });
}

// One group contains three distinct burst slots after demodulation and framing.
// A null slot is missing. The sender and clock are synthetic, never local time.
export function headerCases() {
  const now = "2024-02-29T12:01:00Z";
  const weekly = "ZCZC-WXR-RWT-008021+0015-0601200-TEST    -";
  const flood = "ZCZC-WXR-FFW-008003-008021+0130-0601200-TEST/NWS-";
  const other = "ZCZC-WXR-RWT-008003+0015-0601200-TEST    -";
  const expected = {
    originator: "WXR",
    event: "RWT",
    locations: ["008021"],
    sender: "TEST    ",
    issuedAt: "2024-02-29T12:00:00Z",
    expiresAt: "2024-02-29T12:15:00Z",
  };
  const repeat = (value) => [value, value, value];
  function group(name, slots, answer, at = now) {
    return { name, input: { source: "simulated", slots, now: at }, expected: answer };
  }
  const counties = Array.from({ length: 31 }, (_, i) => "008" + String(2 * i + 1).padStart(3, "0"));
  const maximum = weekly.replace("008021", counties.join("-"));
  const cases = [
    group("weekly test, three copies yield one result", repeat(weekly), expected),
    group("missing first copy", [null, weekly, weekly], expected),
    group("missing final copy", [weekly, weekly, null], expected),
    group("first and third agree despite a different county", [weekly, other, weekly], expected),
    group("the first county does not win a vote by default", [other, weekly, weekly], expected),
    group("flash flood warning, Alamosa and Conejos", [flood, null, flood], {
      ...expected,
      event: "FFW",
      locations: ["008003", "008021"],
      sender: "TEST/NWS",
      expiresAt: "2024-02-29T13:30:00Z",
    }),
    group("preserve the subdivision digit", repeat(weekly.replace("008021", "508021")), {
      ...expected,
      locations: ["508021"],
    }),
    group("31 locations", repeat(maximum), { ...expected, locations: counties }),
    group("32 locations", repeat(maximum.replace("+", "-008063+")), null),
    group("only one received", [null, weekly, null], null),
    group("all lost", repeat(null), null),
    group(
      "no matching pair despite a field-wise majority",
      [other, weekly.replace("0015", "0030"), weekly.replace("1200", "1201")],
      null,
    ),
    group("sender differences count", [weekly, weekly.replace("TEST", "DEMO"), null], null),
    group("end of message alone cannot start a warning", repeat("NNNN"), null),
    group("do not vote across an end marker", [weekly, "NNNN", weekly], null),
    group("exactly 15 minutes ahead", repeat(weekly), expected, "2024-02-29T11:45:00Z"),
    group("one second too far ahead", repeat(weekly), null, "2024-02-29T11:44:59Z"),
    group("last second before expiry", repeat(weekly), expected, "2024-02-29T12:14:59Z"),
    group("expired at the boundary", repeat(weekly), null, "2024-02-29T12:15:00Z"),
    group(
      "day 366 crosses into next UTC year",
      repeat(weekly.replace("0601200", "3662355")),
      {
        ...expected,
        issuedAt: "2024-12-31T23:55:00Z",
        expiresAt: "2025-01-01T00:10:00Z",
      },
      "2025-01-01T00:02:00Z",
    ),
    group(
      "day 001 just ahead across UTC midnight",
      repeat(weekly.replace("0601200", "0010002")),
      {
        ...expected,
        issuedAt: "2025-01-01T00:02:00Z",
        expiresAt: "2025-01-01T00:17:00Z",
      },
      "2024-12-31T23:59:00Z",
    ),
    group(
      "day 366 cannot roll into January in a common year",
      repeat(weekly.replace("0601200", "3660000")),
      null,
      "2026-01-01T00:01:00Z",
    ),
    group(
      "day zero cannot normalize to December",
      repeat(weekly.replace("0601200", "0001200")),
      null,
      "2024-12-31T12:01:00Z",
    ),
    group("six-hour NWR message", repeat(weekly.replace("0015", "0600")), {
      ...expected,
      expiresAt: "2024-02-29T18:00:00Z",
    }),
    group("beyond the NWR six-hour limit", repeat(weekly.replace("0015", "0630")), null),
    group("no final separator", repeat(weekly.slice(0, -1)), null),
    group(
      "hour 24 cannot normalize to tomorrow",
      repeat(weekly.replace("0601200", "0592400")),
      null,
      "2024-02-29T00:01:00Z",
    ),
  ];
  for (const [label, before, after] of [
    ["short location", "008021", "08021"],
    ["nondecimal location", "008021", "008O21"],
    ["bad start", "ZCZC", "ZCXC"],
    ["zero duration", "+0015", "+0000"],
    ["invalid quarter hour", "+0015", "+0020"],
    ["quarter hour past one hour", "+0015", "+0115"],
    ["invalid minute", "1200", "1160"],
    ["short sender", "TEST    ", "TEST"],
    ["trailing bytes", "TEST    -", "TEST    -X"],
  ]) {
    cases.push(group(label, repeat(weekly.replace(before, after)), null));
  }
  return cases;
}

// Run against one or both stages. Answers stay outside the decoder boundary.
// Each adapter must finish one independent input before returning.
export function registerSameTests({ decodeGroup, demodulateBits }) {
  if (!decodeGroup && !demodulateBits) throw new Error("Provide a SAME test adapter");
  for (const [candidate, fixtures] of [
    [decodeGroup, headerCases],
    [demodulateBits, symbolCases],
  ]) {
    if (!candidate) continue;
    for (const { name, input, expected } of fixtures()) {
      test("SIMULATED SAME — " + name, async () => {
        assert.deepEqual(await candidate(input), expected);
      });
    }
  }
}
