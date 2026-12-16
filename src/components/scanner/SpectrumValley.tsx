import { useEffect, useRef, useState, type RefObject } from "react";
import { risingSpikes } from "@/lib/scanner/watch";
import { foldBins, levelRow, ValleyFloor } from "@/lib/scanner/valley";

/**
 * The spectrum as a valley. Each row is one measured spectrum; rows drift back
 * into the distance as time passes. Height is strength above this window's floor.
 * A gold column rises only where risingSpikes found a key-up in the same bins.
 * Nothing here is drawn that the receiver did not hand us.
 */

const COLS = 512;
const ROWS = 128;
const ROW_MS = 100;
const WIDTH = 10;
const DEPTH = 7;
const AMP = 1.7;
const BEACONS = 24;

type Props = {
  binsRef: RefObject<Float32Array | null>;
  centerHz: number;
  bandwidthHz: number;
  offsetHz: number;
};

type Backend = "starting" | "webgpu" | "webgl2" | "none";

export function SpectrumValley({ binsRef, centerHz, bandwidthHz, offsetHz }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const tuneRef = useRef({ centerHz, bandwidthHz, offsetHz });
  const [backend, setBackend] = useState<Backend>("starting");
  const [keyups, setKeyups] = useState(0);

  useEffect(() => {
    tuneRef.current = { centerHz, bandwidthHz, offsetHz };
  }, [centerHz, bandwidthHz, offsetHz]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let disposed = false;
    let cleanup = () => {};

    (async () => {
      const THREE = await import("three/webgpu");
      const T = await import("three/tsl");
      if (disposed) return;

      const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      const renderer = new THREE.WebGPURenderer({ antialias: true, alpha: false });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      try {
        await renderer.init();
      } catch {
        setBackend("none");
        return;
      }
      if (disposed) {
        renderer.dispose();
        return;
      }
      const isGpu = Boolean((renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend);
      setBackend(isGpu ? "webgpu" : "webgl2");

      const css = getComputedStyle(host);
      const bgHex = css.getPropertyValue("--color-bg").trim() || "#061018";
      const goldHex = css.getPropertyValue("--color-gold").trim() || "#e8b23a";
      const fgHex = css.getPropertyValue("--color-fg").trim() || "#f4ead2";

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(bgHex);
      scene.fog = new THREE.Fog(bgHex, 6, 13);

      const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 60);
      const look = new THREE.Vector3(0, 0.1, -1.4);

      // History of measured rows, one byte per bin. The newest row is at `head`.
      const history = new Uint8Array(COLS * ROWS);
      const tex = new THREE.DataTexture(
        history,
        COLS,
        ROWS,
        THREE.RedFormat,
        THREE.UnsignedByteType,
      );
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearFilter;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.needsUpdate = true;

      const uHead = T.uniform(0.5 / ROWS);
      const uAmp = T.uniform(AMP);
      const age = T.uv().y;
      const rowV = T.fract(uHead.sub(age.mul(1 - 1 / ROWS)));
      const at = T.vec2(T.uv().x, rowV);
      const levelV = T.texture(tex, at).level(T.int(0)).r;
      const levelF = T.texture(tex, at).r;

      const ground = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
      ground.positionNode = T.vec3(T.positionLocal.x, T.positionLocal.y, levelV.mul(uAmp));
      const deep = T.color(bgHex);
      const teal = T.color("#14566a");
      const gold = T.color(goldHex);
      const hot = T.color("#fff6dc");
      let tint = T.mix(deep, teal, T.smoothstep(0.02, 0.32, levelF));
      tint = T.mix(tint, gold, T.smoothstep(0.38, 0.78, levelF));
      tint = T.mix(tint, hot, T.smoothstep(0.84, 1.0, levelF));
      const contour = T.smoothstep(0.9, 1.0, T.fract(levelF.mul(9)))
        .mul(T.smoothstep(0.05, 0.2, levelF))
        .mul(0.22);
      const lanes = T.smoothstep(0.985, 1.0, T.fract(T.uv().x.mul(20))).mul(0.06);
      const fade = T.float(1).sub(age.mul(0.7));
      ground.colorNode = tint.add(contour).add(lanes).mul(fade);

      const terrain = new THREE.Mesh(
        new THREE.PlaneGeometry(WIDTH, DEPTH, COLS - 1, ROWS - 1),
        ground,
      );
      terrain.rotation.x = -Math.PI / 2;
      scene.add(terrain);

      // The tuned frequency: a thin gold lane down the valley.
      const laneMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
      laneMat.colorNode = T.color(fgHex);
      laneMat.opacityNode = T.float(0.55).mul(T.float(1).sub(T.uv().y.mul(0.85)));
      const lane = new THREE.Mesh(new THREE.PlaneGeometry(0.025, DEPTH), laneMat);
      lane.rotation.x = -Math.PI / 2;
      lane.position.y = 0.004;
      scene.add(lane);

      // Key-up columns. Each one is born at the front edge and rides its row into the past.
      const beamGeo = new THREE.CylinderGeometry(0.035, 0.035, 1, 10, 1, true);
      beamGeo.translate(0, 0.5, 0);
      const beams = Array.from({ length: BEACONS }, () => {
        const mat = new THREE.MeshBasicNodeMaterial({
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const glow = T.uniform(0);
        mat.colorNode = gold;
        mat.opacityNode = glow.mul(T.float(1).sub(T.uv().y).pow(1.4));
        const mesh = new THREE.Mesh(beamGeo, mat);
        mesh.visible = false;
        scene.add(mesh);
        return { mesh, glow, hz: 0, born: 0, height: 1 };
      });
      let nextBeam = 0;

      const floor = new ValleyFloor();
      const row = new Uint8Array(COLS);
      let head = 0;
      let baseline: Float32Array | null = null;
      let lastRow = 0;
      let count = 0;
      let lastCount = 0;

      const resize = () => {
        const w = host.clientWidth;
        const h = host.clientHeight;
        if (w < 2 || h < 2) return;
        renderer.setSize(w, h, false);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };
      host.appendChild(renderer.domElement);
      // Absolute, so the canvas can never push its box taller (no resize feedback loop).
      Object.assign(renderer.domElement.style, {
        position: "absolute",
        inset: "0",
        width: "100%",
        height: "100%",
        display: "block",
      });
      const observer = new ResizeObserver(resize);
      observer.observe(host);
      resize();

      // Gentle drag to look around; no library needed for this much.
      let yaw = 0;
      let pitch = 0;
      let drag: { x: number; y: number; yaw: number; pitch: number } | null = null;
      const el = renderer.domElement;
      const down = (e: PointerEvent) => {
        drag = { x: e.clientX, y: e.clientY, yaw, pitch };
        el.setPointerCapture(e.pointerId);
      };
      const move = (e: PointerEvent) => {
        if (!drag) return;
        yaw = Math.max(-0.7, Math.min(0.7, drag.yaw - (e.clientX - drag.x) * 0.004));
        pitch = Math.max(-0.25, Math.min(0.45, drag.pitch + (e.clientY - drag.y) * 0.003));
      };
      const up = () => {
        drag = null;
      };
      el.addEventListener("pointerdown", down);
      el.addEventListener("pointermove", move);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);

      const xOf = (hz: number, center: number, bw: number) => ((hz - center) / bw) * WIDTH;
      const rowsPerSecond = 1000 / ROW_MS;
      const travel = DEPTH / (ROWS / rowsPerSecond);

      renderer.setAnimationLoop((now: number) => {
        const { centerHz: center, bandwidthHz: bw, offsetHz: off } = tuneRef.current;
        const bins = binsRef.current;

        if (bins && bins.length >= 16 && now - lastRow >= ROW_MS) {
          lastRow = now;
          const folded = foldBins(bins, COLS);
          floor.observe(folded);
          levelRow(folded, floor, row);
          head = (head + 1) % ROWS;
          history.set(row, head * COLS);
          tex.needsUpdate = true;
          uHead.value = (head + 0.5) / ROWS;

          if (bw > 0) {
            const found = risingSpikes(bins, baseline, center, bw, 9);
            baseline = found.baseline;
            for (const spike of found.spikes.slice(0, 3)) {
              const recent = beams.some(
                (b) => b.mesh.visible && Math.abs(b.hz - spike.hz) < 12_500 && now - b.born < 1500,
              );
              if (recent) continue;
              const beam = beams[nextBeam];
              nextBeam = (nextBeam + 1) % BEACONS;
              beam.hz = spike.hz;
              beam.born = now;
              beam.height = 0.5 + Math.min(1, spike.rise / 30) * 1.9;
              beam.mesh.visible = true;
              count += 1;
            }
          }
        }

        for (const beam of beams) {
          if (!beam.mesh.visible) continue;
          const secs = (now - beam.born) / 1000;
          const z = DEPTH / 2 - secs * travel;
          if (z < -DEPTH / 2 || bw <= 0) {
            beam.mesh.visible = false;
            continue;
          }
          beam.mesh.position.set(xOf(beam.hz, center, bw), 0, z);
          beam.mesh.scale.set(1, beam.height, 1);
          const rise = Math.min(1, secs * 4);
          beam.glow.value = 0.95 * rise * Math.max(0, 1 - secs / (ROWS / rowsPerSecond));
        }

        lane.position.x = bw > 0 ? (off / bw) * WIDTH : 0;

        const drift = reduceMotion ? 0 : Math.sin(now / 9000) * 0.12;
        const r = 6.4;
        const a = yaw + drift;
        camera.position.set(Math.sin(a) * r, 2.3 + pitch * 4, Math.cos(a) * r - 0.4);
        camera.lookAt(look);
        renderer.render(scene, camera);

        if (count !== lastCount) {
          lastCount = count;
          setKeyups(count);
        }
      });

      cleanup = () => {
        renderer.setAnimationLoop(null);
        observer.disconnect();
        el.removeEventListener("pointerdown", down);
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
        terrain.geometry.dispose();
        ground.dispose();
        lane.geometry.dispose();
        laneMat.dispose();
        beamGeo.dispose();
        for (const b of beams) (b.mesh.material as { dispose(): void }).dispose();
        tex.dispose();
        renderer.dispose();
        el.remove();
      };
    })();

    return () => {
      disposed = true;
      cleanup();
    };
  }, [binsRef]);

  const left = bandwidthHz > 0 ? (centerHz - bandwidthHz / 2) / 1e6 : null;
  const right = bandwidthHz > 0 ? (centerHz + bandwidthHz / 2) / 1e6 : null;

  return (
    <figure className="m-0">
      <div className="relative">
        <div
          ref={hostRef}
          className="relative h-72 w-full cursor-grab overflow-hidden rounded-xl border border-muted/30 bg-bg active:cursor-grabbing"
          role="img"
          aria-label="Spectrum valley: signal strength over frequency, with time receding into the distance"
        />
        {backend === "none" ? (
          <p className="absolute inset-0 grid place-items-center text-sm text-muted">
            This browser cannot draw the valley. The flat waterfall still works.
          </p>
        ) : null}
        <div className="pointer-events-none absolute inset-x-3 bottom-2 flex justify-between font-mono text-[11px] text-muted">
          <span>{left !== null ? `${left.toFixed(3)} MHz` : ""}</span>
          <span className="text-gold">
            {centerHz > 0 ? `${((centerHz + offsetHz) / 1e6).toFixed(4)} MHz` : ""}
          </span>
          <span>{right !== null ? `${right.toFixed(3)} MHz` : ""}</span>
        </div>
        <div className="pointer-events-none absolute left-3 top-2 font-mono text-[11px] text-muted">
          {backend === "webgpu"
            ? "WebGPU"
            : backend === "webgl2"
              ? "WebGL 2"
              : backend === "starting"
                ? "…"
                : ""}
          {keyups > 0 ? ` · ${keyups} key-up${keyups === 1 ? "" : "s"} seen` : ""}
        </div>
      </div>
      <figcaption className="mt-2 text-xs text-muted">
        Height is strength above this window&apos;s floor. Near is now; far is about thirteen
        seconds ago. A gold column means the spectrum rose out of its own baseline there. Drag to
        look around.
      </figcaption>
    </figure>
  );
}
