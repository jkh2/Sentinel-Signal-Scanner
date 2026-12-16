import { useEffect, useRef, type RefObject } from "react";
import { frameSignature } from "@/lib/scanner/valley";

export function Waterfall({
  binsRef,
  bandwidthHz,
  offsetHz,
}: {
  binsRef: RefObject<Float32Array | null>;
  bandwidthHz: number;
  offsetHz: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rows: Float32Array[] = [];
    let frame = 0;
    let lastRow = 0;
    let lastSig = Number.NaN;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const bins = binsRef.current;
      if (!bins || bins.length < 8) return;
      // A row is one new measurement. The USB ear reuses one array, so compare
      // contents, keep a copy, and never repeat a frozen frame as history.
      if (now - lastRow < 120) return;
      const sig = frameSignature(bins);
      if (sig === lastSig) return;
      lastSig = sig;
      lastRow = now;
      rows.push(Float32Array.from(bins));
      if (rows.length > 72) rows.shift();
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      if (width < 2 || height < 2) return;
      const dpr = window.devicePixelRatio || 1;
      const px = Math.floor(width * dpr);
      const py = Math.floor(height * dpr);
      if (canvas.width !== px || canvas.height !== py) {
        canvas.width = px;
        canvas.height = py;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const style = getComputedStyle(canvas);
      ctx.fillStyle = style.getPropertyValue("--color-bg").trim() || "#061018";
      ctx.fillRect(0, 0, width, height);
      const rowH = height / 72;
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        const y = height - (rows.length - r) * rowH;
        const step = width / row.length;
        for (let i = 0; i < row.length; i += 2) {
          const db = row[i];
          const t = Math.max(0, Math.min(1, (db + 115) / 85));
          const gold = style.getPropertyValue("--color-gold").trim() || "#e8b23a";
          ctx.globalAlpha = 0.2 + t * 0.8;
          ctx.fillStyle = gold;
          ctx.fillRect(i * step, y, Math.ceil(step * 2), Math.ceil(rowH + 0.5));
        }
      }
      ctx.globalAlpha = 1;
      if (bandwidthHz > 0) {
        const x = ((offsetHz + bandwidthHz / 2) / bandwidthHz) * width;
        ctx.strokeStyle = style.getPropertyValue("--color-fg").trim() || "#f4ead2";
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [binsRef, bandwidthHz, offsetHz]);

  return (
    <canvas
      ref={canvasRef}
      className="h-[clamp(18rem,52vh,34rem)] w-full rounded-xl border border-muted/30 bg-bg"
      aria-label="Live waterfall from the remote receiver"
    />
  );
}
