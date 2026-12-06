export function Logo({ size = 22 }: { size?: number }) {
  // Original mark: two knowledge nodes joined by a link, drawn as a fine outline.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="8.5" cy="9" r="5.25" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="15.5" cy="15" r="5.25" stroke="currentColor" strokeWidth="1.3" />
      <circle cx="12" cy="12" r="1.35" fill="currentColor" />
    </svg>
  );
}

export function Wordmark({ light }: { light?: boolean }) {
  return (
    <span className="flex items-center gap-3">
      <Logo size={26} />
      <span className={light ? "font-serif text-[1.35rem] leading-none text-white" : "font-serif text-[1.35rem] leading-none"}>MODAI</span>
    </span>
  );
}
