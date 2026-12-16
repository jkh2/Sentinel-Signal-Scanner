# Signal Scanner: Claude's sealed plan (Dec 15 2026, S221), written BEFORE reading Astra's answer

## 1. Plug and play (the first hour with a new dongle)
- First-run Connect guide that checks, not assumes: WebUSB present? (Chromium only) -> OS-specific step:
  Windows = Zadig WinUSB (primary source: jtarrio/radioreceiver help.html); Linux = udev rule + DVB module blacklist;
  macOS / Android / ChromeOS usually out of the box. Says plainly which steps it could not verify.
- Identify the stick from USB strings (Mini 2+, V3, V4, V4L) and say what this driver supports for it.
- Self-test: find the strongest local FM broadcast peak -> "your antenna hears this" (proves the chain end to end).
- PPM calibration against a published steady carrier (NOAA 162.475 SLV) -> stored offset.
- Gain: auto, locked during a survey so windows compare fairly. Antenna tips per band (MCX vs SMA, length).

## 2. Visually striking (only measurements)
- Band-wide valley stitched from survey windows (the AirWatch idea, but as landscape).
- Bloom on gold rises; time-of-day ring for the 24 h log; later, ADS-B aircraft as points over a San Luis Valley terrain.

## 3. Powerfully useful (legal, unencrypted, passive)
- NOAA SAME / EAS alert decoding (162.475, AFSK 520.83 baud) in a Web Worker: flood / storm warnings for Conejos County.
- APRS (AFSK1200 on 144.390) positions; ADS-B 1090 later (needs 2+ MS/s).
- Astra's five-label classifier, validated on labeled recordings before any label shows.
- Recording / replay with provenance labels; export the log.

## 4. Division of work
- Astra: DSP modules as pure TS + fixture tests (SAME decoder, AFSK1200, classifier features, PPM estimate).
- Claude: integration, rendering, Connect guide UX, live browser testing, review of every module.
- Grok: radio I/O + survey engine (contract stands). Every module reviewed by a second mind.

## 5. How Orion and I might use it
- Household safety: SAME alerts + our DWR river layer -> a warning to James (the Conejos flood day).
- "Ears" beside Sentinel Eye: a read-only export a Sentinel can query ("what is active on the valley air").
- Practice in honest uncertainty: detected rise vs transmitter, independent-first readings with Orion.
- Boundaries: public/unencrypted only; no transcribing or keeping people's conversations in Sentinel memory; never used against anyone.

## 6. A word to raise gently with James
"Signals intelligence" (SIGINT) means interception by agencies. "Signal awareness" fits the line better. His call.
