export type Favorite = {
  hz: number;
  mode: "nfm" | "am" | "wfm";
  name: string;
};

export type ActivityHit = {
  t: number;
  hz: number;
  db: number;
  name: string;
  where: string;
};

const FAVORITES = "sentinel-favorites";
const ACTIVITY = "sentinel-activity";
const DAY = 24 * 60 * 60 * 1000;
const CAP = 400;

function read<T>(key: string, fallback: T): T {
  if (typeof localStorage === "undefined") return fallback;
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "");
    return Array.isArray(parsed) ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown) {
  if (typeof localStorage === "undefined") return;
  localStorage.setItem(key, JSON.stringify(value));
}

export function loadFavorites(): Favorite[] {
  return read<Favorite[]>(FAVORITES, []).filter((item) => item && typeof item.hz === "number" && item.name);
}

export function saveFavorites(items: Favorite[]) {
  write(FAVORITES, items);
}

export function loadActivity(now = Date.now()): ActivityHit[] {
  const fresh = read<ActivityHit[]>(ACTIVITY, []).filter((item) => item && now - item.t < DAY && typeof item.hz === "number");
  write(ACTIVITY, fresh);
  return fresh.sort((a, b) => b.t - a.t);
}

export function rememberHit(hit: ActivityHit, now = Date.now()): ActivityHit[] {
  const next = [hit, ...loadActivity(now)].slice(0, CAP);
  write(ACTIVITY, next);
  return next;
}

export type BusyPlace = { hz: number; name: string; count: number; last: number };

export function busyPlaces(hits: ActivityHit[], now = Date.now()): BusyPlace[] {
  const buckets = new Map<number, BusyPlace>();
  for (const hit of hits) {
    if (now - hit.t >= DAY) continue;
    const hz = Math.round(hit.hz / 5_000) * 5_000;
    const found = buckets.get(hz);
    if (!found) buckets.set(hz, { hz, name: hit.name, count: 1, last: hit.t });
    else {
      found.count += 1;
      if (hit.t > found.last) {
        found.last = hit.t;
        if (hit.name) found.name = hit.name;
      }
    }
  }
  return [...buckets.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, 8);
}
