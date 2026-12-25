"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import "./desk.css";

export type Sheet = {
  id: string;
  /** Where the middle of the sheet rests: 0 to 1 across and down the desk. */
  x: number;
  y: number;
  /** Resting tilt, in degrees. */
  r: number;
  content: React.ReactNode;
  href?: string;
  label?: string;
};

type Body = { x: number; y: number; r: number; s: number; vx: number; vy: number; vr: number; vs: number; tx: number; ty: number; lift: number };

const STIFF = 150;
const DAMP = 21;

/**
 * Sheets of paper on a desk. They can be picked up, thrown and put down, and the ones in `lit` come to the front.
 * Positions are springs, so anything can be interrupted halfway. The loop sleeps once everything is still.
 */
export function Desk({ sheets, lit = [], spots, className, onFrame }: {
  sheets: Sheet[];
  lit?: string[];
  /** Where lit sheets go, first to last. */
  spots?: [number, number][];
  className?: string;
  /** Called after each drawn frame, for anything that has to follow the paper. */
  onFrame?: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const bodies = useRef(new Map<string, Body>());
  const wake = useRef<() => void>(() => {});
  const frame = useRef(onFrame);
  const latest = useRef({ sheets, lit, spots });
  useEffect(() => {
    frame.current = onFrame;
    latest.current = { sheets, lit, spots };
  });

  useEffect(() => {
    const el = root.current!;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const of = (id: string) => {
      let b = bodies.current.get(id);
      if (!b) bodies.current.set(id, (b = { x: 0, y: 0, r: 0, s: 1, vx: 0, vy: 0, vr: 0, vs: 0, tx: 0, ty: 0, lift: 0 }));
      return b;
    };
    let raf = 0;
    let then = 0;
    let held: { id: string; node: HTMLElement; px: number; py: number; x: number; y: number; moved: boolean; at: number; lx: number; ly: number; vx: number; vy: number } | null = null;
    let top = 10;

    const spring = (p: number, v: number, t: number, dt: number, k = STIFF, c = DAMP): [number, number] => {
      const nv = v + ((t - p) * k - v * c) * dt;
      return [p + nv * dt, nv];
    };

    function step(now: number) {
      const dt = Math.min(1 / 40, (now - then) / 1000 || 1 / 60);
      then = now;
      const { sheets, lit, spots } = latest.current;
      const w = el.clientWidth;
      const h = el.clientHeight;
      let moving = !!held;
      for (const s of sheets) {
        const node = el.querySelector<HTMLElement>(`[data-sheet="${s.id}"]`);
        if (!node) continue;
        const b = of(s.id);
        const n = lit.indexOf(s.id);
        const spot = n >= 0 && !b.lift ? spots?.[n] : undefined;
        const mine = held?.id === s.id && held.moved;
        const tx = spot ? (spot[0] - s.x) * w : b.tx;
        const ty = spot ? (spot[1] - s.y) * h : b.ty;
        // A moving sheet leans into the direction it is going.
        const tr = spot ? (n % 2 ? 1.6 : -1.2) - s.r : Math.max(-9, Math.min(9, b.vx * 0.008)) - (mine ? s.r * 0.5 : 0);
        const ts = mine ? 1.05 : n >= 0 ? 1.08 : 1;
        if (still) Object.assign(b, { x: tx, y: ty, r: spot ? tr : 0, s: 1, vx: 0, vy: 0, vr: 0, vs: 0 });
        else {
          [b.x, b.vx] = spring(b.x, b.vx, tx, dt, mine ? 900 : STIFF, mine ? 55 : DAMP);
          [b.y, b.vy] = spring(b.y, b.vy, ty, dt, mine ? 900 : STIFF, mine ? 55 : DAMP);
          [b.r, b.vr] = spring(b.r, b.vr, tr, dt, 120, 14);
          [b.s, b.vs] = spring(b.s, b.vs, ts, dt, 260, 24);
          if (Math.abs(b.vx) + Math.abs(b.vy) > 1.5 || Math.abs(tx - b.x) + Math.abs(ty - b.y) > 0.4 || Math.abs(b.vr) > 0.2 || Math.abs(b.vs) > 0.004) moving = true;
        }
        node.style.transform = `translate(-50%,-50%) translate3d(${b.x.toFixed(2)}px,${b.y.toFixed(2)}px,0) rotate(${(s.r + b.r).toFixed(3)}deg) scale(${b.s.toFixed(4)})`;
      }
      frame.current?.();
      raf = moving ? requestAnimationFrame(step) : 0;
    }
    const start = () => {
      if (raf) return;
      then = performance.now();
      raf = requestAnimationFrame(step);
    };
    wake.current = start;
    start();

    const down = (e: PointerEvent) => {
      const node = (e.target as HTMLElement).closest<HTMLElement>("[data-sheet]");
      if (!node || e.button !== 0) return;
      const id = node.dataset.sheet!;
      const b = of(id);
      node.style.zIndex = String(++top);
      held = { id, node, px: e.clientX, py: e.clientY, x: b.x, y: b.y, moved: false, at: e.timeStamp, lx: e.clientX, ly: e.clientY, vx: 0, vy: 0 };
    };
    const move = (e: PointerEvent) => {
      if (!held) return;
      const dx = e.clientX - held.px;
      const dy = e.clientY - held.py;
      if (!held.moved) {
        if (Math.hypot(dx, dy) < 5) return;
        held.moved = true;
        held.node.setPointerCapture(e.pointerId);
        held.node.dataset.held = "";
        of(held.id).lift = 1;
      }
      const dt = Math.max(1, e.timeStamp - held.at) / 1000;
      held.vx = held.vx * 0.6 + ((e.clientX - held.lx) / dt) * 0.4;
      held.vy = held.vy * 0.6 + ((e.clientY - held.ly) / dt) * 0.4;
      Object.assign(held, { at: e.timeStamp, lx: e.clientX, ly: e.clientY });
      const b = of(held.id);
      b.tx = held.x + dx;
      b.ty = held.y + dy;
      start();
    };
    const up = (e: PointerEvent) => {
      if (!held) return;
      const { id, node, moved, vx, vy, at } = held;
      held = null;
      if (!moved) return;
      delete node.dataset.held;
      // A throw carries on a little, and stops where most of the sheet can still be reached.
      const s = latest.current.sheets.find((x) => x.id === id)!;
      const b = of(id);
      const go = e.timeStamp - at < 80 ? 0.16 : 0;
      const w = el.clientWidth;
      const h = el.clientHeight;
      b.tx = Math.min((1 - s.x) * w - 30, Math.max(30 - s.x * w, b.tx + vx * go));
      b.ty = Math.min((1 - s.y) * h - 30, Math.max(30 - s.y * h, b.ty + vy * go));
      // Letting go after a drag is not a click on the sheet's link.
      const eat = (c: MouseEvent) => (c.preventDefault(), c.stopPropagation());
      node.addEventListener("click", eat, { capture: true, once: true });
      setTimeout(() => node.removeEventListener("click", eat, { capture: true }), 0);
      start();
    };
    el.addEventListener("pointerdown", down);
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    const size = new ResizeObserver(start);
    size.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener("pointerdown", down);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      size.disconnect();
    };
  }, []);

  const key = lit.join();
  useEffect(() => {
    // A new selection gathers up sheets that were moved by hand.
    if (key) for (const id of key.split(",")) {
      const b = bodies.current.get(id);
      if (b) b.lift = 0;
    }
    wake.current();
  }, [key, sheets]);

  return (
    <div ref={root} className={`desk ${className ?? ""}`} data-busy={lit.length ? "" : undefined}>
      {sheets.map((s, i) => {
        const inner = <div className="sheet-paper" style={{ animationDelay: `${120 + i * 70}ms` }}>{s.content}</div>;
        const props = {
          "data-sheet": s.id,
          "data-lit": lit.includes(s.id) ? "" : undefined,
          className: "sheet",
          style: { left: `${s.x * 100}%`, top: `${s.y * 100}%`, transform: `translate(-50%,-50%) rotate(${s.r}deg)`, zIndex: lit.includes(s.id) ? 9999 : undefined },
        };
        return s.href ? (
          <Link key={s.id} href={s.href} draggable={false} aria-label={s.label} {...props}>{inner}</Link>
        ) : (
          <article key={s.id} aria-label={s.label} {...props}>{inner}</article>
        );
      })}
    </div>
  );
}
