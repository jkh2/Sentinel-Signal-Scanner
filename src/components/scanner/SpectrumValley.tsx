import { useEffect, useRef, useState, type RefObject } from "react";
import { risingSpikes } from "@/lib/scanner/watch";
import { foldBins, frameSignature, levelRow, ValleyFloor } from "@/lib/scanner/valley";

/**
 * The spectrum as a valley. Every row is one fresh measurement from the receiver
 * (several frames inside one slot are max-combined). Rows only advance when the
 * receiver actually sends something new; if it stalls, a dark gap row is written
 * instead, so a frozen frame can never become a mountain range. Height is strength
 * above this window's floor. A gold column marks a detected rise: a bin that rose
 * out of its own baseline in the same measurement. That is all it claims.
 *
 * Governing rule (Astra, Dec 15 2026): every visible feature must answer
 * "what measurement put that there?"
 */

const COLS = 512;
const ROWS = 128;
const SLOT_MS = 100;
const STALL_MS = 600;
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
  const [rises, setRises] = useState(0);
  const [stalled, setStalled] = useState(false);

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

      // Two bytes per bin: R = height, G = 255 when measured, 0 when no data (gap or reset).
      const history = new Uint8Array(COLS * ROWS * 2);
      const tex = new THREE.DataTexture(
        history,
        COLS,
        ROWS,
        THREE.RGFormat,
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
      const sampleV = T.texture(tex, at).level(T.int(0));
      const sampleF = T.texture(tex, at);
      const measuredV = T.step(0.5, sampleV.g);
      const levelF = sampleF.r;
      const measuredF = T.smoothstep(0.35, 0.65, sampleF.g);

      const ground = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
      ground.positionNode = T.vec3(
        T.positionLocal.x,
        T.positionLocal.y,
        sampleV.r.mul(uAmp).mul(measuredV),
      );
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
      // Where nothing was measured: a faint hatch, never a height.
      const hatch = T.step(0.5, T.fract(T.uv().x.mul(160).add(T.uv().y.mul(90)))).mul(0.05);
      const nodata = T.color("#2a3440").mul(hatch.add(0.12));
      const fade = T.float(1).sub(age.mul(0.7));
      ground.colorNode = T.mix(nodata, tint.add(contour).add(lanes), measuredF).mul(fade);

      const terrain = new THREE.Mesh(
        new THREE.PlaneGeometry(WIDTH, DEPTH, COLS - 1, ROWS - 1),
        ground,
      );
      terrain.rotation.x = -Math.PI / 2;
      scene.add(terrain);

      // The tuned frequency: a thin lane down the valley.
      const laneMat = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
      laneMat.colorNode = T.color(fgHex);
      laneMat.opacityNode = T.float(0.55).mul(T.float(1).sub(T.uv().y.mul(0.85)));
      const lane = new THREE.Mesh(new THREE.PlaneGeometry(0.025, DEPTH), laneMat);
      lane.rotation.x = -Math.PI / 2;
      lane.position.y = 0.004;
      scene.add(lane);

      // Detected rises. Each column belongs to the row it was measured in and recedes with it.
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
        return { mesh, glow, hz: 0, row: 0, bornAt: 0, height: 1 };
      });
      let nextBeam = 0;

      let floor = new ValleyFloor();
      const row = new Uint8Array(COLS);
      let pending: Float32Array | null = null;
      let rowsWritten = 0;
      let head = 0;
      let baseline: Float32Array | null = null;
      let lastSig = Number.NaN;
      let lastFresh = 0;
      let slotStart = 0;
      let windowKey = "";
      let count = 0;
      let lastCount = 0;
      let wasStalled = false;

      const writeRow = (measured: boolean) => {
        head = (head + 1) % ROWS;
        rowsWritten += 1;
        const base = head * COLS * 2;
        for (let i = 0; i < COLS; i++) {
          history[base + i * 2] = measured ? row[i] : 0;
          history[base + i * 2 + 1] = measured ? 255 : 0;
        }
        tex.needsUpdate = true;
        uHead.value = (head + 0.5) / ROWS;
      };

      const resetHistory = () => {
        history.fill(0);
        tex.needsUpdate = true;
        floor = new ValleyFloor();
        baseline = null;
        pending = null;
        for (const b of beams) b.mesh.visible = false;
      };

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

      // Drag to look around. The camera never moves on its own.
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
      const rowDepth = DEPTH / ROWS;

      renderer.setAnimationLoop((now: number) => {
        const { centerHz: center, bandwidthHz: bw, offsetHz: off } = tuneRef.current;
        const bins = binsRef.current;

        // A new frequency window means the old rows describe somewhere else.
        const key = `${center}:${bw}`;
        if (key !== windowKey) {
          windowKey = key;
          resetHistory();
          lastSig = Number.NaN;
        }

        // Only a frame whose contents changed counts as a new measurement.
        if (bins && bins.length >= 16) {
          const sig = frameSignature(bins);
          if (sig !== lastSig) {
            lastSig = sig;
            lastFresh = now;
            const folded = foldBins(bins, COLS);
            if (!pending) pending = folded;
            else for (let i = 0; i < COLS; i++) pending[i] = Math.max(pending[i], folded[i]);

            if (bw > 0) {
              const found = risingSpikes(bins, baseline, center, bw, 9);
              baseline = found.baseline;
              for (const spike of found.spikes.slice(0, 3)) {
                const recent = beams.some(
                  (b) =>
                    b.mesh.visible && Math.abs(b.hz - spike.hz) < 12_500 && now - b.bornAt < 1500,
                );
                if (recent) continue;
                const beam = beams[nextBeam];
                nextBeam = (nextBeam + 1) % BEACONS;
                beam.hz = spike.hz;
                beam.row = rowsWritten + 1;
                beam.bornAt = now;
                beam.height = 0.5 + Math.min(1, spike.rise / 30) * 1.9;
                beam.mesh.visible = true;
                count += 1;
              }
            }
          }
        }

        if (now - slotStart >= SLOT_MS) {
          slotStart = now;
          if (pending) {
            floor.observe(pending);
            levelRow(pending, floor, row);
            writeRow(true);
            pending = null;
          } else if (lastFresh > 0 && now - lastFresh > STALL_MS) {
            writeRow(false);
          }
        }

        const isStalled = lastFresh > 0 && now - lastFresh > STALL_MS;
        if (isStalled !== wasStalled) {
          wasStalled = isStalled;
          setStalled(isStalled);
        }

        for (const beam of beams) {
          if (!beam.mesh.visible) continue;
          const rowsOld = rowsWritten - beam.row;
          const z = DEPTH / 2 - Math.max(0, rowsOld) * rowDepth;
          if (rowsOld >= ROWS || bw <= 0) {
            beam.mesh.visible = false;
            continue;
          }
          beam.mesh.position.set(xOf(beam.hz, center, bw), 0, z);
          beam.mesh.scale.set(1, beam.height, 1);
          const rise = Math.min(1, (now - beam.bornAt) / 250);
          beam.glow.value = 0.95 * rise * Math.max(0, 1 - rowsOld / ROWS);
        }

        lane.position.x = bw > 0 ? (off / bw) * WIDTH : 0;

        const r = 6.4;
        camera.position.set(Math.sin(yaw) * r, 2.3 + pitch * 4, Math.cos(yaw) * r - 0.4);
        camera.lookAt(look);
        renderer.render(scene, camera);

        if (count !== lastCount) {
          lastCount = count;
          setRises(count);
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
          aria-label="Spectrum valley: signal strength over frequency, older measurements receding into the distance"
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
          {rises > 0 ? ` · ${rises} detected rise${rises === 1 ? "" : "s"}` : ""}
          {stalled ? <span className="text-gold"> · no new data from the receiver</span> : null}
        </div>
      </div>
      <figcaption className="mt-2 text-xs text-muted">
        Each row is one measurement; older rows recede. Height is strength above this window&apos;s
        floor. Hatched rows mean the receiver sent nothing new. A gold column marks a detected rise
        out of the baseline, not proof of a transmitter. Changing the window starts a fresh valley.
        Drag to look around.
      </figcaption>
    </figure>
  );
}
