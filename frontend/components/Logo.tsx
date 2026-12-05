export function Logo({ size = 22 }: { size?: number }) {
  // Original mark: two overlapping knowledge "nodes" joined by a link.
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="var(--color-accent)" />
      <circle cx="9" cy="9.5" r="3" fill="#fff" />
      <circle cx="15.5" cy="15" r="3" fill="#fff" fillOpacity="0.72" />
      <path d="M11.2 11.6 13.4 13" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2">
      <Logo />
      <span className="text-[15px] font-semibold tracking-[0.08em]">MODAI</span>
    </span>
  );
}
