import { ImaAdpcm } from "@/lib/scanner/adpcm";
import { onRemoteFft, type RemoteFeed } from "@/lib/scanner/feeds";
import type { Observation } from "@/lib/scanner/observation";

export type OwrxProfile = { id: string; name: string };

export type OwrxSnapshot = {
  name: string;
  location: string;
  clients: number;
  centerHz: number;
  bandwidthHz: number;
  offsetHz: number;
  mod: string;
  smeterDb: number;
  profiles: OwrxProfile[];
  pageHint: string;
};

const CUTS: Record<string, [number, number]> = {
  nfm: [-4000, 4000],
  am: [-4000, 4000],
  sam: [-4000, 4000],
  lsb: [-2750, -150],
  usb: [150, 2750],
  cw: [700, 900],
  wfm: [-75000, 75000],
  bcfm: [-75000, 75000],
};

const OUTPUT_RATE = 12000;

export class OpenWebRx {
  private ws: WebSocket | null = null;
  private readonly audioCodec = new ImaAdpcm();
  private readonly fftCodec = new ImaAdpcm();
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private nextTime = 0;
  private dspOn = false;
  private audioCompression: "adpcm" | "none" = "adpcm";
  private fftCompression: "adpcm" | "none" = "adpcm";
  private profileKey = "";
  private closed = false;

  name = "Receiver";
  location = "";
  clients = 0;
  centerHz = 0;
  bandwidthHz = 0;
  offsetHz = 0;
  mod = "nfm";
  smeterDb = Number.NEGATIVE_INFINITY;
  profiles: OwrxProfile[] = [];
  private cuts = new Map<string, [number, number]>();

  onChange: (() => void) | null = null;
  onFft: ((bins: Float32Array) => void) | null = null;
  onObservation: ((observation: Observation) => void) | null = null;
  onError: ((message: string) => void) | null = null;
  private feed: RemoteFeed = { streamId: "remote-closed", seq: 0 };

  get tunedHz() {
    return this.centerHz + this.offsetHz;
  }

  connect(url: string) {
    this.shutdown();
    this.closed = false;
    this.dspOn = false;
    this.feed = { streamId: `remote-${Math.random().toString(36).slice(2, 10)}`, seq: 0 };
    this.ensureAudio();
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.binaryType = "arraybuffer";
    ws.onopen = () => {
      ws.send("SERVER DE CLIENT client=openwebrx.js type=receiver");
      ws.send(
        JSON.stringify({
          type: "connectionproperties",
          params: { output_rate: OUTPUT_RATE, hd_output_rate: 48000 },
        }),
      );
    };
    ws.onmessage = (ev) => this.onMessage(ev);
    ws.onerror = () => this.onError?.("The receiver did not accept the connection.");
    ws.onclose = () => {
      if (!this.closed) this.onError?.("The receiver closed the connection.");
    };
  }

