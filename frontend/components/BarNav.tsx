"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { cx } from "./ui";

/** The top bar. One piece of paper sits behind the current page and slides to whatever the pointer is over. */
export function BarNav({ items }: { items: { href: string; label: string; on: boolean }[] }) {
  const nav = useRef<HTMLElement>(null);
  const [over, setOver] = useState<string | null>(null);
  const [box, setBox] = useState<{ x: number; w: number } | null>(null);
  const current = items.find((i) => i.on)?.href;
  const at = over ?? current;

  const place = useCallback(() => {
    const el = at ? nav.current?.querySelector<HTMLElement>(`[data-href="${at}"]`) : null;
    setBox(el && el.offsetWidth ? { x: el.offsetLeft, w: el.offsetWidth } : null);
  }, [at]);
  useEffect(() => {
    place();
    document.fonts?.ready.then(place);
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [place]);

  return (
    <nav ref={nav} aria-label="Main" className="relative hidden items-center xl:flex" onPointerLeave={() => setOver(null)}>
      {box && (
        <span
          aria-hidden
          className={cx("absolute left-0 top-1/2 -mt-[17px] h-[34px] rounded-[3px] transition-[transform,width,background-color] duration-[380ms]", at === current ? "bg-paper" : "bg-white/[0.12]")}
          style={{ transform: `translateX(${box.x}px)`, width: box.w }}
        />
      )}
      {items.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          data-href={i.href}
          aria-current={i.on ? "page" : undefined}
          onPointerEnter={() => setOver(i.href)}
          onFocus={() => setOver(i.href)}
          onBlur={() => setOver(null)}
          className={cx("relative inline-flex min-h-11 items-center px-3 text-[14.5px] font-medium min-[1500px]:px-3.5", i.on && at === current ? "text-paper-ink" : i.on ? "text-ink" : "text-muted hover:text-ink")}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
