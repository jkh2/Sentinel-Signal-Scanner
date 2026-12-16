# Testing NOAA Weather Radio SAME reception

Run `node --test scripts/same-fixtures.test.mjs` from the repository root. This runs **fixture checks** against small, independent reference readers. Passing these checks alone says nothing about reception on a physical stick.

## Plug in a receiver implementation

Create a separate Node test alongside the fixture checks. Import your own adapters and register either stage, or both.

```js
import { registerSameTests } from "./same-fixtures.mjs";
import { decodeGroup, demodulateBits } from "./your-receiver-test-adapter.mjs";

registerSameTests({ decodeGroup, demodulateBits });
```

For TypeScript imports, use `node --experimental-strip-types --test` with the adapter test path. Each adapter takes one input, starts fresh, and can return a value or a promise. The runner retains the expected answer. Keep these imports in tests only.

### Header decisions

`decodeGroup({ source, slots, now })` receives three distinct burst slots from one simulated reception after framing. Each slot holds a header string, an end marker, or `null` for a lost burst. A second poll of the same burst cannot fill another slot. Use the supplied ISO UTC clock.

Return `null` if the group produces no accepted header. Otherwise project the one decoded result to these fields. Preserve leading zeroes, subdivision digits, location order and sender padding. The example represents a synthetic weekly test for Conejos County.

```json
{
  "originator": "WXR",
  "event": "RWT",
  "locations": ["008021"],
  "sender": "TEST    ",
  "issuedAt": "2024-02-29T12:00:00Z",
  "expiresAt": "2024-02-29T12:15:00Z"
}
```

The suite requires an exact pair of complete headers within a group. Voting independently on individual fields can invent a message absent from all three copies. The end marker closes the group. The suite tests expiry to the second, including leap years and December/January crossings. A valid weekly test remains a test. The header expiry describes the message and can differ from the hazard's duration.

### Symbol decisions

`demodulateBits({ source, sampleRate, chunks })` receives one continuous, known-aligned test pattern split into Float32Array blocks of up to 128 samples at 12, 44.1 or 48 kHz. Maintain timing across blocks and flush at the end. Return the recovered bits as a string in chronological order. The arbitrary pattern has no preamble or alert header. There is no need to play sound.

## What remains for integration

All inputs carry `source: "simulated"`. Keep them outside the live notification path. The two test stages deliberately stay separate. They do not establish clock acquisition, burst framing, performance on noisy radio audio, duplicate suppression between groups, receiver identity across reconnects, or notification behavior. Verify these separately before claiming end-to-end alert reception.

## Sources for the expected answers

- [47 CFR § 11.31](https://www.law.cornell.edu/cfr/text/47/11.31) defines the symbols, header fields, location limits and end marker.
- [47 CFR § 11.33(a)(10)](https://www.law.cornell.edu/cfr/text/47/11.33) supplies the matching and time checks used here as engineering criteria.
- [NWS event codes](https://www.weather.gov/dsb/eventcodes) lists RWT and FFW. [NWR warning procedure](https://www.weather.gov/nwr/warning) explains the six-hour limit and message expiry.
- [NWS Pueblo's San Luis Valley sheet](https://www.weather.gov/media/pub/pdf/San_Luis_Valley.pdf) lists Alamosa and Conejos. Subdivision and boundary cases are synthetic.