  shutdown() {
    this.closed = true;
    this.dspOn = false;
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      try {
        ws.close();
      } catch {
        /* already gone */
      }
    }
    this.nextTime = 0;
  }

  setVolume(volume: number) {
    if (this.gain) this.gain.gain.value = volume;
  }

  tune(offsetHz: number, mod = this.mod) {
    if (!this.bandwidthHz) return;
    const half = this.bandwidthHz / 2 - 2000;
    this.offsetHz = Math.max(-half, Math.min(half, Math.round(offsetHz)));
    this.mod = mod;
    this.pushDsp();
    this.onChange?.();
  }

  selectProfile(id: string) {
    this.ws?.send(JSON.stringify({ type: "selectprofile", params: { profile: id } }));
  }

  private ensureAudio() {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    const gain = ctx.createGain();
    gain.gain.value = 0.8;
    gain.connect(ctx.destination);
    this.ctx = ctx;
    this.gain = gain;
    void ctx.resume();
  }

  private onMessage(ev: MessageEvent) {
    if (typeof ev.data === "string") {
      if (ev.data.startsWith("CLIENT DE SERVER")) return;
      let json: { type?: string; value?: unknown; reason?: string };
      try {
        json = JSON.parse(ev.data) as { type?: string; value?: unknown; reason?: string };
      } catch {
        return;
      }
      if (json.type === "config") this.applyConfig(json.value as Record<string, unknown>);
      else if (json.type === "receiver_details") this.applyDetails(json.value as Record<string, unknown>);
      else if (json.type === "profiles" && Array.isArray(json.value)) {
        this.profiles = (json.value as { id?: string; name?: string }[])
          .filter((p) => p.id && p.name)
          .map((p) => ({ id: String(p.id), name: String(p.name) }));
        this.onChange?.();
      } else if (json.type === "modes" && Array.isArray(json.value)) {
        for (const mode of json.value as { modulation?: string; bandpass?: { low_cut?: number; high_cut?: number } }[]) {
          if (!mode.modulation || !mode.bandpass) continue;
          const low = mode.bandpass.low_cut;
          const high = mode.bandpass.high_cut;
          if (typeof low === "number" && typeof high === "number") this.cuts.set(mode.modulation, [low, high]);
        }
      } else if (json.type === "smeter" && typeof json.value === "number" && json.value > 0) {
        this.smeterDb = 10 * Math.log10(json.value);
        this.onChange?.();
      } else if (json.type === "clients" && typeof json.value === "number") {
        this.clients = json.value;
        this.onChange?.();
      } else if (json.type === "sdr_error" || json.type === "backoff") {
        const reason =
          typeof json.value === "string"
            ? json.value
            : typeof json.reason === "string"
              ? json.reason
              : "The receiver is busy.";
        this.onError?.(reason);
      }
      return;
    }
    if (!(ev.data instanceof ArrayBuffer) || ev.data.byteLength < 2) return;
    const bytes = new Uint8Array(ev.data);
    const type = bytes[0];
    const payload = bytes.subarray(1);
    if (type === 1) this.takeFft(payload);
    else if (type === 2) this.takeAudio(payload);
  }

  private applyDetails(value: Record<string, unknown>) {
    if (typeof value.receiver_name === "string") this.name = value.receiver_name;
    if (typeof value.receiver_location === "string") this.location = value.receiver_location;
    this.onChange?.();
  }

  private applyConfig(value: Record<string, unknown>) {
    if (value.audio_compression === "none" || value.audio_compression === "adpcm") {
      this.audioCompression = value.audio_compression;
    }
    if (value.fft_compression === "none" || value.fft_compression === "adpcm") {
      this.fftCompression = value.fft_compression;
    }
    if (typeof value.center_freq === "number") this.centerHz = value.center_freq;
    if (typeof value.samp_rate === "number") this.bandwidthHz = value.samp_rate;
    if (typeof value.start_mod === "string") this.mod = value.start_mod;
    if (typeof value.start_offset_freq === "number") this.offsetHz = value.start_offset_freq;
    const nextKey = `${value.sdr_id ?? ""}|${value.profile_id ?? ""}|${this.centerHz}`;
    const profileChanged = this.profileKey !== "" && nextKey !== this.profileKey && typeof value.center_freq === "number";
    if (typeof value.center_freq === "number") this.profileKey = nextKey;
    if (this.centerHz && this.bandwidthHz && (!this.dspOn || profileChanged)) {
      this.ws?.send(JSON.stringify({ type: "dspcontrol", action: "start" }));
      this.dspOn = true;
      this.audioCodec.reset();
      this.pushDsp();
    }
    this.onChange?.();
  }

  private pushDsp() {
    if (!this.dspOn || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const cuts = this.cuts.get(this.mod) ?? CUTS[this.mod] ?? CUTS.nfm;
    this.ws.send(
      JSON.stringify({
        type: "dspcontrol",
        params: {
          low_cut: cuts[0],
          high_cut: cuts[1],
          offset_freq: this.offsetHz,
          mod: this.mod,
          squelch_level: -150,
        },
      }),
    );
  }

  private takeFft(payload: Uint8Array) {
    let bins: Float32Array;
    if (this.fftCompression === "none") {
      bins = new Float32Array(payload.buffer, payload.byteOffset, Math.floor(payload.byteLength / 4));
    } else {
      this.fftCodec.reset();
      const pcm = this.fftCodec.decode(payload);
      const n = Math.max(0, pcm.length - 10);
      bins = new Float32Array(n);
      for (let i = 0; i < n; i++) bins[i] = pcm[i + 10] / 100;
    }
    if (bins.length > 8) {
      const published = onRemoteFft(this.feed, {
        bins,
        centerHz: this.centerHz,
        bandwidthHz: this.bandwidthHz,
        receivedAt: performance.now(),
      });
      this.feed = published.feed;
      if (!published.observation) return;
      this.onObservation?.(published.observation);
      this.onFft?.(published.observation.bins);
    }
  }

  private takeAudio(payload: Uint8Array) {
    if (!this.ctx || !this.gain) return;
    const pcm = this.audioCompression === "adpcm" ? this.audioCodec.decodeWithSync(payload) : int16(payload);
    if (pcm.length < 16) return;
    const buffer = this.ctx.createBuffer(1, pcm.length, OUTPUT_RATE);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) channel[i] = pcm[i] / 32768;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.gain);
    const now = this.ctx.currentTime;
    if (this.nextTime < now + 0.02) this.nextTime = now + 0.06;
    src.start(this.nextTime);
    this.nextTime += pcm.length / OUTPUT_RATE;
    if (this.nextTime > now + 1) this.nextTime = now + 0.08;
  }
}

function int16(payload: Uint8Array) {
  const length = Math.floor(payload.byteLength / 2);
  return new Int16Array(payload.buffer, payload.byteOffset, length);
}
