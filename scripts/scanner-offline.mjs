import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { renderWebManifest } from "./grok-pwa-shared.mjs";

// Compile only public client assets into the worker. This includes lazy chunks
// such as the WebGPU renderer, even if the first visit used the flat display.
export function scannerOffline() {
  return {
    name: "scanner:offline",
    apply: "build",
    enforce: "post",
    generateBundle(_, bundle) {
      if (this.environment.name !== "client") return;
      const files = Object.keys(bundle)
        .filter((file) => file.startsWith("assets/") && !file.endsWith(".map"))
        .sort();
      if (!files.some((file) => file.endsWith(".js"))) this.error("Missing scanner client");
      const licenses = ["@fontsource-variable/fraunces", "@fontsource/ibm-plex-mono"]
        .map((pkg) => readFileSync("node_modules/" + pkg + "/LICENSE", "utf8"))
        .join("\n\n");
      const licensePath = "assets/font-licenses.txt";
      this.emitFile({ type: "asset", fileName: licensePath, source: licenses });
      files.push(licensePath);
      const icons = [
        "/favicon.svg",
        ...JSON.parse(renderWebManifest("")).icons.map((icon) => icon.src),
      ];
      const assets = [...files.map((file) => "/" + file), ...icons, "/__grok/manifest.webmanifest"];
      const worker = readFileSync(new URL("./scanner-worker.js", import.meta.url), "utf8");
      const hash = createHash("sha256")
        .update(worker)
        .update(licenses)
        .update(renderWebManifest(""));
      for (const path of icons) hash.update(readFileSync("public" + path));
      const version = hash.update(JSON.stringify(assets)).digest("hex").slice(0, 20);
      this.emitFile({
        type: "asset",
        fileName: "scanner-sw.js",
        source: `const BUILD = ${JSON.stringify({ version, assets })};\n${worker}`,
      });
    },
  };
}
