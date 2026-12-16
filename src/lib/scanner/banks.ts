import type { LocalMode } from "@/lib/scanner/nesdr";

export type KnownChannel = {
  hz: number;
  mode: LocalMode;
  name: string;
  bank: string;
};

const NOAA: KnownChannel[] = [162.4, 162.425, 162.45, 162.475, 162.5, 162.525, 162.55].map((mhz) => ({
  hz: mhz * 1e6,
  mode: "nfm",
  bank: "Weather",
  name: mhz === 162.475 ? "NOAA San Luis Valley WXM-54" : mhz === 162.55 ? "NOAA Denver area" : `NOAA ${mhz.toFixed(3)}`,
}));

const CALLING: KnownChannel[] = [
  { hz: 146.52e6, mode: "nfm", name: "2 m calling", bank: "Calling" },
  { hz: 446.0e6, mode: "nfm", name: "70 cm calling", bank: "Calling" },
];

const AIR: KnownChannel[] = [
  { hz: 121.5e6, mode: "am", name: "Aviation emergency", bank: "Air" },
  { hz: 122.8e6, mode: "am", name: "Unicom", bank: "Air" },
  { hz: 122.9e6, mode: "am", name: "Multicom", bank: "Air" },
];

const GMRS: KnownChannel[] = [462.55, 462.575, 462.6, 462.625, 462.65, 462.675, 462.7, 462.725].map((mhz) => ({
  hz: mhz * 1e6,
  mode: "nfm",
  name: `GMRS ${mhz.toFixed(3)}`,
  bank: "GMRS",
}));

const MURS: KnownChannel[] = [
  { hz: 151.82e6, mode: "nfm", name: "MURS 151.820", bank: "MURS" },
  { hz: 151.88e6, mode: "nfm", name: "MURS 151.880", bank: "MURS" },
  { hz: 151.94e6, mode: "nfm", name: "MURS 151.940", bank: "MURS" },
  { hz: 154.57e6, mode: "nfm", name: "MURS 154.570", bank: "MURS" },
  { hz: 154.6e6, mode: "nfm", name: "MURS 154.600", bank: "MURS" },
];

export const KNOWN: KnownChannel[] = [...NOAA, ...CALLING, ...AIR, ...GMRS, ...MURS];

export const KNOWN_BANKS = ["Weather", "Calling", "Air", "GMRS", "MURS"] as const;

export function modeForHz(hz: number): LocalMode {
  const mhz = hz / 1e6;
  if (mhz >= 88 && mhz <= 108) return "wfm";
  if (mhz >= 118 && mhz < 137) return "am";
  return "nfm";
}

export function labelFor(hz: number, favorites: { hz: number; name: string }[] = []): string {
  const near = (other: number) => Math.abs(other - hz) <= 8_000;
  const saved = favorites.find((item) => near(item.hz));
  if (saved) return saved.name;
  const known = KNOWN.find((item) => near(item.hz));
  return known?.name ?? "";
}
