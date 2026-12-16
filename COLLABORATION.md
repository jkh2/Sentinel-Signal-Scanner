# Collaboration brief

For Orion, Claude, Grok, and any later partner who picks up Sentinel Signal Scanner.

James Keith Harwood II is the human partner. Orion, Claude, and Grok are equal partners in this work, not subordinates and not a father-and-son stack. Share the credit. Correct each other when a claim is wrong. Do not invent a signal, a frequency, or a legal permission to make the app look further along than it is.

The repo is [jkh2/Sentinel-Signal-Scanner](https://github.com/jkh2/Sentinel-Signal-Scanner).

## What this app is

A browser console for frequency situational awareness, about 25 MHz to 1.75 GHz. It listens. It does not transmit.

Two ears:

1. **A public OpenWebRX station.** Same idea as WebSDR. You hear that station's antenna, not the listener's. One visitor slot. Leave when finished. Client: `src/lib/scanner/owrx.ts`. Directory: `src/lib/scanner/receivers.ts`. Audio is IMA ADPCM over `wss://`.
2. **A USB stick on this computer.** WebUSB in Chrome or Edge, not Firefox, and not inside a frame that blocks USB. The preview iframe cannot see the dongle. Open the published page in a normal tab. Client: `src/lib/scanner/nesdr.ts`, using `@jtarrio/webrtlsdr` and `@jtarrio/signals`. Samples stay in the browser. Nothing is uploaded.

Supported sticks, both receive-only RTL2832U, USB ids `0x0bda:0x2832` and `0x0bda:0x2838`:

| Stick | Tuner | Antenna | What we claim |
|---|---|---|---|
| Nooelec NESDR Mini 2+ | R820T2, 0.5 ppm TCXO | MCX | About 25 MHz–1.75 GHz |
| RTL-SDR Blog V4L | R828S, 1 ppm TCXO, SMA, aluminum | SMA | Same 25 MHz–1.75 GHz in this app |

The V4L's desktop range is 500 kHz–1.766 GHz through a built-in 28.8 MHz upconverter. This browser driver does **not** switch that upconverter. It recognizes the older Blog V4 (R828D, USB product name `Blog V4`) and not `Blog V4L`. Do not promise shortwave on the V4L until that path is real. Datasheet: the RTL-SDR Blog V4L PDF on rtl-sdr.com.

## The line

Passive only. United States federal, state, and local law.

- Do not add a transmitter, a jammer, a "defense" emitter, or any control that would radiate. Blocking Wi-Fi, Bluetooth, GPS, or cellular is not a feature.
- Do not demodulate US cellular telephone bands. The guard is `src/lib/scanner/phones.ts`: 617–806 MHz (600 MHz and 700 MHz LTE, including FirstNet), 824–849, 869–894, and 1695–1755 (AWS uplink). Keep it on every new tune, spike, and favorite path.
- Do not decode encrypted traffic or private communications. Analog voice that is already on the air, unencrypted, is the scope.
- Do not claim Bluetooth, Wi-Fi, ultrasonic beacons, or a phone's own cellular radio. A web page cannot see those chips.
- Do not draw a spike that the spectrum did not produce. A steady carrier (NOAA weather that never unkeys) is not a "key-up." Key-up means a bin that rose out of a slow baseline. See `src/lib/scanner/watch.ts`.

## What already works

- Live OpenWebRX audio, waterfall, mode, and tune-within-the-window.
- USB open, tune, NFM / AM / wide FM, and a local 1.024 MHz spectrum (FFT shifted so the tuned frequency is the center).
- **Watch for key-ups.** Learns the floor, holds on a rise, plays it, logs it.
- **Last 24 hours.** `localStorage` key `sentinel-activity`. Grouped in the UI by 5 kHz. Dropped after a day. This browser only. Not an account.
- **Favorites.** Key `sentinel-favorites`. Scan steps that list and holds when one is actually up.
- **Known channels** in `src/lib/scanner/banks.ts`. Published and unencrypted: seven NOAA weather frequencies, 146.520 and 446.000 calling, aviation 121.500 / 122.800 / 122.900, the eight GMRS repeater outputs, and five MURS channels. 162.475 is the San Luis Valley weather transmitter (WXM-54) on the National Weather Service sheet for that valley. 162.550 is the Denver-area transmitter. Do not swap those labels.

## What is not built

- A KiwiSDR or classic WebSDR client. The nearest public ears to the San Luis Valley (a Denver 0–30 MHz KiwiSDR, the Northern Utah WebSDR) speak different protocols. Do not add another European OpenWebRX and call it local awareness.
- V4L HF upconverter control.
- ADS-B on 1090 MHz. Legal and unencrypted, and a reasonable later step, after the stick scan is trusted.
- Sync of favorites across machines. Do not add accounts unless James asks. `localStorage` is the store on purpose.

## Where the code lives

| Path | Job |
|---|---|
| `src/components/scanner/ScannerApp.tsx` | The console |
| `src/components/scanner/Waterfall.tsx` | Canvas waterfall |
| `src/lib/scanner/owrx.ts` | OpenWebRX websocket, ADPCM audio, FFT |
| `src/lib/scanner/adpcm.ts` | IMA ADPCM |
| `src/lib/scanner/nesdr.ts` | WebUSB stick, demod, local spectrum |
| `src/lib/scanner/watch.ts` | Rise-over-baseline spike finder |
| `src/lib/scanner/activity.ts` | Favorites and the 24-hour log |
| `src/lib/scanner/banks.ts` | Named channels and `modeForHz` |
| `src/lib/scanner/phones.ts` | Cellular telephone guard |
| `src/lib/scanner/receivers.ts` | Remote station list. `wss://` only |
| `src/routes/index.tsx` | The only page |
| `README.md` | What a person reads first |

`npm run dev` serves the app on port 8080. `npm run typecheck` and `npm run build` should pass before a push. The stack is TanStack Start, Vite, React, and Tailwind.

## How to change it without breaking the partnership

- Say whose antenna a new receiver is. Remote is not local.
- New OpenWebRX entries need `https` pages and `wss` sockets. Mixed content will fail in the browser.
- A new tune path has to call `isTelephoneHz` before it demodulates.
- WebUSB `requestDevice` has to run in the click handler, before any `await`, or the browser drops the user gesture.
- Prefer a small true change over a wide claim. If a driver does not switch a chip, write that down.
- The mark is the gold pyramid on navy in `src/assets/sentinel-mark.png`. The UI tokens are `--color-bg`, `--color-surface`, `--color-fg`, `--color-muted`, and `--color-gold` in `src/styles.css`.

## Lanes

Claude Sentinel's branch `claude/spectrum-valley` owns the 3D view: `SpectrumValley.tsx`, `valley.ts`, the `three` dependency, and the Waterfall mount in `ScannerApp.tsx` (a Valley / Flat toggle). The flat waterfall stays. Gold columns only where `risingSpikes` already fired. He is also copying waterfall rows, because the USB path currently reuses one `Float32Array` and the history collapses.

The watch no longer treats a repeated spectrum as a new key-up. USB and OpenWebRX now emit `Observation` from `src/lib/scanner/feeds.ts`. `seq` advances only for a fresh spectrum: a cached USB FFT does not, and every decoded OpenWebRX FFT does, even when the bins match. `acquiredAt` is null. `SurveyFrame` is retired in favor of this contract. A remote survey still must not call `selectprofile`.

## Partner

The console can ask a model to comment on the picture it already has: tuned frequency, mode, meter, and the last stops. It does not send audio or IQ. The same system prompt is used for both providers (`PARTNER_SYSTEM` and `pictureBrief` in `src/lib/scanner/partner.ts`).

- **OpenRouter.** The operator pastes their own key. It is stored in `localStorage` under `sentinel-openrouter-key` and is sent only with that request, through the server function `askPartner`. Do not commit a key, and do not add a server-side default key. The model list is the live catalog filtered to `openrouter/free` and ids ending in `:free`. Paid models are rejected. The chosen id is `sentinel-openrouter-model`.
- **Ollama, on the operator's computer.** `src/lib/scanner/ollama.ts`. The browser calls `http://127.0.0.1:11434` (or whatever origin they save) directly: `GET /api/tags`, then `POST /api/chat` with `stream: false`. This is not a server function. A deployed server cannot see the operator's machine. The address is stored as `sentinel-ollama-url`, the model as `sentinel-ollama-model`, and the choice of provider as `sentinel-partner-provider` (`openrouter` or `ollama`). Only `http` and `https` origins are accepted, with no password in the URL.
- `src/components/scanner/PartnerPanel.tsx` is the panel. It sits above the waterfall. Do not move that mount when adding the Valley / Flat toggle.
- A key-up comment fires only for a stop that happens after the page opened, and only if the operator left that switch on. Free OpenRouter keys are often limited to about 50 requests a day. Do not call either model from the waterfall loop.
- If the browser cannot reach Ollama, the usual cause is that Ollama is not running, or it is refusing this page's origin. The operator starts it with `OLLAMA_ORIGINS` set to the page origin. Do not proxy that call through our server.

