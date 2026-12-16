import { useEffect, useRef, useState } from "react";
import markUrl from "@/assets/sentinel-mark.png";
import { OfflineStatus } from "@/components/scanner/OfflineStatus";
import { ConnectGuide } from "@/components/scanner/ConnectGuide";
import { SpectrumValley } from "@/components/scanner/SpectrumValley";
import { TallyBoard } from "@/components/scanner/TallyBoard";
import { Waterfall } from "@/components/scanner/Waterfall";
import { PartnerPanel } from "@/components/scanner/PartnerPanel";
import { loadActivity, loadFavorites, rememberHit, saveFavorites, busyPlaces, type ActivityHit, type Favorite } from "@/lib/scanner/activity";
import { KNOWN, KNOWN_BANKS, labelFor, modeForHz } from "@/lib/scanner/banks";
import { NESDR_MINI_2_PLUS, RTLSDR_V4L, openNesdr, type LocalEar, type LocalMode } from "@/lib/scanner/nesdr";
import { OpenWebRx } from "@/lib/scanner/owrx";
import { isTelephoneHz } from "@/lib/scanner/phones";
import { RECEIVERS, type ReceiverCard } from "@/lib/scanner/receivers";
import { centerLift, dbAt, frameSignature, risingSpikes } from "@/lib/scanner/watch";

type Hit = { id: number; mhz: string; db: string; where: string };

const MODES = ["nfm", "am", "wfm", "usb", "lsb"] as const;
const SAMPLE_RATE = 1_024_000;

function mhzText(hz: number) {
  if (!hz) return "—";
  return (hz / 1e6).toFixed(4);
}

