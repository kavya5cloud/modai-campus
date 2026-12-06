"use client";

import { useEffect, useRef } from "react";

/**
 * Procedural dithered landscape: layered misty hills, grass texture and a soft light source,
 * quantised to a moss palette with a 4x4 Bayer matrix. Deterministic for a given seed.
 */

const PALETTE: [number, number, number][] = [
  [52, 70, 45],
  [96, 120, 82],
  [150, 168, 128],
  [205, 214, 190],
  [240, 243, 234],
];

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

function hashSeed(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
}

function makeNoise(seed: number) {
  const perm = new Uint8Array(512);
  let s = Math.floor(seed * 1e9) || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const p = Array.from({ length: 256 }, (_, i) => i).sort(() => rnd() - 0.5);
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  const val = (x: number, y: number) => perm[(perm[x & 255] + y) & 511] / 255;
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const noise = (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const xf = smooth(x - xi), yf = smooth(y - yi);
    const a = val(xi, yi), b = val(xi + 1, yi), c = val(xi, yi + 1), d = val(xi + 1, yi + 1);
    return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
  };
  return (x: number, y: number, oct = 4) => {
    let sum = 0, amp = 0.5, f = 1;
    for (let i = 0; i < oct; i++) {
      sum += amp * noise(x * f, y * f);
      amp *= 0.5;
      f *= 2;
    }
    return sum;
  };
}

function render(canvas: HTMLCanvasElement, seed: string, pixel: number, light: number) {
  const w = Math.max(1, Math.floor(canvas.clientWidth / pixel));
  const h = Math.max(1, Math.floor(canvas.clientHeight / pixel));
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const r0 = hashSeed(seed);
  const fbm = makeNoise(r0);
  const sunX = 0.25 + r0 * 0.5;
  const sunY = 0.18 + ((r0 * 7) % 1) * 0.15;
  const aspect = w / h;
  const img = ctx.createImageData(w, h);
  const layers = [
    { base: 0.46, amp: 0.16, freq: 1.4, tone: 0.72 },
    { base: 0.58, amp: 0.14, freq: 2.2, tone: 0.5 },
    { base: 0.72, amp: 0.12, freq: 3.1, tone: 0.3 },
    { base: 0.86, amp: 0.1, freq: 4.4, tone: 0.14 },
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      // sky: bright, slightly darker towards the top, with drifting haze
      let lum = 0.8 + 0.1 * v + 0.12 * (fbm(u * 3 * aspect, v * 4 + 10) - 0.5) + 0.06 * (fbm(u * 40 * aspect, v * 40, 2) - 0.5);
      for (let i = 0; i < layers.length; i++) {
        const L = layers[i];
        const ridge = L.base + L.amp * (fbm(u * L.freq * aspect + i * 13.7, i * 3.1) - 0.5) * 2;
        if (v > ridge) {
          const depth = Math.min(1, (v - ridge) * 3);
          const grass = fbm(u * 60 * aspect, v * 90 + i * 5, 2) - 0.5;
          lum = L.tone + 0.12 * (1 - depth) + 0.22 * grass;
        }
      }
      // mist rising from the valleys
      lum += 0.18 * Math.max(0, 1 - Math.abs(v - 0.62) * 4) * fbm(u * 2 * aspect + 5, v * 2);
      // light source
      const dx = (u - sunX) * aspect, dy = v - sunY;
      lum += light * 0.32 * Math.exp(-(dx * dx + dy * dy) / 0.05) + light * 0.12 * Math.exp(-(dx * dx + dy * dy) / 0.5);
      lum = Math.min(1, Math.max(0, lum));
      const t = lum * (PALETTE.length - 1);
      const lo = Math.floor(t);
      const idx = Math.min(PALETTE.length - 1, t - lo > BAYER[(y % 4) * 4 + (x % 4)] ? lo + 1 : lo);
      const [r, g, b] = PALETTE[idx];
      const o = (y * w + x) * 4;
      img.data[o] = r;
      img.data[o + 1] = g;
      img.data[o + 2] = b;
      img.data[o + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

export function Dither({ seed = "modai", pixel = 2, light = 1, className }: { seed?: string; pixel?: number; light?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let frame = 0;
    const draw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => render(canvas, seed, pixel, light));
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => {
      ro.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [seed, pixel, light]);
  return <canvas ref={ref} aria-hidden className={className} style={{ imageRendering: "pixelated", display: "block" }} />;
}
