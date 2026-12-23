import cx from "clsx";

/**
 * Soft, grainy aurora light: a few large blurred colour fields over a dark ground, with film grain.
 * Deterministic for a given seed, so a workspace or workflow always gets the same light. Pure CSS.
 */

type Tone = [string, string, string];

// Muted, dusky palettes: lavender and peach, sea glass, plum and rose, dusk blue, moss and rust.
const PALETTES: Tone[] = [
  ["#8f86b8", "#c9a38a", "#4f6488"],
  ["#4f7f78", "#a7a874", "#2f4f5f"],
  ["#7d5a86", "#c58d9b", "#3d3f6e"],
  ["#5b6fa6", "#9fb3cf", "#2c3550"],
  ["#6c7a4e", "#b0764f", "#3b4a3a"],
];

function rng(seed: string) {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  let s = h >>> 0 || 1;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

export function Aurora({
  seed = "modai",
  palette,
  blur = 40,
  intensity = 1,
  animated = true,
  className,
  children,
}: {
  seed?: string;
  /** Pick a palette by index instead of from the seed. */
  palette?: number;
  /** Blur radius in px; smaller tiles look better with less. */
  blur?: number;
  intensity?: number;
  animated?: boolean;
  className?: string;
  children?: React.ReactNode;
}) {
  const r = rng(seed);
  const pick = Math.floor(r() * PALETTES.length);
  const tones = PALETTES[(palette ?? pick) % PALETTES.length];
  const blobs = tones.map((color, i) => ({
    color,
    x: 10 + r() * 80,
    y: 5 + r() * 80,
    w: 55 + r() * 45,
    h: 40 + r() * 40,
    rot: Math.round(r() * 180),
    delay: -Math.round(r() * 20) - i * 4,
  }));
  return (
    <div aria-hidden className={cx("grain relative overflow-hidden bg-[#16171b]", className)}>
      {blobs.map((b, i) => (
        <div
          key={i}
          className="aurora-blob absolute rounded-full"
          style={{
            left: `${b.x - b.w / 2}%`,
            top: `${b.y - b.h / 2}%`,
            width: `${b.w}%`,
            height: `${b.h}%`,
            background: `radial-gradient(closest-side, ${b.color}, transparent)`,
            opacity: Math.min(1, 0.75 * intensity),
            filter: `blur(${blur}px)`,
            transform: `rotate(${b.rot}deg)`,
            animation: animated ? `aurora-drift ${22 + i * 6}s ease-in-out ${b.delay}s infinite` : undefined,
          }}
        />
      ))}
      <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_50%_120%,rgb(10_10_12/0.75),transparent_60%)]" />
      {children && <div className="relative h-full">{children}</div>}
    </div>
  );
}
