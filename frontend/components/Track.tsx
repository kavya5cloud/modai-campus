/** A workflow's steps as a line. Pointing at it runs a mark from the first step to the last. */
export function Track({ steps }: { steps: string[] }) {
  return (
    <span className="track relative flex w-full justify-between" style={{ "--steps": steps.length } as React.CSSProperties}>
      {steps.length > 1 && <span className="absolute left-2 right-2 top-[7px] h-0.5 bg-line-strong"><span className="block h-full origin-left scale-x-0 bg-marker transition-transform duration-[900ms] group-hover:scale-x-100" /></span>}
      {steps.map((s, i) => (
        <span key={i} className={"relative flex min-w-0 flex-1 flex-col gap-3 text-left " + (i === 0 ? "items-start" : i === steps.length - 1 ? "items-end text-right" : "items-center text-center")}>
          <span className="h-4 w-4 rounded-full border-2 border-line-strong bg-surface transition-colors duration-300 group-hover:border-marker group-hover:bg-marker" style={{ transitionDelay: `${(i / Math.max(1, steps.length - 1)) * 550}ms` }} />
          <span className="line-clamp-2 max-w-[9rem] text-[13.5px] leading-snug text-muted">{s}</span>
        </span>
      ))}
    </span>
  );
}
