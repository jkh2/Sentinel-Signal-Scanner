# Sentinel Signal Scanner

**Live:** [rose-storm-pepper-daisy.grok.me](https://rose-storm-pepper-daisy.grok.me/). Open it once while online, wait for "Console saved on this device", and it will start again with no network.

Partners continuing this work should read [COLLABORATION.md](COLLABORATION.md) first.

A browser console for frequency situational awareness from about 25 MHz to 1.7 GHz. It can listen two ways.

Remote receivers are public [OpenWebRX](https://www.openwebrx.de/) stations, the same idea as [WebSDR](http://websdr.org/). You hear that station's antenna, not yours. One listener slot. Leave when you are done.

A USB stick on this computer hears the antenna plugged into it. Samples stay in the browser. Nothing is uploaded. The page will not demodulate US cellular telephone bands.

Open the published app in Chrome or Edge on a computer. The live preview frame cannot see USB devices.

## Prepare for an outage

1. While online, open the production site at its root (`/`) in a regular Chrome or Edge tab over HTTPS. Wait for **Console saved on this device**. Bookmark that address or install from the browser menu.
2. Test the USB stick, driver and antenna before you need them. For local commentary, have Ollama running with a model already downloaded, choose **This computer** and check the connection.
3. Close the browser, disconnect from the internet and reopen the same site in the same browser profile. Try **USB setup**. Remote stations and OpenRouter need internet. The browser's offline indicator is a hint and can miss outages on a connected LAN.

The saved copy includes the console, fonts and Valley renderer. The worker only caches the public page and its build files. It never saves radio traffic, model requests or API responses. Clearing site data or browser storage eviction can remove the copy. Reopen online to restore it. After an update, close all scanner tabs and windows to let the new version take over.

For a local check, run `npm run build` and `npm run preview`, visit the preview root on localhost, then stop the server before step 3. The development server skips offline registration.

## Nooelec NESDR Mini 2+

Receive-only USB software-defined radio. The tuner is a Rafael Micro R820T2. The analog-to-digital chip is a Realtek RTL2832U. A 0.5 ppm temperature-compensated oscillator keeps the dial closer to the frequency you asked for. The antenna connector is MCX. Nooelec rates it at about 25 MHz to 1750 MHz, which is the scanner range this app was built for. It does not transmit.

Product page: [NESDR Mini 2+](https://www.nooelec.com/store/sdr/sdr-receivers/nesdr-mini-2-plus.html)

## RTL-SDR Blog V4L (R828S)

Receive-only USB software-defined radio, the Lite follow-on to the Blog V4. The case is marked RTL-SDR, model V4L. The tuner is a Rafael Micro R828S (two RF inputs and a diplexer). The converter is the same RTL2832U. A 1 ppm TCXO, an aluminum case, an SMA antenna jack, and a software-switched 4.5 V bias tee are on the board. Official coverage is 500 kHz to 1.766 GHz. Below about 28 MHz it uses a built-in upconverter with a 28.8 MHz oscillator, instead of the direct-sampling trick older sticks use. It does not transmit.

It fits this app. It is the same USB class as the Mini 2+, it covers 25 MHz to 1.7 GHz, and the SMA jack is the more common antenna connector. The extra shortwave range is real on desktop drivers that know the V4L. This app's browser driver opens an RTL2832U and knows the older R820T2 and the Blog V4's R828D. It does not yet switch the V4L upconverter, so shortwave under 25 MHz is not claimed here. From 25 MHz up, it is the local ear.

Datasheet: [RTL-SDR Blog V4L](https://www.rtl-sdr.com/wp-content/uploads/2026/08/RTLSDR_V4L_Datasheet4.pdf)

## How either stick connects

1. Screw the antenna on. Mini 2+ uses MCX. V4L uses SMA. Do not force the wrong plug.
2. Plug the stick into a USB port on the computer.
3. Open this app in Chrome or Edge. WebUSB is required. Firefox and the in-page preview cannot open the device.
4. Press **Open USB receiver**. The browser's device chooser is filtered to Realtek RTL2832U ids `0x0bda:0x2832` and `0x0bda:0x2838`. Pick the Mini 2+ or the V4L, whichever is plugged in.
5. The app sets a 1.024 MHz sample rate, automatic gain, the frequency you typed, and a mode: narrow FM, AM, or wide FM.
6. `@jtarrio/webrtlsdr` reads the samples. `@jtarrio/signals` demodulates them. Audio plays in the page.

That path is local air. The receiver list on the left is someone else's OpenWebRX, useful when no stick is plugged in. The two do not run at the same time.

## What this is, and what it is not

This is a passive receiver. It does not transmit, jam, or "defend" a frequency. Under US law, transmitting to block Wi-Fi, Bluetooth, GPS, cellular, or any other radio service is not something this app will do.

It also will not pretend to hear things a browser cannot hear.

- It can tune a public OpenWebRX station and play that station's live audio and waterfall.
- It can open an NESDR Mini 2+ or RTL-SDR Blog V4L on this computer and demodulate unencrypted AM or FM in the stick's range, from 25 MHz to 1.75 GHz here.
- It skips US cellular telephone bands and does not try to decode private or encrypted traffic.
- It cannot scan Bluetooth, Wi-Fi, or the phone's cellular radio. Those chips are not available to a web page. A phone microphone is not an RF detector. There is no ultrasonic or "tracker" mode in this app.
- Samples from the USB stick stay in the browser.

Awareness of a signal is the product. Blocking one is not.
