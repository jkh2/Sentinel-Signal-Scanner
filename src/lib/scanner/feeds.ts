import { createObservation, type Observation } from "./observation.ts";

export const USB_FFT = 1024;
export const USB_RATE = 1_024_000;

export type UsbFeed = {
  streamId: string;
  seq: number;
  tunedHz: number;
  pending: number;
};

export type RemoteFeed = {
  streamId: string;
  seq: number;
};

export function openUsbFeed(streamId: string, tunedHz: number): UsbFeed {
  return { streamId, seq: 0, tunedHz, pending: 0 };
}

export function retuneUsbFeed(feed: UsbFeed, tunedHz: number): UsbFeed {
  return { ...feed, tunedHz, pending: 0 };
}

/**
 * Count samples that belong to the tuned window. A cached FFT is not passed in,
 * so it cannot advance seq. acquiredAt stays null: the stick does not timestamp blocks.
 */
export function onUsbSamples(
  feed: UsbFeed,
  samples: number,
  frequency: number,
  bins: Float32Array | null,
  receivedAt: number,
): { feed: UsbFeed; observation: Observation | null } {
  if (samples <= 0 || frequency !== feed.tunedHz) {
    return { feed: { ...feed, pending: 0 }, observation: null };
  }
  const pending = feed.pending + samples;
  if (pending < USB_FFT || !bins?.length) {
    return { feed: { ...feed, pending }, observation: null };
  }
  const observation = createObservation({
    source: "usb",
    streamId: feed.streamId,
    seq: feed.seq,
    acquiredAt: null,
    receivedAt,
    centerHz: frequency,
    bandwidthHz: USB_RATE,
    gainDb: null,
    bins,
  });
  return { feed: { ...feed, seq: feed.seq + 1, pending: pending - USB_FFT }, observation };
}

/** Each decoded OpenWebRX FFT is a new spectrum, even when the bins match. */
export function onRemoteFft(
  feed: RemoteFeed,
  input: { bins: Float32Array; centerHz: number; bandwidthHz: number; receivedAt: number },
): { feed: RemoteFeed; observation: Observation | null } {
  if (input.centerHz <= 0 || input.bandwidthHz <= 0 || input.bins.length < 8) {
    return { feed, observation: null };
  }
  const observation = createObservation({
    source: "remote",
    streamId: feed.streamId,
    seq: feed.seq,
    acquiredAt: null,
    receivedAt: input.receivedAt,
    centerHz: input.centerHz,
    bandwidthHz: input.bandwidthHz,
    gainDb: null,
    bins: input.bins,
  });
  return { feed: { ...feed, seq: feed.seq + 1 }, observation };
}
