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
import { centerLift, emptyWatch, watchSpectrum, type WatchState } from "@/lib/scanner/watch";
import type { Observation } from "@/lib/scanner/observation";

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
  const obsRef = useRef<Observation | null>(null);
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
    rx.onObservation = (observation) => {
      obsRef.current = observation;
      binsRef.current = observation.bins;
      centerRef.current = observation.centerHz;
      bandwidthRef.current = observation.bandwidthHz;
    };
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
    let cursor: WatchState = emptyWatch();
    while (scanRef.current) {
      const next = obsRef.current;
      if (!next) {
        await wait(200);
        continue;
      }
      const result = watchSpectrum(cursor, next, liftRef.current, performance.now());
      cursor = result.state;
      if (result.event === "ignore") {
        await wait(200);
        continue;
      }
      if (result.event === "stalled") {
        earRef.current?.setVolume(0);
        rxRef.current?.setVolume(0);
        setStatus("Picture stalled");
        await wait(200);
        continue;
      }
      if (result.event === "release" || result.event === "quiet") {
        if (result.event === "release") {
          earRef.current?.setVolume(0);
          rxRef.current?.setVolume(0);
        }
        setStatus("Watching for a key-up");
        await wait(200);
        continue;
      }
      const center = next.centerHz;
      const mode = modeForHz(result.hz);
      const offset = result.hz - center;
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
      setCenterHz(center);
      if (result.event === "rise") {
        logStop(result.hz, result.riseDb, earRef.current ? "This antenna" : (rxRef.current?.name ?? "Remote"));
        setStatus("Listening");
      }
      await wait(200);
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
      ear.onObservation = (observation) => {
        obsRef.current = observation;
        binsRef.current = observation.bins;
        centerRef.current = observation.centerHz;
        bandwidthRef.current = observation.bandwidthHz;
      };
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

  const tuneTo = (hz: number, called: string, itemMode: LocalMode) => {
    setTune(mhzText(hz));
    setHeard(called);
    setLocalMode(itemMode);
    if (earRef.current) {
      void earRef.current.setFrequency(hz);
      earRef.current.setMode(itemMode);
      centerRef.current = hz;
      bandwidthRef.current = SAMPLE_RATE;
      setCenterHz(hz);
      setOffsetHz(0);
      setBandwidthHz(SAMPLE_RATE);
    } else {
      retune(mhzText(hz));
    }
  };
  const stalled = status === "Picture stalled";
  const receiverText = localOn ? "USB stick on this computer" : place ? `${name} · ${place}` : "No receiver open";
  const meterText =
    localOn && Number.isFinite(smeter)
      ? `${smeter.toFixed(0)} dB center lift over the window`
      : Number.isFinite(smeter)
        ? `${smeter.toFixed(0)} dB S-meter from ${name}`
        : "No meter yet";
  const card2 = "rounded-2xl border border-line bg-surface p-5";
  const drawer = "rounded-2xl border border-line bg-surface";
  const summary = "flex min-h-12 cursor-pointer items-center gap-3 px-5 py-3 font-medium text-fg";

  return (
    <main className="mx-auto flex min-h-screen max-w-6xl flex-col gap-4 overflow-x-hidden px-4 py-5">
      <header className="flex flex-wrap items-center gap-3">
        <img src={markUrl} alt="" className="h-10 w-10 rounded-lg" />
        <h1 className="font-display text-2xl text-fg">Signal Scanner</h1>
        <span className="flex-1" />
        <span className={`pill ${localOn ? "pill-live" : place ? "pill-remote" : ""}`}>
          <span className="dot" aria-hidden="true" />
          {receiverText}
        </span>
        <span className="pill">{offline ? "Offline" : "Online"}</span>
      </header>
      <OfflineStatus offline={offline} />

      <section className="hero" aria-label="Live spectrum">
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 pt-5">
          <div className="min-w-0">
            <p className={`text-sm ${stalled ? "text-amber" : "text-muted"}`} role="status">
              {status}
              {clients ? ` · ${clients} listeners` : ""}
            </p>
            <p className="font-mono text-5xl leading-none tracking-tight text-fg tabular-nums sm:text-6xl">
              {mhzText(tuned)}
              <span className="ml-2 text-xl text-muted">MHz</span>
            </p>
            <p className="mt-2 text-fg">
              {heard || name} · <span className="text-gold">{mod.toUpperCase()}</span>
            </p>
            <div className="mt-3 h-1.5 w-64 max-w-full overflow-hidden rounded-full bg-bg" aria-hidden="true">
              <div className="h-full rounded-full bg-gradient-to-r from-teal to-gold" style={{ width: `${meter * 100}%` }} />
            </div>
            <p className="mt-1 text-sm text-muted">{meterText}</p>
          </div>
          <div className="seg" role="group" aria-label="Spectrum view">
            {(["valley", "flat"] as const).map((item) => (
              <button key={item} type="button" aria-pressed={view === item} className={view === item ? "on" : ""} onClick={() => setView(item)}>
                {item === "valley" ? "Valley" : "Flat"}
              </button>
            ))}
          </div>
        </div>
        <div className="p-3">
          {view === "valley" ? (
            <SpectrumValley binsRef={binsRef} centerHz={centerHz} bandwidthHz={bandwidthHz} offsetHz={offsetHz} />
          ) : (
            <Waterfall binsRef={binsRef} bandwidthHz={bandwidthHz} offsetHz={offsetHz} />
          )}
        </div>
      </section>

      {error ? <p className="rounded-xl border border-amber/60 bg-surface px-4 py-3 text-sm text-fg">{error}</p> : null}

      <div className="flex flex-wrap items-end gap-2">
        <button type="button" className="btn btn-gold" onClick={() => void watchKeys()}>
          {scanning ? "Hold" : "Watch for key-ups"}
        </button>
        <button type="button" className="btn" onClick={() => void scanSaved()}>
          {scanning ? "Hold" : "Scan favorites"}
        </button>
        <button type="button" className="btn" onClick={() => addFavorite(tuned, heard)}>
          Save this
        </button>
        <div className="seg" role="group" aria-label="Mode">
          {MODES.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={item === mod}
              className={item === mod ? "on" : ""}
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
        </div>
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (localOn) void nudgeStick();
            else retune(tune);
          }}
        >
          <label className="sr-only" htmlFor="tune-mhz">
            Tune, MHz
          </label>
          <input
            id="tune-mhz"
            value={tune}
            onChange={(event) => setTune(event.target.value)}
            inputMode="decimal"
            placeholder="MHz"
            className="min-h-11 w-32 rounded-xl border border-line bg-bg px-3 font-mono text-fg"
          />
          <button type="submit" className="btn">
            Tune
          </button>
        </form>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <TallyBoard
          activity={activity}
          ear={receiverText}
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
        <div className="flex min-w-0 flex-col gap-4">
          <section className={card2}>
            <h2 className="font-display text-xl text-fg">Weather alerts</h2>
            <p className="mt-2 text-sm text-fg">Decoder not built yet.</p>
            <p className="mt-1 text-sm text-muted">
              Nothing is being checked for alerts. NOAA Weather Radio for the San Luis Valley is 162.475. Tune there to hear it.
            </p>
          </section>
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
        </div>
      </div>

      <details className={drawer} open={!localOn && !place}>
        <summary className={summary}>
          Remote receivers
          <span className="flex-1 text-right text-sm font-normal text-muted">{offline ? "Need internet" : `${RECEIVERS.length} public stations`}</span>
        </summary>
        <div className="flex flex-col gap-3 border-t border-line px-5 py-4">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {RECEIVERS.map((item) => (
              <button
                key={item.id}
                disabled={offline}
                type="button"
                onClick={() => {
                  setReceiverId(item.id);
                  void listen(item);
                }}
                className={`min-h-11 rounded-xl border px-3 py-2 text-left disabled:opacity-50 ${item.id === card.id ? "border-gold bg-bg" : "border-line"}`}
              >
                <span className="block text-fg">{item.name}</span>
                <span className="block text-sm text-muted">
                  {item.where}. {item.note}
                </span>
              </button>
            ))}
          </div>
          {offline ? (
            <p className="text-sm text-muted">Connect to the internet to use remote receivers.</p>
          ) : (
            <p className="text-sm text-muted">
              You hear their antenna. Disconnect when you leave. One listener slot.{" "}
              <a href={card.page} className="text-gold underline" target="_blank" rel="noreferrer">
                Open {card.name} in its own page
              </a>
            </p>
          )}
          {profiles.length > 0 ? (
            <label className="flex flex-col gap-1 text-sm text-muted">
              Band on this receiver
              <select
                className="min-h-11 rounded-xl border border-line bg-bg px-3 text-fg"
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
        </div>
      </details>

      <details className={drawer}>
        <summary className={summary}>
          <span id="usb-receiver" tabIndex={-1}>
            USB receiver
          </span>
          <span className="flex-1 text-right text-sm font-normal text-muted">{localOn ? "Open" : "Not open"}</span>
        </summary>
        <div className="border-t border-line px-5 py-4">
          <p className="text-sm text-fg">
            {NESDR_MINI_2_PLUS.name}, or {RTLSDR_V4L.name} with the R828S tuner.
          </p>
          <p className="mt-1 text-sm text-muted">
            Both are receive-only RTL2832U sticks. Plug one in, then open it from Chrome or Edge. This preview frame cannot see USB.
            The app tunes 25 MHz to 1.75 GHz. The V4L can go lower in desktop software. That shortwave upconverter is not switched here.
          </p>
          <button type="button" className="btn btn-gold mt-3" onClick={() => void openStick()}>
            {localOn ? "Reopen USB receiver" : "Open USB receiver"}
          </button>
          <ConnectGuide binsRef={binsRef} deviceOpen={localOn} />
        </div>
      </details>

      <details className={drawer}>
        <summary className={summary}>
          Favorites
          <span className="flex-1 text-right text-sm font-normal text-muted">{favorites.length} saved</span>
        </summary>
        <div className="border-t border-line px-5 py-4">
          {favorites.length === 0 ? <p className="text-sm text-muted">Save a stop, then scan just those.</p> : null}
          <ul className="flex flex-col gap-2">
            {favorites.map((item) => (
              <li key={item.hz} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <button type="button" className="min-h-11 text-left text-fg" onClick={() => tuneTo(item.hz, item.name, item.mode)}>
                  {item.name} · <span className="font-mono">{mhzText(item.hz)}</span> · {item.mode.toUpperCase()}
                </button>
                <button type="button" className="btn text-muted" onClick={() => dropFavorite(item.hz)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </div>
      </details>

      <details className={drawer}>
        <summary className={summary}>
          Last 24 hours
          <span className="flex-1 text-right text-sm font-normal text-muted">{activity.length} key-ups</span>
        </summary>
        <div className="border-t border-line px-5 py-4">
          <p className="text-sm text-muted">
            A key-up is a spike that rises out of the noise already on the screen. The watch holds there, plays it, and writes it down. Steady carriers, like a weather broadcast that never stops, are not counted.
          </p>
          {activity.length === 0 ? <p className="mt-2 text-sm text-muted">Nothing saved yet.</p> : null}
          <ul className="mt-3 flex flex-col gap-2">
            {busyPlaces(activity).map((busy) => (
              <li key={busy.hz} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="text-fg">
                  {busy.name === "Unlisted" ? `${mhzText(busy.hz)} MHz` : busy.name} · {busy.count} {busy.count === 1 ? "time" : "times"} · {clock(busy.last)}
                </span>
                <button type="button" className="btn text-gold" onClick={() => addFavorite(busy.hz, busy.name)}>
                  Favorite
                </button>
              </li>
            ))}
          </ul>
          {hits.length > 0 ? (
            <>
              <h3 className="mt-4 text-sm font-medium text-fg">This visit</h3>
              <ul className="mt-1 flex flex-col gap-1">
                {hits.map((hit) => (
                  <li key={hit.id} className="text-sm text-muted">
                    <span className="font-mono text-fg">{hit.mhz}</span> MHz · {hit.db} dB · {hit.where}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      </details>

      <details className={drawer}>
        <summary className={summary}>
          Known channels
          <span className="flex-1 text-right text-sm font-normal text-muted">Published, unencrypted</span>
        </summary>
        <div className="border-t border-line px-5 py-4">
          <p className="text-sm text-muted">
            162.475 is the San Luis Valley weather transmitter on the National Weather Service sheet. 162.550 is the Denver-area one.
          </p>
          {KNOWN_BANKS.map((bank) => (
            <div key={bank} className="mt-3">
              <p className="text-sm text-muted">{bank}</p>
              <ul className="mt-1 flex flex-col gap-1">
                {KNOWN.filter((item) => item.bank === bank).map((item) => (
                  <li key={item.hz} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    <button type="button" className="min-h-11 text-left text-fg" onClick={() => tuneTo(item.hz, item.name, item.mode)}>
                      {item.name}
                    </button>
                    <button type="button" className="btn text-gold" onClick={() => addFavorite(item.hz, item.name)}>
                      Favorite
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>

      <details className={drawer}>
        <summary className={summary}>Watch settings</summary>
        <div className="flex flex-col gap-4 border-t border-line px-5 py-4">
          <label className="flex flex-col gap-1 text-sm text-muted">
            Key-up rise {lift} dB. Higher ignores weak spikes.
            <input type="range" min={6} max={24} value={lift} onChange={(event) => setLift(Number(event.target.value))} />
          </label>
          <label className="flex flex-col gap-1 text-sm text-muted">
            Remote squelch {squelch} dB. Used when scanning favorites on a remote receiver.
            <input type="range" min={-120} max={-30} value={squelch} onChange={(event) => setSquelch(Number(event.target.value))} />
          </label>
        </div>
      </details>

      <p className="pb-6 text-sm text-muted">
        Receive only. This page does not transmit or jam. It will not demodulate cellular telephone bands, and it cannot see Bluetooth, Wi-Fi, or a phone's own radios.
      </p>
    </main>
  );
}
