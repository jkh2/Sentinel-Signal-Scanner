import { Demodulator } from "@jtarrio/signals/demod/demodulator.js";
import { getMode } from "@jtarrio/signals/demod/modes.js";
import { Spectrum } from "@jtarrio/signals/demod/spectrum.js";
import type { SampleBlock } from "@jtarrio/signals/radio/sample_block.js";
import { CompositeReceiver, type SampleReceiver } from "@jtarrio/signals/radio/sample_receiver.js";
import { Radio, RtlProvider } from "@jtarrio/webrtlsdr/radio.js";
import { RTL2832U_Provider, type RtlDevice, type RtlDeviceProvider } from "@jtarrio/webrtlsdr/rtlsdr.js";
import { onUsbSamples, openUsbFeed, retuneUsbFeed, type UsbFeed } from "@/lib/scanner/feeds";
import type { Observation } from "@/lib/scanner/observation";
import { isTelephoneHz } from "@/lib/scanner/phones";

/** Nooelec NESDR Mini 2+. Receive-only: RTL2832U + R820T2, 0.5 ppm TCXO, MCX antenna. About 25 MHz–1.75 GHz. */
export const NESDR_MINI_2_PLUS = {
  name: "Nooelec NESDR Mini 2+",
  lowHz: 25_000_000,
  highHz: 1_750_000_000,
} as const;

/**
 * RTL-SDR Blog V4L (Lite). Receive-only: RTL2832U + R828S, 1 ppm TCXO, SMA, aluminum case.
 * Desktop drivers tune 500 kHz–1.766 GHz through a built-in 28.8 MHz upconverter.
 * This browser driver opens it as an RTL2832U stick and tunes the shared 25 MHz–1.75 GHz range.
 * It does not switch that upconverter, so shortwave below 25 MHz is not claimed here.
 */
export const RTLSDR_V4L = {
  name: "RTL-SDR Blog V4L",
  tuner: "R828S",
  lowHz: 500_000,
  highHz: 1_766_000_000,
} as const;

export type LocalMode = "nfm" | "am" | "wfm";

const MODE_NAME = { nfm: "NBFM", am: "AM", wfm: "WBFM" } as const;

class HeldDevice implements RtlDeviceProvider {
  constructor(private readonly pending: Promise<RtlDevice>) {}
  get() {
    return this.pending;
  }
}

export type LocalEar = {
  ready: Promise<void>;
  setFrequency: (hz: number) => Promise<void>;
  setOffset: (hz: number) => void;
  setMode: (mode: LocalMode) => void;
  setVolume: (volume: number) => void;
  stop: () => Promise<void>;
  onSpectrum: ((bins: Float32Array, centerHz: number) => void) | null;
  onObservation: ((observation: Observation) => void) | null;
};

const SAMPLE_RATE = 1_024_000;

function shift(source: Float32Array, into: Float32Array) {
  const half = source.length >> 1;
  into.set(source.subarray(half), 0);
  into.set(source.subarray(0, half), half);
}

class BlockTap implements SampleReceiver {
  samples = 0;
  frequency = 0;
  setSampleRate() {}
  receiveSamples(block: SampleBlock) {
    this.samples += block.I.length;
    this.frequency = block.frequency;
  }
}

/**
 * Must be called from a click. The WebUSB chooser opens on this turn, before any await.
 * Chrome and Edge only. Both sticks enumerate as Realtek 0x0bda:0x2832 or 0x0bda:0x2838.
 */
export function openNesdr(hz: number, mode: LocalMode): LocalEar {
  const ear: LocalEar = {
    ready: Promise.resolve(),
    setFrequency: async () => {},
    setOffset: () => {},
    setMode: () => {},
    setVolume: () => {},
    stop: async () => {},
    onSpectrum: null,
    onObservation: null,
  };
  if (typeof navigator === "undefined" || !("usb" in navigator)) {
    ear.ready = Promise.reject(new Error("This browser has no WebUSB. Use Chrome or Edge on a computer."));
    return ear;
  }
  assertTune(hz);
  const devicePromise = new RTL2832U_Provider().get();
  const demod = new Demodulator();
  const spectrum = new Spectrum(1024);
  const tap = new BlockTap();
  const radio = new Radio(new RtlProvider(new HeldDevice(devicePromise)), CompositeReceiver.of(demod, spectrum, tap));
  demod.setMode(getMode(MODE_NAME[mode]));
  demod.setVolume(0.85);
  const raw = new Float32Array(1024);
  const shifted = new Float32Array(1024);
  let feed: UsbFeed = openUsbFeed(`usb-${Math.random().toString(36).slice(2, 10)}`, hz);
  let seen = 0;
  let timer = 0;
  let startError: unknown;
  radio.addEventListener("error", (event) => {
    const detail = event as { exception?: unknown };
    startError = detail.exception ?? event;
  });
  ear.ready = (async () => {
    await devicePromise;
    await radio.setSampleRate(SAMPLE_RATE);
    await radio.setParameter("gain", null);
    await radio.setFrequency(hz);
    await radio.start();
    if (!radio.isPlaying()) {
      const message = startError instanceof Error ? startError.message : "The USB receiver did not start.";
      throw new Error(message);
    }
    timer = window.setInterval(() => {
      const samples = tap.samples;
      const fresh = samples - seen;
      seen = samples;
      if (fresh <= 0) return;
      spectrum.getSpectrum(raw);
      shift(raw, shifted);
      const published = onUsbSamples(feed, fresh, tap.frequency, shifted, performance.now());
      feed = published.feed;
      if (!published.observation) return;
      ear.onObservation?.(published.observation);
      ear.onSpectrum?.(published.observation.bins, published.observation.centerHz);
    }, 120);
  })();
  ear.setFrequency = async (next) => {
    assertTune(next);
    demod.setFrequencyOffset(0);
    feed = retuneUsbFeed(feed, next);
    await radio.setFrequency(next);
  };
  ear.setOffset = (offset) => {
    demod.setFrequencyOffset(offset);
  };
  ear.setMode = (next) => {
    demod.setMode(getMode(MODE_NAME[next]));
  };
  ear.setVolume = (volume) => {
    demod.setVolume(Math.max(0, Math.min(1, volume)));
  };
  ear.stop = async () => {
    window.clearInterval(timer);
    await radio.stop();
  };
  return ear;
}

function assertTune(hz: number) {
  if (hz < NESDR_MINI_2_PLUS.lowHz || hz > NESDR_MINI_2_PLUS.highHz) {
    throw new Error("These sticks are tuned here from 25 MHz to 1.75 GHz.");
  }
  if (isTelephoneHz(hz)) {
    throw new Error("Cellular telephone bands are not demodulated.");
  }
}
