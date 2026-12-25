import "./desk.css";

/** A few pages that fan out under the pointer. `count` decides how many, up to five. */
export function Pile({ count, className }: { count: number; className?: string }) {
  const n = Math.max(1, Math.min(5, count));
  return (
    <span className={className} aria-hidden>
      <span className="pile">
        {Array.from({ length: n }, (_, i) => (
          <i key={i} data-empty={count ? undefined : ""} style={{ "--n": i - (n - 1) / 2 } as React.CSSProperties} />
        ))}
      </span>
    </span>
  );
}
