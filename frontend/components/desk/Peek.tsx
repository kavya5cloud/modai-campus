"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import "./desk.css";

export type PeekPage = { title: string; excerpt: string; note?: string };

/** A page that trails the pointer, leaning with its movement. Drawn only while a mouse is over a row. */
export function Peek({ page, at }: { page: PeekPage; at: { x: number; y: number } }) {
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef(at);
  useEffect(() => {
    const el = ref.current!;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const goal = { ...start.current };
    const p = { ...start.current, r: 0 };
    let raf = 0;
    let then = performance.now();
    const move = (e: PointerEvent) => Object.assign(goal, { x: e.clientX, y: e.clientY });
    const step = (now: number) => {
      const k = still ? 1 : 1 - Math.exp(-Math.min(0.05, (now - then) / 1000) * 11);
      then = now;
      const dx = goal.x - p.x;
      p.x += dx * k;
      p.y += (goal.y - p.y) * k;
      p.r += (Math.max(-10, Math.min(10, dx * 0.12)) - p.r) * k;
      // Stays on the side with room, and inside the window.
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const x = goal.x + w + 60 > innerWidth ? p.x - w - 28 : p.x + 28;
      const y = Math.min(innerHeight - h - 14, Math.max(84, p.y - h / 2));
      el.style.transform = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0) rotate(${(p.r + 2).toFixed(2)}deg)`;
      raf = requestAnimationFrame(step);
    };
    window.addEventListener("pointermove", move, { passive: true });
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
    };
  }, []);
  return createPortal(
    <div ref={ref} aria-hidden className="sheet peek">
      <div className="sheet-paper" key={page.title}>
        {page.note && <small>{page.note}</small>}
        <h3>{page.title}</h3>
        <p>{page.excerpt}</p>
      </div>
    </div>,
    document.body,
  );
}
