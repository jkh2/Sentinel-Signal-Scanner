/**
 * What a first-time stick owner needs before the browser can open the dongle,
 * and a chain of checks that each rest on something the page actually measured.
 * Driver facts: jtarrio/radioreceiver help.html (the WebUSB driver's own author):
 * Windows needs a WinUSB driver installed with Zadig; Linux may need raw USB access;
 * macOS, Android and ChromeOS usually work out of the box.
 */

export type HostOs = "windows" | "linux" | "mac" | "android" | "chromeos" | "ios" | "unknown";

export function detectOs(userAgent: string, platform = ""): HostOs {
  const ua = `${userAgent} ${platform}`.toLowerCase();
  if (/cros/.test(ua)) return "chromeos";
  if (/android/.test(ua)) return "android";
  if (/iphone|ipad|ipod/.test(ua)) return "ios";
  if (/windows|win32|win64/.test(ua)) return "windows";
  if (/mac os|macintosh|macintel/.test(ua)) return "mac";
  if (/linux|x11/.test(ua)) return "linux";
  return "unknown";
}

export type Step = {
  id: string;
  label: string;
  state: "ok" | "waiting" | "blocked";
  detail: string;
};

export type ChainInput = {
  hasWebUsb: boolean;
  secure: boolean;
  deviceOpen: boolean;
  /** ms since the last frame whose contents changed; Infinity if none yet. */
  sinceFreshMs: number;
  /** dB spread between the strongest and the median bin of the newest frame. */
  spreadDb: number;
};

/** Each step is ok only if the one before it is ok and its own evidence is present. */
export function connectChain(input: ChainInput): Step[] {
  const steps: Step[] = [];
  const push = (id: string, label: string, ok: boolean, okText: string, waitText: string) => {
    const before = steps.length === 0 || steps[steps.length - 1].state === "ok";
    steps.push({
      id,
      label,
      state: before ? (ok ? "ok" : "waiting") : "blocked",
      detail: before ? (ok ? okText : waitText) : "Waiting on the step above.",
    });
  };
  push(
    "browser",
    "Browser",
    input.hasWebUsb && input.secure,
    "This browser can reach USB devices.",
    input.hasWebUsb
      ? "USB needs a secure page (https or localhost)."
      : "Use Chrome or Edge on a computer, or Chrome on Android. Firefox and Safari cannot open USB devices.",
  );
  push(
    "device",
    "Device",
    input.deviceOpen,
    "The stick is open.",
    "Press Open USB receiver and pick the Realtek device (0bda:2838 or 0bda:2832).",
  );
  push(
    "samples",
    "Samples",
    input.sinceFreshMs < 1500,
    "New measurements are arriving.",
    Number.isFinite(input.sinceFreshMs)
      ? "No new samples for over a second. Check the cable and the USB port."
      : "No samples yet.",
  );
  push(
    "spectrum",
    "Spectrum",
    input.spreadDb > 3,
    "The spectrum has shape: the tuner is working.",
    "The spectrum is flat. Check the antenna is screwed on, then try a busier frequency.",
  );
  push(
    "signal",
    "Signal",
    input.spreadDb > 15,
    "Something stands well above the floor here.",
    "Nothing strong in this window yet. Try a local FM broadcast station (88 to 108 MHz, wide FM).",
  );
  return steps;
}
