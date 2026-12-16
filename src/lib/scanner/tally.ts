import type { ActivityHit } from "@/lib/scanner/activity";

/** Hits are grouped into 5 kHz channels, the same buckets as the 24-hour list. */
export const CHANNEL_HZ = 5_000;
const MINUTE = 60_000;

export type ChannelNow = { hz: number; name: string; count: number; last: number; where: string };

export type Tally = {
  /** Channels with a key-up in the last `activeMs`. */
  activeNow: number;
  /** Key-ups logged in the last 15 minutes. */
  keyups15: number;
  /** Distinct channels with a key-up in the last 15 minutes. Not people: one channel can carry many. */
  channels15: number;
  /** Most recent channels first, last `recentMs` only. */
  recent: ChannelNow[];
};

export function channelOf(hz: number) {
  return Math.round(hz / CHANNEL_HZ) * CHANNEL_HZ;
}

export function tally(
  hits: ActivityHit[],
  now = Date.now(),
  activeMs = MINUTE,
  recentMs = 5 * MINUTE,
): Tally {
  let keyups15 = 0;
  const fifteen = new Set<number>();
  const active = new Set<number>();
  const recent = new Map<number, ChannelNow>();
  for (const hit of hits) {
    const age = now - hit.t;
    if (age < 0) continue;
    const ch = channelOf(hit.hz);
    if (age < 15 * MINUTE) {
      keyups15 += 1;
      fifteen.add(ch);
    }
    if (age < activeMs) active.add(ch);
    if (age < recentMs) {
      const found = recent.get(ch);
      if (!found)
        recent.set(ch, { hz: ch, name: hit.name, count: 1, last: hit.t, where: hit.where });
      else {
        found.count += 1;
        if (hit.t > found.last) {
          found.last = hit.t;
          found.name = hit.name || found.name;
          found.where = hit.where || found.where;
        }
      }
    }
  }
  return {
    activeNow: active.size,
    keyups15,
    channels15: fifteen.size,
    recent: [...recent.values()].sort((a, b) => b.last - a.last).slice(0, 6),
  };
}
