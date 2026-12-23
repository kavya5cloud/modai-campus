/* eslint-disable @next/next/no-img-element */

/** The modAI wordmark (supplied artwork, white on the dark theme; pass light={false} for the black version). Height drives size; width follows the 254:73 artwork. */
export function BrandLogo({ height = 22, light = true, className }: { height?: number; light?: boolean; className?: string }) {
  return (
    <img
      src={light ? "/brand/modai-logo-white.png" : "/brand/modai-logo-black.png"}
      alt="modAI"
      width={Math.round((height * 254) / 73)}
      height={height}
      className={className}
      style={{ height, width: "auto", maxWidth: "none", alignSelf: "flex-start", flex: "none" }}
    />
  );
}

export function Wordmark({ light = true }: { light?: boolean }) {
  return <BrandLogo height={26} light={light} />;
}

/** Small square avatar for a workspace, from its first letter. */
export function WorkspaceMark({ name, size = 26 }: { name: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="flex shrink-0 items-center justify-center rounded-[3px] border border-line font-mono text-[11px] uppercase text-muted"
      style={{ width: size, height: size }}
    >
      {name.trim()[0] ?? "·"}
    </span>
  );
}
