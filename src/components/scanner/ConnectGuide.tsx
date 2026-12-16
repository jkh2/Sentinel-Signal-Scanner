import { useEffect, useState, type RefObject } from "react";
import { connectChain, detectOs, type HostOs, type Step } from "@/lib/scanner/connect";
import { frameSignature } from "@/lib/scanner/valley";

const SETUP: Record<
  "windows" | "linux" | "other",
  { title: string; steps: string[]; note?: string }
> = {
  windows: {
    title: "Windows: one-time driver swap with Zadig",
    steps: [
      "Plug the stick in. Windows may load a TV-tuner driver; that driver keeps the browser out.",
      "Download Zadig from zadig.akeo.ie and run it.",
      "Options menu: tick List All Devices.",
      "Pick Bulk-In, Interface (Interface 0). The USB ID box must read 0BDA 2838 (or 0BDA 2832).",
      "Set the target driver to WinUSB and press Replace Driver. Then unplug the stick and plug it back in.",
    ],
    note: "Only change the Realtek device. If the USB ID is not 0BDA 2838 or 0BDA 2832, stop: that is a different device, such as a keyboard or mouse.",
  },
  linux: {
    title: "Linux: let the browser have the stick",
    steps: [
      "Stop the TV-tuner module from claiming it: echo 'blacklist dvb_usb_rtl28xxu' | sudo tee /etc/modprobe.d/rtl-sdr-blacklist.conf",
      'Give your user access: echo \'SUBSYSTEM=="usb", ATTRS{idVendor}=="0bda", ATTRS{idProduct}=="2838", MODE="0666"\' | sudo tee /etc/udev/rules.d/20-rtlsdr.rules',
      "Reload: sudo udevadm control --reload-rules, then unplug the stick and plug it back in (or reboot).",
    ],
  },
  other: {
    title: "macOS, ChromeOS and Android: usually nothing to install",
    steps: [
      "Use Chrome or Edge (Chrome on Android, with a USB OTG adapter).",
      "Screw the antenna on, plug the stick in, then press Open USB receiver below.",
    ],
  },
};

function setupFor(os: HostOs) {
  if (os === "windows") return SETUP.windows;
  if (os === "linux") return SETUP.linux;
  return SETUP.other;
}

const DOT: Record<Step["state"], string> = {
  ok: "bg-gold",
  waiting: "bg-fg/60",
  blocked: "bg-muted/40",
};

export function ConnectGuide({
  binsRef,
  deviceOpen,
}: {
  binsRef: RefObject<Float32Array | null>;
  deviceOpen: boolean;
}) {
  const [os, setOs] = useState<HostOs>("unknown");
  const [env, setEnv] = useState({ hasWebUsb: false, secure: false });
  const [live, setLive] = useState({ sinceFreshMs: Number.POSITIVE_INFINITY, spreadDb: 0 });

  useEffect(() => {
    setOs(detectOs(navigator.userAgent, navigator.platform));
    setEnv({ hasWebUsb: "usb" in navigator, secure: window.isSecureContext });
  }, []);

  useEffect(() => {
    let lastSig = Number.NaN;
    let lastFresh = 0;
    const id = window.setInterval(() => {
      const bins = deviceOpen ? binsRef.current : null;
      let spreadDb = 0;
      if (bins && bins.length > 16) {
        const sig = frameSignature(bins);
        if (sig !== lastSig) {
          lastSig = sig;
          lastFresh = performance.now();
        }
        const sorted = Array.from(bins)
          .filter(Number.isFinite)
          .sort((a, b) => a - b);
        if (sorted.length) spreadDb = sorted[sorted.length - 1] - sorted[sorted.length >> 1];
      }
      setLive({
        sinceFreshMs: lastFresh ? performance.now() - lastFresh : Number.POSITIVE_INFINITY,
        spreadDb,
      });
    }, 300);
    return () => window.clearInterval(id);
  }, [binsRef, deviceOpen]);

  const chain = connectChain({ ...env, deviceOpen, ...live });
  const setup = setupFor(os);

  return (
    <details className="mt-3 rounded-xl border border-muted/30 bg-bg p-3" open={!deviceOpen}>
      <summary className="cursor-pointer text-sm text-gold">
        First time with a stick? Connect guide
      </summary>
      <div className="mt-3 flex flex-wrap gap-2 text-xs" role="group" aria-label="Your computer">
        {(["windows", "linux", "mac"] as const).map((item) => (
          <button
            key={item}
            type="button"
            aria-pressed={setupFor(os) === setupFor(item)}
            className={`min-h-8 rounded-lg border px-2 ${setupFor(os) === setupFor(item) ? "border-gold text-gold" : "border-muted/30 text-muted"}`}
            onClick={() => setOs(item)}
          >
            {item === "windows"
              ? "Windows"
              : item === "linux"
                ? "Linux"
                : "Mac / ChromeOS / Android"}
          </button>
        ))}
      </div>
      <p className="mt-3 text-sm text-fg">{setup.title}</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted">
        {setup.steps.map((step) => (
          <li key={step} className="break-words">
            {step}
          </li>
        ))}
      </ol>
      {setup.note ? <p className="mt-2 text-xs text-gold">{setup.note}</p> : null}

      <h3 className="mt-4 text-xs tracking-widest text-gold">
        CHECKS, FROM WHAT THIS PAGE CAN SEE
      </h3>
      <ul className="mt-2 flex flex-col gap-1.5">
        {chain.map((step) => (
          <li key={step.id} className="flex items-start gap-2 text-sm">
            <span
              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${DOT[step.state]}`}
              aria-hidden="true"
            />
            <span>
              <span className={step.state === "ok" ? "text-fg" : "text-muted"}>{step.label}</span>
              <span className="text-muted"> · {step.detail}</span>
            </span>
          </li>
        ))}
        <li className="flex items-start gap-2 text-sm">
          <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-muted/40" aria-hidden="true" />
          <span className="text-muted">
            Audio · The page can play sound, but it cannot hear your speakers. Listen for it
            yourself.
          </span>
        </li>
      </ul>
      <p className="mt-3 text-xs text-muted">
        The remote receivers on the left are other people&apos;s antennas. If the stick fails, this
        page does not quietly switch you to one.
      </p>
    </details>
  );
}
