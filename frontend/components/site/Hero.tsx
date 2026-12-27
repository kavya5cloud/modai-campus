"use client";

import { useEffect, useRef } from "react";
import { Aurora } from "@/components/Aurora";
import { compileProgram } from "@/lib/field";
import { TILES } from "./collage";

/**
 * The pinned opening scene. As the visitor scrolls, loose dust gathers into the collage, the light goes
 * down, the first statement gives way to the second, and the finished pictures settle in.
 * Scroll position is eased every frame, so a stepped mouse wheel still moves smoothly.
 */

const VERT = `
attribute vec2 aHome; attribute vec3 aColor; attribute vec3 aSeed;
uniform vec2 uRes; uniform float uP, uT, uDpr, uCell, uFade, uSpread;
varying vec4 vColor;
vec2 flow(vec2 p){return vec2(sin(p.y*1.7+uT*.31)+sin(p.y*3.1-p.x*1.3+uT*.17),cos(p.x*1.9-uT*.27)+cos(p.x*2.7+p.y*1.1+uT*.21));}
void main(){
  float k=clamp((uP-aSeed.z*.38)/.62,0.,1.);
  k=k*k*(3.-2.*k);
  float d=1.-k;
  vec2 loose=(aSeed.xy-.5)*vec2(2.2,1.7)*uSpread;
  vec2 p=aHome+loose*d*d*(.35+.65*d)+flow(aHome*.0052+aSeed.xy*.6)*uSpread*.2*d;
  gl_Position=vec4(p.x/uRes.x*2.-1.,1.-p.y/uRes.y*2.,0.,1.);
  gl_PointSize=mix(1.3+1.1*aSeed.x,uCell*1.04,k*k)*uDpr;
  float dust=step(.72,aSeed.y)*.42;
  float a=mix(dust,1.,smoothstep(0.,.45,uP+k*.6))*uFade;
  vColor=vec4(mix(aColor*.6+vec3(.34,.33,.32),aColor,k)*a,a);
}`;

const FRAG = `
precision mediump float; varying vec4 vColor;
void main(){vec2 q=abs(gl_PointCoord-.5);if(max(q.x,q.y)>.5)discard;gl_FragColor=vColor*smoothstep(.5,.42,max(q.x,q.y)*.92);}`;

