import { useEffect, useState } from "react";

type Status = "checking" | "saved" | "unavailable";

async function checkShell(): Promise<Status> {
  if (!("serviceWorker" in navigator) || window.top !== window) return "unavailable";
  const registration = await navigator.serviceWorker.register("/scanner-sw.js", {
    scope: "/",
    updateViaCache: "none",
  });
  const worker = registration.active ?? registration.installing ?? registration.waiting;
  if (!worker) return "unavailable";

  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = window.setTimeout(() => finish("unavailable"), 45_000);
    function finish(status: Status) {
      clearTimeout(timer);
      worker!.removeEventListener("statechange", inspect);
      channel.port1.close();
      resolve(status);
    }
    function inspect() {
      if (worker!.state === "redundant") finish("unavailable");
      if (worker!.state === "activated") {
        worker!.postMessage("scanner-shell-status", [channel.port2]);
      }
    }
    channel.port1.onmessage = (event) => finish(event.data === true ? "saved" : "unavailable");
    worker.addEventListener("statechange", inspect);
    inspect();
  });
}

export function OfflineStatus({ offline }: { offline: boolean }) {
  const [status, setStatus] = useState<Status>("checking");

  useEffect(() => {
    if (import.meta.env.DEV) return;
    let active = true;
    checkShell().then(
      (result) => {
        if (active) setStatus(result);
      },
      () => {
        if (active) setStatus("unavailable");
      },
    );
    return () => {
      active = false;
    };
  }, [offline]);

  if (import.meta.env.DEV && !offline) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-muted/30 py-3 text-sm">
      <span role="status" className="text-gold">
        {offline ? "Offline · " : ""}
        {status === "saved"
          ? "Console saved on this device"
          : status === "checking"
            ? "Checking offline copy…"
            : "Offline copy unconfirmed"}
      </span>
      <span className="min-w-0 flex-1 basis-56 text-muted">
        {offline
          ? "Remote stations and OpenRouter need internet. USB and local Ollama can run here."
          : status === "unavailable"
            ? "Open the published site directly while online and reload to retry."
            : "Install from your browser menu or reopen this site in the same browser."}
      </span>
      <a className="text-gold underline" href="#usb-receiver">
        USB setup
      </a>
    </div>
  );
}
