import { useEffect, useState } from "react";
import type { ActivityHit } from "@/lib/scanner/activity";
import { tally } from "@/lib/scanner/tally";

/**
 * Counts from the key-up log this browser already keeps. Nothing is estimated:
 * every number is a count of logged rises, and a channel is not a person.
 */
export function TallyBoard({
  activity,
  ear,
  onListen,
  onPin,
}: {
  activity: ActivityHit[];
  ear: string;
  onListen: (hz: number, name: string) => void;
  onPin: (hz: number, name: string) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(id);
  }, []);

  const t = tally(activity, now);
  const tiles = [
    { label: "ACTIVE NOW", value: t.activeNow, note: "channels with a key-up in the last minute" },
    { label: "KEY-UPS", value: t.keyups15, note: "last 15 minutes" },
    { label: "CHANNELS", value: t.channels15, note: "last 15 minutes, not unique operators" },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-2xl border border-muted/30 bg-surface px-4 py-3">
            <p className="text-[11px] tracking-widest text-muted">{tile.label}</p>
            <p className="font-mono text-3xl text-fg tabular-nums">{tile.value}</p>
            <p className="text-xs text-muted">{tile.note}</p>
          </div>
        ))}
        <div className="rounded-2xl border border-muted/30 bg-surface px-4 py-3">
          <p className="text-[11px] tracking-widest text-muted">WHOSE ANTENNA</p>
          <p className="mt-1 text-sm text-gold">{ear}</p>
          <p className="text-xs text-muted">what you hear is what this antenna hears</p>
        </div>
      </div>

      {t.recent.length > 0 ? (
        <div className="rounded-2xl border border-muted/30 bg-surface p-4">
          <h2 className="text-xs tracking-widest text-gold">HEARD IN THE LAST FIVE MINUTES</h2>
          <ul className="mt-2 flex flex-col gap-2">
            {t.recent.map((ch) => {
              const ago = Math.max(0, Math.round((now - ch.last) / 1000));
              const label = ch.name && ch.name !== "Unlisted" ? ch.name : "Unlisted";
              return (
                <li
                  key={`${ch.where}|${ch.hz}`}
                  className="flex flex-wrap items-center justify-between gap-2 text-sm"
                >
                  <span>
                    <span className="font-mono text-gold">{(ch.hz / 1e6).toFixed(4)}</span>
                    <span className="text-fg"> MHz · {label}</span>
                    <span className="text-muted">
                      {" "}
                      · {ch.count} key-up{ch.count === 1 ? "" : "s"} ·{" "}
                      {ago < 60 ? `${ago}s` : `${Math.round(ago / 60)}m`} ago
                    </span>
                  </span>
                  <span className="flex gap-2">
                    <button
                      type="button"
                      className="min-h-9 rounded-lg bg-gold px-3 text-bg"
                      onClick={() => onListen(ch.hz, label)}
                    >
                      Listen
                    </button>
                    <button
                      type="button"
                      className="min-h-9 rounded-lg border border-gold px-3 text-gold"
                      onClick={() => onPin(ch.hz, label)}
                    >
                      Pin
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