function clock(t: number) {
  return new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function wait(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function ScannerApp() {
  const rxRef = useRef<OpenWebRx | null>(null);
  const earRef = useRef<LocalEar | null>(null);
  const binsRef = useRef<Float32Array | null>(null);
  const scanRef = useRef(false);
  const squelchRef = useRef(-90);
  const liftRef = useRef(10);
  const centerRef = useRef(0);
  const bandwidthRef = useRef(0);
  const baselineRef = useRef<Float32Array | null>(null);
  const meterAt = useRef(0);
  const favoritesRef = useRef<Favorite[]>([]);
  const [receiverId, setReceiverId] = useState(RECEIVERS[0].id);
  const [status, setStatus] = useState("Idle");
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("No receiver");
  const [place, setPlace] = useState("");
  const [clients, setClients] = useState(0);
  const [centerHz, setCenterHz] = useState(0);
  const [bandwidthHz, setBandwidthHz] = useState(0);
  const [offsetHz, setOffsetHz] = useState(0);
  const [view, setView] = useState<"valley" | "flat">("valley");
  const [mod, setMod] = useState("nfm");
  const [smeter, setSmeter] = useState(Number.NEGATIVE_INFINITY);
  const [profiles, setProfiles] = useState<{ id: string; name: string }[]>([]);
  const [scanning, setScanning] = useState(false);
  const [squelch, setSquelch] = useState(-90);
  const [hits, setHits] = useState<Hit[]>([]);
  const [tune, setTune] = useState("162.4750");
  const [localMode, setLocalMode] = useState<LocalMode>("nfm");
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);
  const [localOn, setLocalOn] = useState(false);
  const [lift, setLift] = useState(10);
  const [favorites, setFavorites] = useState<Favorite[]>([]);
  const [activity, setActivity] = useState<ActivityHit[]>([]);
  const [heard, setHeard] = useState("");
  const card = RECEIVERS.find((item) => item.id === receiverId) ?? RECEIVERS[0];

  useEffect(() => {
    squelchRef.current = squelch;
  }, [squelch]);

  useEffect(() => {
    liftRef.current = lift;
  }, [lift]);

  useEffect(() => {
    favoritesRef.current = favorites;
  }, [favorites]);

  useEffect(() => {
    centerRef.current = centerHz;
    bandwidthRef.current = bandwidthHz;
  }, [centerHz, bandwidthHz]);

  useEffect(() => {
    setFavorites(loadFavorites());
    setActivity(loadActivity());
  }, []);

  useEffect(() => {
    return () => {
      scanRef.current = false;
      rxRef.current?.shutdown();
      void earRef.current?.stop();
    };
  }, []);

  function publish(rx: OpenWebRx) {
    setName(rx.name);
    setPlace(rx.location);
    setClients(rx.clients);
    setCenterHz(rx.centerHz);
    setBandwidthHz(rx.bandwidthHz);
    setOffsetHz(rx.offsetHz);
    setMod(rx.mod);
    setSmeter(rx.smeterDb);
    setProfiles(rx.profiles);
  }

  async function stopLocal() {
    const ear = earRef.current;
    earRef.current = null;
    setLocalOn(false);
    if (ear) await ear.stop();
  }

  async function listen(next: ReceiverCard) {
    setError(null);
    scanRef.current = false;
    setScanning(false);
    await stopLocal();
    rxRef.current?.shutdown();
    const rx = new OpenWebRx();
    rxRef.current = rx;
    setStatus("Connecting");
    setName(next.name);
    setPlace(next.where);
    rx.onFft = (bins) => {
      binsRef.current = bins;
    };
    rx.onError = (message) => {
      setError(message);
      setStatus("Receiver closed");
    };
    let last = 0;
    rx.onChange = () => {
      const now = performance.now();
      if (now - last < 140) return;
      last = now;
      publish(rx);
      if (rx.centerHz && !scanRef.current) setStatus("Live");
    };
    rx.connect(next.ws);
  }

  function logStop(hz: number, db: number, where: string) {
    const called = labelFor(hz, favoritesRef.current) || "Unlisted";
    setHeard(called);
    setTune(mhzText(hz));
    setActivity(rememberHit({ t: Date.now(), hz, db, name: called, where }));
    setHits((prev) => [{ id: Date.now(), mhz: mhzText(hz), db: db.toFixed(0), where: called }, ...prev].slice(0, 6));
  }

  function releaseScan(nextStatus: string) {
    scanRef.current = false;
    setScanning(false);
    setStatus(nextStatus);
    earRef.current?.setVolume(0.85);
    rxRef.current?.setVolume(0.8);
  }

  async function watchKeys() {
    if (scanRef.current) {
      releaseScan("Holding");
      return;
    }
    if (!rxRef.current && !earRef.current) {
      setError("Open a remote receiver or the USB stick first.");
      return;
    }
    setError(null);
    scanRef.current = true;
    setScanning(true);
    baselineRef.current = null;
    setStatus("Learning the noise");
    earRef.current?.setVolume(0);
    rxRef.current?.setVolume(0);
    await wait(700);
    let heldHz = 0;
    let quietSince = 0;
    let seenSig = Number.NaN;
    let lastFresh = performance.now();
    while (scanRef.current) {
      const bins = binsRef.current;
      const center = centerRef.current;
      const bw = bandwidthRef.current;
      if (!bins || !bw || !center) {
        await wait(200);
        continue;
      }
      const sig = frameSignature(bins);
      if (sig === seenSig) {
        if (heldHz && performance.now() - lastFresh > 2_000) {
          heldHz = 0;
          quietSince = 0;
          earRef.current?.setVolume(0);
          rxRef.current?.setVolume(0);
          setStatus("Picture stalled");
        }
        await wait(200);
        continue;
      }
      seenSig = sig;
      lastFresh = performance.now();
      if (heldHz) {
        const nowDb = dbAt(bins, center, bw, heldHz);
        const floor = baselineRef.current ? dbAt(baselineRef.current, center, bw, heldHz) : nowDb;
        if (nowDb < floor + liftRef.current / 2) {
          if (!quietSince) quietSince = performance.now();
          if (performance.now() - quietSince > 1200) {
            heldHz = 0;
            quietSince = 0;
            earRef.current?.setVolume(0);
            rxRef.current?.setVolume(0);
            setStatus("Watching for a key-up");
          }
        } else {
          quietSince = 0;
        }
        await wait(200);
        continue;
      }
      const found = risingSpikes(bins, baselineRef.current, center, bw, liftRef.current);
      baselineRef.current = found.baseline;
      const spike = found.spikes[0];
      if (!spike) {
        setStatus("Watching for a key-up");
        await wait(220);
        continue;
      }
      const mode = modeForHz(spike.hz);
      const offset = spike.hz - center;
      if (earRef.current) {
        earRef.current.setOffset(offset);
        earRef.current.setMode(mode);
        earRef.current.setVolume(0.85);
      } else {
        rxRef.current?.tune(offset, mode);
        rxRef.current?.setVolume(0.8);
      }
      setOffsetHz(offset);
      setMod(mode);
      await wait(380);
      const stillBins = binsRef.current;
      const still = stillBins ? dbAt(stillBins, centerRef.current, bandwidthRef.current, spike.hz) : Number.NEGATIVE_INFINITY;
      const remembered = baselineRef.current ? dbAt(baselineRef.current, center, bw, spike.hz) : spike.db;
      if (still < remembered + liftRef.current / 2) continue;
      heldHz = spike.hz;
      logStop(spike.hz, spike.rise, earRef.current ? "This antenna" : (rxRef.current?.name ?? "Remote"));
      setStatus("Listening");
    }
    setScanning(false);
  }

  async function scanSaved() {
    if (scanRef.current) {
      releaseScan("Holding");
      return;
    }
    if (!favoritesRef.current.length) {
      setError("Save a favorite first. A place people keyed up is the usual one.");
      return;
    }
    if (!earRef.current && !rxRef.current) {
      setError("Open a remote receiver or the USB stick first.");
      return;
    }
    setError(null);
    scanRef.current = true;
    setScanning(true);
    let index = 0;
    while (scanRef.current) {
      const list = favoritesRef.current;
      const fav = list[index % list.length];
      index += 1;
      if (!fav || isTelephoneHz(fav.hz)) continue;
      const ear = earRef.current;
      if (ear) {
        setStatus(`Favorites · ${fav.name}`);
        await ear.setFrequency(fav.hz);
        ear.setOffset(0);
        ear.setMode(fav.mode);
        ear.setVolume(0);
        centerRef.current = fav.hz;
        bandwidthRef.current = SAMPLE_RATE;
        setCenterHz(fav.hz);
        setOffsetHz(0);
        setBandwidthHz(SAMPLE_RATE);
        setMod(fav.mode);
        await wait(500);
        const level = binsRef.current ? centerLift(binsRef.current) : Number.NEGATIVE_INFINITY;
        setSmeter(level);
        if (level < liftRef.current) continue;
        ear.setVolume(0.85);
        logStop(fav.hz, level, "This antenna");
        setStatus("Listening");
        let quiet = 0;
        while (scanRef.current && quiet < 3) {
          await wait(400);
          const now = binsRef.current ? centerLift(binsRef.current) : Number.NEGATIVE_INFINITY;
          quiet = now >= liftRef.current ? 0 : quiet + 1;
        }
        continue;
      }
      const rx = rxRef.current;
      if (!rx?.bandwidthHz) break;
      const offset = fav.hz - rx.centerHz;
      if (Math.abs(offset) > rx.bandwidthHz / 2 - 2000) continue;
      setStatus(`Favorites · ${fav.name}`);
      rx.tune(offset, fav.mode);
      rx.setVolume(0);
      setOffsetHz(offset);
      await wait(450);
      if (rx.smeterDb <= squelchRef.current) continue;
      rx.setVolume(0.8);
      logStop(fav.hz, rx.smeterDb, rx.name);
      setStatus("Listening");
      let quiet = 0;
      while (scanRef.current && quiet < 3) {
        await wait(400);
        quiet = rx.smeterDb > squelchRef.current ? 0 : quiet + 1;
      }
    }
    setScanning(false);
  }

  function addFavorite(hz: number, called?: string) {
    if (!Number.isFinite(hz) || hz < 25e6 || isTelephoneHz(hz)) {
      setError("That frequency is not saved.");
      return;
    }
    const name = called && called !== "Unlisted" ? called : labelFor(hz, favorites) || `${mhzText(hz)} MHz`;
    const next = [
      { hz: Math.round(hz), mode: modeForHz(hz), name },
      ...favorites.filter((item) => Math.abs(item.hz - hz) > 5_000),
    ];
    favoritesRef.current = next;
    setFavorites(next);
    saveFavorites(next);
    setError(null);
  }

  function dropFavorite(hz: number) {
    const next = favorites.filter((item) => item.hz !== hz);
    favoritesRef.current = next;
    setFavorites(next);
    saveFavorites(next);
  }

  function retune(raw: string) {
    const mhz = Number(raw);
    if (!Number.isFinite(mhz)) return;
    const hz = mhz * 1e6;
    if (isTelephoneHz(hz)) {
      setError("Cellular telephone bands are not demodulated.");
      return;
    }
    setError(null);
    const rx = rxRef.current;
    if (rx?.bandwidthHz) {
      const offset = hz - rx.centerHz;
      const half = rx.bandwidthHz / 2;
      if (Math.abs(offset) < half) {
        rx.tune(offset, rx.mod);
        setOffsetHz(offset);
        return;
      }
      setError("That frequency is outside this receiver's current window. Pick another profile, or open the USB stick.");
    }
  }

  async function openStick() {
    setError(null);
    scanRef.current = false;
    setScanning(false);
    rxRef.current?.shutdown();
    rxRef.current = null;
    await stopLocal();
    const mhz = Number(tune);
    const hz = Number.isFinite(mhz) ? mhz * 1e6 : 162_475_000;
    try {
      const ear = openNesdr(hz, modeForHz(hz));
      ear.onSpectrum = (bins, center) => {
        binsRef.current = bins;
        centerRef.current = center;
        bandwidthRef.current = SAMPLE_RATE;
        const now = performance.now();
        if (now - meterAt.current < 250) return;
        meterAt.current = now;
        const level = centerLift(bins);
        if (Number.isFinite(level)) setSmeter(level);
      };
      earRef.current = ear;
      setStatus("Waiting for the USB chooser");
      await ear.ready;
      setLocalOn(true);
      setCenterHz(hz);
      setBandwidthHz(SAMPLE_RATE);
      setOffsetHz(0);
      setName("USB receiver");
      setPlace("Antenna on this computer");
      setStatus("Live on the stick");
      setMod(localMode);
    } catch (err) {
      earRef.current = null;
      setLocalOn(false);
      setStatus("USB closed");
      setError(err instanceof Error ? err.message : "The USB receiver did not open.");
    }
  }

  async function nudgeStick() {
    const ear = earRef.current;
    if (!ear) return;
    const hz = Number(tune) * 1e6;
    try {
      await ear.setFrequency(hz);
      ear.setMode(localMode);
      setCenterHz(hz);
      setMod(localMode);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not tune the stick.");
    }
  }

  const tuned = centerHz + offsetHz;
  const meter = localOn
    ? Math.max(0, Math.min(1, smeter / 24))
    : Number.isFinite(smeter)
      ? Math.max(0, Math.min(1, (smeter + 120) / 90))
      : 0;

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-6 overflow-x-hidden px-4 py-6">
      <header className="flex items-center gap-4">
        <img src={markUrl} alt="" className="h-14 w-14 rounded-xl" />
        <div>
          <p className="font-display text-2xl text-gold">Sentinel Signal Scanner</p>
          <p className="text-sm text-muted">Live air from a remote receiver, or from a USB stick on this computer.</p>
        </div>
      </header>
      <OfflineStatus offline={offline} />

      <div className="grid gap-4 lg:grid-cols-[18rem_minmax(0,1fr)]">
        <aside className={`flex flex-col gap-3 rounded-2xl border border-muted/30 bg-surface p-4 ${offline ? "max-lg:hidden" : ""}`}>
          <h2 className="text-xs tracking-widest text-gold">REMOTE RECEIVERS</h2>
          {RECEIVERS.map((item) => (
            <button
              key={item.id}
              disabled={offline}
              type="button"
              onClick={() => {
                setReceiverId(item.id);
                void listen(item);
              }}
              className={`min-h-11 rounded-xl border px-3 py-2 text-left disabled:opacity-50 ${
                item.id === card.id ? "border-gold bg-bg" : "border-muted/30"
              }`}
            >
              <span className="block text-fg">{item.name}</span>
              <span className="block text-sm text-muted">
                {item.where}. {item.note}
              </span>
            </button>
          ))}
          {offline ? (
            <p className="text-sm text-muted">Connect to the internet to use remote receivers.</p>
          ) : (
            <>
              <a href={card.page} className="text-sm text-gold underline" target="_blank" rel="noreferrer">
                Open {card.name} in its own page
              </a>
              <p className="text-sm text-muted">You hear their antenna. Disconnect when you leave. One listener slot.</p>
            </>
          )}
        </aside>

        <section className="flex min-w-0 flex-col gap-4">
          <TallyBoard
            activity={activity}
            ear={localOn ? "USB stick on this computer" : place ? `${name}, ${place}` : "No receiver open"}
            onListen={(hz, called) => {
              setHeard(called);
              if (earRef.current) {
                earRef.current.setFrequency(hz).catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not tune there."));
                earRef.current.setMode(modeForHz(hz));
                centerRef.current = hz;
                setCenterHz(hz);
                setOffsetHz(0);
              } else {
                retune(mhzText(hz));
              }
              setTune(mhzText(hz));
            }}
            onPin={(hz, called) => addFavorite(hz, called)}
          />
          <div className="rounded-2xl border border-muted/30 bg-surface p-4">
            <p className="text-sm text-muted">
              {status}
              {place ? ` · ${place}` : ""}
              {clients ? ` · ${clients} listeners` : ""}
            </p>
            <p className="font-mono text-5xl text-gold tabular-nums">{mhzText(tuned)}</p>
            <p className="text-sm text-muted">MHz · {heard || name} · {mod.toUpperCase()}</p>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-bg" aria-hidden="true">
              <div className="h-full bg-gold" style={{ width: `${meter * 100}%` }} />
            </div>
            <p className="mt-1 text-sm text-muted">
              {localOn && Number.isFinite(smeter) ? `${smeter.toFixed(0)} dB over the window` : Number.isFinite(smeter) ? `${smeter.toFixed(0)} dB` : "No meter yet"}
            </p>
          </div>

          <PartnerPanel
            offline={offline}
            heardAt={activity[0]?.t ?? 0}
            picture={{
              status,
              mhz: mhzText(tuned),
              mode: mod,
              label: heard || name,
              ear: localOn ? "USB stick on this computer" : place ? `${name} in ${place}` : "No receiver open",
              meter: Number.isFinite(smeter) ? `${smeter.toFixed(0)} dB` : "no meter",
              recent: activity.slice(0, 5).map((hit) => `${clock(hit.t)} ${mhzText(hit.hz)} ${hit.name}`),
            }}
          />

          <div className="flex gap-2 text-sm" role="group" aria-label="Spectrum view">
            {(["valley", "flat"] as const).map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={view === item}
                className={`min-h-9 rounded-lg border px-3 ${view === item ? "border-gold text-gold" : "border-muted/30 text-muted"}`}
                onClick={() => setView(item)}
              >
                {item === "valley" ? "Valley" : "Flat"}
              </button>
            ))}
          </div>
          {view === "valley" ? (
            <SpectrumValley binsRef={binsRef} centerHz={centerHz} bandwidthHz={bandwidthHz} offsetHz={offsetHz} />
          ) : (
            <Waterfall binsRef={binsRef} bandwidthHz={bandwidthHz} offsetHz={offsetHz} />
          )}

          {error ? <p className="rounded-xl border border-gold/50 bg-surface px-3 py-2 text-sm text-fg">{error}</p> : null}

          <div className="flex flex-wrap gap-2">
            {MODES.map((item) => (
              <button
                key={item}
                type="button"
                className={`min-h-11 rounded-xl border px-3 ${item === mod ? "border-gold text-gold" : "border-muted/30 text-fg"}`}
                onClick={() => {
                  setMod(item);
                  rxRef.current?.tune(rxRef.current.offsetHz, item);
                  if (item === "nfm" || item === "am" || item === "wfm") {
                    setLocalMode(item);
                    earRef.current?.setMode(item);
                  }
                }}
              >
                {item.toUpperCase()}
              </button>
            ))}
            <button
              type="button"
              className="min-h-11 rounded-xl bg-gold px-4 text-bg"
              onClick={() => void watchKeys()}
            >
              {scanning ? "Hold" : "Watch for key-ups"}
            </button>
            <button type="button" className="min-h-11 rounded-xl border border-muted/30 px-4 text-fg" onClick={() => void scanSaved()}>
              {scanning ? "Hold" : "Scan favorites"}
            </button>
            <button type="button" className="min-h-11 rounded-xl border border-gold px-4 text-gold" onClick={() => addFavorite(tuned, heard)}>
              Save this
            </button>
          </div>

          <label className="flex flex-col gap-1 text-sm text-muted">
            Key-up rise {lift} dB. Higher ignores weak spikes.
            <input type="range" min={6} max={24} value={lift} onChange={(event) => setLift(Number(event.target.value))} />
          </label>

          <label className="flex flex-col gap-1 text-sm text-muted">
            Remote squelch {squelch} dB. Used when scanning favorites on a remote receiver.
            <input
              type="range"
              min={-120}
              max={-30}
              value={squelch}
              onChange={(event) => setSquelch(Number(event.target.value))}
            />
          </label>

          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              if (localOn) void nudgeStick();
              else retune(tune);
            }}
          >
            <label className="flex flex-col gap-1 text-sm text-muted">
              Tune, MHz
              <input
                value={tune}
                onChange={(event) => setTune(event.target.value)}
                inputMode="decimal"
                className="min-h-11 rounded-xl border border-muted/30 bg-bg px-3 text-fg"
              />
            </label>
            <button type="submit" className="min-h-11 rounded-xl border border-muted/30 px-4 text-fg">
              Tune
            </button>
          </form>

          {profiles.length > 0 ? (
            <label className="flex flex-col gap-1 text-sm text-muted">
              Band on this receiver
              <select
                className="min-h-11 rounded-xl border border-muted/30 bg-bg px-3 text-fg"
                onChange={(event) => rxRef.current?.selectProfile(event.target.value)}
                defaultValue=""
              >
                <option value="" disabled>
                  Choose a profile
                </option>
                {profiles.map((profile) => (
                  <option key={profile.id} value={profile.id}>
                    {profile.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <div className="rounded-2xl border border-muted/30 bg-surface p-4">
            <h2 id="usb-receiver" tabIndex={-1} className="text-xs tracking-widest text-gold">USB RECEIVER</h2>
            <p className="mt-2 text-sm text-fg">{NESDR_MINI_2_PLUS.name}, or {RTLSDR_V4L.name} with the R828S tuner.</p>
            <p className="mt-1 text-sm text-muted">
              Both are receive-only RTL2832U sticks. Plug one in, then open it from Chrome or Edge. This preview frame cannot see USB.
              The app tunes 25 MHz to 1.75 GHz. The V4L can go lower in desktop software. That shortwave upconverter is not switched here.
            </p>
            <button type="button" className="mt-3 min-h-11 rounded-xl bg-gold px-4 text-bg" onClick={() => void openStick()}>
              {localOn ? "Reopen USB receiver" : "Open USB receiver"}
            </button>
            <ConnectGuide binsRef={binsRef} deviceOpen={localOn} />
          </div>

          <p className="text-sm text-muted">
            Receive only. This page does not transmit or jam. It will not demodulate cellular telephone bands, and it cannot see Bluetooth, Wi-Fi, or a phone's own radios.
          </p>

          <div className="rounded-2xl border border-muted/30 bg-surface p-4">
            <h2 className="text-xs tracking-widest text-gold">LAST 24 HOURS</h2>
            <p className="mt-2 text-sm text-muted">
              A key-up is a spike that rises out of the noise already on the screen. The watch holds there, plays it, and writes it down. Steady carriers, like a weather broadcast that never stops, are not counted.
            </p>
            {activity.length === 0 ? <p className="mt-2 text-sm text-muted">Nothing saved yet.</p> : null}
            <ul className="mt-3 flex flex-col gap-2">
              {busyPlaces(activity).map((place) => (
                <li key={place.hz} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="text-fg">
                    {place.name === "Unlisted" ? `${mhzText(place.hz)} MHz` : place.name} · {place.count} {place.count === 1 ? "time" : "times"} · {clock(place.last)}
                  </span>
                  <button type="button" className="min-h-11 rounded-xl border border-gold px-3 text-gold" onClick={() => addFavorite(place.hz, place.name)}>
                    Favorite
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-2xl border border-muted/30 bg-surface p-4">
            <h2 className="text-xs tracking-widest text-gold">FAVORITES</h2>
            {favorites.length === 0 ? <p className="mt-2 text-sm text-muted">Save a stop, then scan just those.</p> : null}
            <ul className="mt-2 flex flex-col gap-2">
              {favorites.map((item) => (
                <li key={item.hz} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <button
                    type="button"
                    className="min-h-11 text-left text-fg"
                    onClick={() => {
                      setTune(mhzText(item.hz));
                      setHeard(item.name);
                      setLocalMode(item.mode);
                      if (earRef.current) {
                        void earRef.current.setFrequency(item.hz);
                        earRef.current.setMode(item.mode);
                        centerRef.current = item.hz;
                        bandwidthRef.current = SAMPLE_RATE;
                        setCenterHz(item.hz);
                        setOffsetHz(0);
                        setBandwidthHz(SAMPLE_RATE);
                      } else {
                        retune(mhzText(item.hz));
                      }
                    }}
                  >
                    {item.name} · {mhzText(item.hz)} · {item.mode.toUpperCase()}
                  </button>
                  <button type="button" className="min-h-11 rounded-xl border border-muted/30 px-3 text-muted" onClick={() => dropFavorite(item.hz)}>
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <details className="rounded-2xl border border-muted/30 bg-surface p-4">
            <summary className="min-h-11 text-xs tracking-widest text-gold">KNOWN CHANNELS</summary>
            <p className="mt-2 text-sm text-muted">
              Unencrypted and published. 162.475 is the San Luis Valley weather transmitter on the National Weather Service sheet. 162.550 is the Denver-area one.
            </p>
            {KNOWN_BANKS.map((bank) => (
              <div key={bank} className="mt-3">
                <p className="text-sm text-muted">{bank}</p>
                <ul className="mt-1 flex flex-col gap-1">
                  {KNOWN.filter((item) => item.bank === bank).map((item) => (
                    <li key={item.hz} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <button
                        type="button"
                        className="min-h-11 text-left text-fg"
                        onClick={() => {
                          setTune(mhzText(item.hz));
                          setLocalMode(item.mode);
                          setHeard(item.name);
                          if (earRef.current) {
                            void earRef.current.setFrequency(item.hz);
                            earRef.current.setMode(item.mode);
                            centerRef.current = item.hz;
                            bandwidthRef.current = SAMPLE_RATE;
                            setCenterHz(item.hz);
                            setOffsetHz(0);
                            setBandwidthHz(SAMPLE_RATE);
                          } else {
                            retune(mhzText(item.hz));
                          }
                        }}
                      >
                        {item.name}
                      </button>
                      <button type="button" className="min-h-11 rounded-xl border border-gold px-3 text-gold" onClick={() => addFavorite(item.hz, item.name)}>
                        Favorite
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </details>

          <div>
            <h2 className="text-xs tracking-widest text-gold">HITS</h2>
            {hits.length === 0 ? <p className="text-sm text-muted">Key-ups from this visit show up here and in the 24-hour list.</p> : null}
            <ul className="mt-2 flex flex-col gap-1">
              {hits.map((hit) => (
                <li key={hit.id} className="text-sm text-fg">
                  {hit.mhz} MHz · {hit.db} dB · {hit.where}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
    </main>
  );
}