const span = (v: number, a: number, b: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function Hero({ first, second, footer, action }: { first: React.ReactNode; second: React.ReactNode; footer: React.ReactNode; action: React.ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLElement>(null);
  const dust = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const scene = root.current!;
    const view = stage.current!;
    const canvas = dust.current!;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const part = (name: string) => [...view.querySelectorAll<HTMLElement>(`[data-part="${name}"]`)];
    const light = part("light")[0];
    const firstParts = part("first");
    const secondParts = part("second");
    const tiles = part("tile");
    const images = tiles.map((t) => t.querySelector("img")!);
    const drag = tiles.map(() => ({ x: 0, y: 0, tx: 0, ty: 0 }));

    const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false });
    const program = gl && compileProgram(gl, VERT, FRAG);
    const loc: Record<string, WebGLUniformLocation | null> = {};
    let buffer: WebGLBuffer | null = null;
    if (gl && program) {
      gl.useProgram(program);
      for (const n of ["uRes", "uP", "uT", "uDpr", "uCell", "uFade", "uSpread"]) loc[n] = gl.getUniformLocation(program, n);
      buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      [["aHome", 2, 0], ["aColor", 3, 8], ["aSeed", 3, 20]].forEach(([name, size, offset]) => {
        const a = gl.getAttribLocation(program, name as string);
        gl.enableVertexAttribArray(a);
        gl.vertexAttribPointer(a, size as number, gl.FLOAT, false, 32, offset as number);
      });
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }

    let count = 0;
    let cell = 5;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let disposed = false;

    // Sample every picture into a grid of coloured grains at the place it will land.
    function gather() {
      width = view.clientWidth;
      height = view.clientHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      if (!gl || !program) return;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      const shown = tiles.map((t, i) => ({ i, x: t.offsetLeft, y: t.offsetTop - t.offsetHeight / 2, w: t.offsetWidth, h: t.offsetHeight })).filter((t) => t.w > 0 && images[t.i].naturalWidth > 0);
      const area = shown.reduce((sum, t) => sum + t.w * t.h, 0);
      cell = Math.max(3, Math.sqrt(area / 64000));
      const data: number[] = [];
      const sampler = document.createElement("canvas");
      const ctx = sampler.getContext("2d", { willReadFrequently: true })!;
      for (const t of shown) {
        const cols = Math.max(1, Math.round(t.w / cell));
        const rows = Math.max(1, Math.round(t.h / cell));
        sampler.width = cols;
        sampler.height = rows;
        ctx.drawImage(images[t.i], 0, 0, cols, rows);
        const px = ctx.getImageData(0, 0, cols, rows).data;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x = t.x + ((c + 0.5) / cols) * t.w;
            const y = t.y + ((r + 0.5) / rows) * t.h;
            if (x < -cell || y < -cell || x > width + cell || y > height + cell) continue;
            const o = (r * cols + c) * 4;
            data.push(x, y, px[o] / 255, px[o + 1] / 255, px[o + 2] / 255, Math.random(), Math.random(), Math.random());
          }
        }
      }
      count = data.length / 8;
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
    }

    let raf = 0;
    let at = -1;
    let then = 0;
    let shownAt = -1;
    let settled = 0;
    const pointer = { x: 0, y: 0, ex: 0, ey: 0 };

    function target() {
      const range = scene.offsetHeight - view.offsetHeight;
      return range > 0 ? Math.min(1, Math.max(0, -scene.getBoundingClientRect().top / range)) : 0;
    }

    function show(parts: HTMLElement[], v: number, from: number) {
      for (const el of parts) {
        el.style.opacity = String(v);
        el.style.transform = `translate3d(0,${((1 - v) * from).toFixed(2)}px,0)`;
        el.style.filter = v > 0.995 || v < 0.005 ? "none" : `blur(${((1 - v) * 9).toFixed(2)}px)`;
        el.style.visibility = v < 0.005 ? "hidden" : "visible";
      }
    }

    function step(now: number) {
      raf = requestAnimationFrame(step);
      const dt = Math.min(0.05, (now - then) / 1000);
      then = now;
      const goal = target();
      at = at < 0 ? goal : at + (goal - at) * (1 - Math.exp(-dt * 8));
      if (Math.abs(goal - at) < 0.0004) at = goal;

      const pictures = span(at, 0.66, 0.8);
      if (at !== shownAt) {
        const glow = 1 - span(at, 0.2, 0.52);
        light.style.opacity = String(glow);
        light.style.transform = `scale(${(1.08 - glow * 0.08).toFixed(4)})`;
        light.style.visibility = glow < 0.004 ? "hidden" : "visible";
        show(firstParts, 1 - span(at, 0.36, 0.5), -28);
        show(secondParts, span(at, 0.5, 0.66), 28);
        settled = pictures;
        view.dataset.settled = String(pictures > 0.98);
        shownAt = at;
      }

      // Pictures lean gently away from the pointer; dragged ones spring back as they dissolve.
      const ease = 1 - Math.exp(-dt * 5);
      pointer.ex += (pointer.x - pointer.ex) * ease;
      pointer.ey += (pointer.y - pointer.ey) * ease;
      tiles.forEach((t, i) => {
        const g = drag[i];
        const pull = 1 - Math.exp(-dt * 18);
        g.x += (g.tx - g.x) * pull;
        g.y += (g.ty - g.y) * pull;
        const depth = 5 + ((i * 7) % 5) * 3.5;
        t.style.opacity = String(settled);
        t.style.transform = `translate3d(${((g.x - pointer.ex * depth) * settled).toFixed(2)}px,${((g.y - pointer.ey * depth) * settled).toFixed(2)}px,0)`;
      });

      const fade = 1 - span(at, 0.72, 0.86);
      canvas.style.visibility = fade > 0.004 ? "visible" : "hidden";
      if (gl && program && count && fade > 0.004) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform2f(loc.uRes, width, height);
        gl.uniform1f(loc.uP, Math.min(1, Math.max(0, (at - 0.03) / 0.68)));
        gl.uniform1f(loc.uT, now / 1000);
        gl.uniform1f(loc.uDpr, dpr);
        gl.uniform1f(loc.uCell, cell);
        gl.uniform1f(loc.uFade, fade);
        gl.uniform1f(loc.uSpread, Math.min(340, width * 0.42));
        gl.drawArrays(gl.POINTS, 0, count);
      }
    }

    const start = () => {
      if (raf || disposed) return;
      then = performance.now();
      raf = requestAnimationFrame(step);
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
    };
    const seen = new IntersectionObserver(([e]) => (e.isIntersecting ? start() : stop()));
    seen.observe(scene);

    let timer = 0;
    const resize = new ResizeObserver(() => {
      // Phones resize the view as the address bar hides; only a real change regathers the grains.
      if (Math.abs(view.clientWidth - width) < 2 && Math.abs(view.clientHeight - height) < 120) return;
      clearTimeout(timer);
      timer = window.setTimeout(gather, width ? 120 : 0);
    });
    Promise.allSettled(images.map((i) => i.decode())).then(() => {
      if (disposed) return;
      gather();
      canvas.dataset.ready = "true";
      resize.observe(view);
    });

    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener("pointermove", move, { passive: true });

    // With a mouse, settled pictures can be picked up and moved around.
    let held: { i: number; px: number; py: number; x: number; y: number } | null = null;
    let top = 1;
    const down = (e: PointerEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>('[data-part="tile"]');
      if (!el || e.pointerType !== "mouse" || e.button !== 0) return;
      const i = tiles.indexOf(el);
      held = { i, px: e.clientX, py: e.clientY, x: drag[i].tx, y: drag[i].ty };
      el.setPointerCapture(e.pointerId);
      el.dataset.held = "true";
      el.style.zIndex = String(++top);
      e.preventDefault();
    };
    const pull = (e: PointerEvent) => {
      if (!held) return;
      drag[held.i].tx = held.x + e.clientX - held.px;
      drag[held.i].ty = held.y + e.clientY - held.py;
    };
    const drop = () => {
      if (held) delete tiles[held.i].dataset.held;
      held = null;
    };
    view.addEventListener("pointerdown", down);
    view.addEventListener("pointermove", pull);
    view.addEventListener("pointerup", drop);
    view.addEventListener("pointercancel", drop);

    return () => {
      disposed = true;
      stop();
      clearTimeout(timer);
      seen.disconnect();
      resize.disconnect();
      window.removeEventListener("pointermove", move);
      view.removeEventListener("pointerdown", down);
      view.removeEventListener("pointermove", pull);
      view.removeEventListener("pointerup", drop);
      view.removeEventListener("pointercancel", drop);
      gl?.deleteBuffer(buffer);
      gl?.deleteProgram(program);
    };
  }, []);

  return (
    <div ref={root} className="site-scene">
      <section ref={stage} className="site-stage">
        <div data-part="light" className="absolute inset-0 will-change-transform">
          <Aurora seed="dusk2" palette={0} freq={2.1} direct className="h-full w-full" />
          <div className="site-scrim" />
        </div>
        <canvas ref={dust} aria-hidden className="site-dust" />
        <div aria-hidden className="absolute inset-0">
          {TILES.map((t) => (
            <div
              key={t.src}
              data-part="tile"
              data-wide={t.m ? undefined : ""}
              className="site-tile"
              style={
                {
                  "--x": t.x, "--y": t.y, "--w": t.w, "--mx": t.m?.[0], "--my": t.m?.[1], "--mw": t.m?.[2],
                  aspectRatio: t.ar,
                } as React.CSSProperties
              }
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/site/${t.src}.webp`} alt="" draggable={false} />
            </div>
          ))}
        </div>
        <div className="site-copy">
          <div className="grid">
            <div data-part="first" className="site-layer">{first}</div>
            <div data-part="second" className="site-layer site-second">{second}</div>
          </div>
          <div className="pointer-events-auto mt-9">{action}</div>
        </div>
        <div data-part="first" className="site-under">{footer}</div>
      </section>
    </div>
  );
}
