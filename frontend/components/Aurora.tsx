"use client";

import { useEffect, useRef } from "react";
import cx from "clsx";
import { mountField, type FieldPalette } from "@/lib/field";

/**
 * Soft, stippled light behind a surface. Deterministic for a given seed, so a workspace or workflow
 * always gets the same light. Falls back to a plain gradient where WebGL isn't available.
 */

// Dark to light and back, so bands of light always sit in shadow.
const PALETTES: FieldPalette[] = [
  ["#0e1a27", "#253f5a", "#4e6b8c", "#7f7ba3", "#b0917f"], // dusk
  ["#12211f", "#24514e", "#5f9088", "#b0a672", "#2b4a55"], // sea glass
  ["#1d1524", "#4c3a5e", "#a3708f", "#c9a57e", "#3a3350"], // plum
  ["#111a2c", "#2f4670", "#6f8abb", "#b3bfd4", "#3b4c70"], // blue hour
  ["#191b14", "#4a5239", "#a5694c", "#b9ab7a", "#36453c"], // moss and rust
];

function hash(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return h >>> 0;
}

export function Aurora({
  seed = "modai",
  palette,
  animated = true,
  freq,
  direct = false,
  className,
  children,
}: {
  seed?: string;
  /** Pick a palette by index instead of from the seed. */
  palette?: number;
  animated?: boolean;
  /** How tightly the bands of light repeat. */
  freq?: number;
  /** For one large field per page: draw straight to the screen rather than through the shared canvas. */
  direct?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const h = hash(seed);
  const index = (palette ?? h) % PALETTES.length;
  const tones = PALETTES[index];
  const offset = ((h >>> 8) % 1000) / 100;

  useEffect(() => {
    if (ref.current) return mountField(ref.current, { palette: PALETTES[index], seed: offset, animated, freq, direct });
  }, [index, offset, animated, freq, direct]);

  return (
    <div
      className={cx("overflow-hidden", !/\b(absolute|sticky|fixed)\b/.test(className ?? "") && "relative", className)}
      style={{ background: `linear-gradient(135deg, ${tones[0]}, ${tones[1]} 45%, ${tones[2]} 70%, ${tones[0]})` }}
    >
      <canvas ref={ref} aria-hidden className="field-canvas absolute inset-0 h-full w-full" />
      {children && <div className="relative h-full">{children}</div>}
    </div>
  );
}
