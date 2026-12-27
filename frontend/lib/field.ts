"use client";

/**
 * The light field behind modAI's surfaces: slow bands of colour that break up into fine stipple.
 *
 * One hidden WebGL canvas draws every field on the page and each visible surface copies its frame from
 * it, so any number of cards costs one GPU context. A full-screen field can ask to be drawn directly
 * instead, which skips the copy. Surfaces off screen or hidden are never drawn.
 */

export type FieldPalette = [string, string, string, string, string];

const FRAG = `precision highp float;
uniform vec2 R; uniform float T, S, G, F; uniform vec3 C[5];
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float g1(vec2 p){vec3 q=fract(p.xyx*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+1.),f.x),f.y);}
vec3 ramp(float v){v=clamp(v,0.,1.)*4.;vec3 c=mix(C[0],C[1],smoothstep(0.,1.,v));c=mix(c,C[2],smoothstep(1.,2.,v));c=mix(c,C[3],smoothstep(2.,3.,v));return mix(c,C[4],smoothstep(3.,4.,v));}
void main(){
  vec2 p=(gl_FragCoord.xy-.5*R)/R.y, o=vec2(S*7.13,S*3.71);
  vec2 cell=floor(gl_FragCoord.xy/G);
  vec2 r=vec2(g1(cell),g1(cell+91.7))-.5;
  float loose=smoothstep(.35,.8,n2(p*1.7+o+T*.03));
  p+=r*(.02+.1*loose*dot(r,r)*4.);
  vec2 w=vec2(n2(p*.9+o+vec2(T*.05,0.)),n2(p*.9+o+vec2(5.2,1.3-T*.04)));
  float a=S*1.9+.35;
  float d=dot(p,vec2(cos(a),sin(a)));
  float v=.5+.5*sin(d*F+(w.x-.5)*5.2+S*2.3+T*.06);
  v=mix(v,smoothstep(.15,.85,w.y),.5);
  vec3 c=ramp(smoothstep(.04,.96,v));
  c*=.74+.42*n2(p*.8+o+9.);
  c+=(g1(cell+3.3)-.5)*.05+step(.988,g1(cell+17.))*loose*.16;
  gl_FragColor=vec4(c,1.);
}`;

type Surface = {
  canvas: HTMLCanvasElement;
  /** Set when frames are copied from the shared canvas; otherwise the surface has its own engine. */
  ctx: CanvasRenderingContext2D | null;
  own: Engine | null;
  colors: Float32Array;
  seed: number;
  freq: number;
  animated: boolean;
  visible: boolean;
  dirty: boolean;
};

type Engine = { gl: WebGLRenderingContext; canvas: HTMLCanvasElement; u: Record<string, WebGLUniformLocation | null> };

let engine: Engine | null | undefined;
const surfaces = new Set<Surface>();
let frame = 0;
let last = 0;

function compile(gl: WebGLRenderingContext, vert: string, frag: string) {
  const program = gl.createProgram()!;
  for (const [type, src] of [[gl.VERTEX_SHADER, vert], [gl.FRAGMENT_SHADER, frag]] as const) {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    gl.attachShader(program, s);
  }
  gl.linkProgram(program);
  return gl.getProgramParameter(program, gl.LINK_STATUS) ? program : null;
}
export { compile as compileProgram };

function createEngine(canvas: HTMLCanvasElement): Engine | null {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false });
  const program = gl && compile(gl, "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}", FRAG);
  if (!gl || !program) return null;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(program, "a");
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const u: Engine["u"] = {};
  for (const name of ["R", "T", "S", "G", "F", "C"]) u[name] = gl.getUniformLocation(program, name);
  return { gl, canvas, u };
}

function shared() {
  if (engine !== undefined) return engine;
  const canvas = document.createElement("canvas");
  // After a lost context the engine is rebuilt on the next draw.
  canvas.addEventListener("webglcontextlost", () => {
    engine = undefined;
    surfaces.forEach((s) => (s.dirty = true));
    schedule();
  });
  return (engine = createEngine(canvas));
}

function draw(s: Surface, time: number) {
  const e = s.own ?? shared();
  const { width: w, height: h } = s.canvas;
  if (!e || !w || !h) return;
  const { gl, canvas, u } = e;
  if (canvas.width < w || canvas.height < h) {
    canvas.width = Math.max(canvas.width, w);
    canvas.height = Math.max(canvas.height, h);
  }
  gl.viewport(0, 0, w, h);
  gl.uniform2f(u.R, w, h);
  gl.uniform1f(u.T, time);
  gl.uniform1f(u.S, s.seed);
  gl.uniform1f(u.G, Math.max(1, (1.4 * w) / Math.max(1, s.canvas.clientWidth)));
  gl.uniform1f(u.F, s.freq);
  gl.uniform3fv(u.C, s.colors);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  s.ctx?.drawImage(canvas, 0, canvas.height - h, w, h, 0, 0, w, h);
  if (!s.canvas.dataset.ready) s.canvas.dataset.ready = "true";
}

function tick(now: number) {
  frame = 0;
  // The light moves slowly, so 30 frames a second is plenty and leaves the main thread to scrolling.
  const due = now - last > 30;
  let again = false;
  for (const s of surfaces) {
    if (!s.visible) continue;
    again ||= s.animated;
    if (due && s.animated && !s.canvas.checkVisibility({ visibilityProperty: true })) continue;
    if (s.dirty || (s.animated && due)) {
      draw(s, s.animated ? now / 1000 : 0);
      s.dirty = false;
    }
  }
  if (due) last = now;
  if (again) schedule();
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(tick);
}

function rgb(hex: string) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

/** Paint a field into `canvas` while it is on screen. Returns a cleanup function. */
export function mountField(canvas: HTMLCanvasElement, opts: { palette: FieldPalette; seed: number; animated: boolean; freq?: number; direct?: boolean }) {
  const own = opts.direct ? createEngine(canvas) : null;
  const ctx = opts.direct ? null : canvas.getContext("2d", { alpha: false });
  if (!own && !ctx) return () => {};
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const s: Surface = {
    canvas,
    ctx,
    own,
    colors: new Float32Array(opts.palette.flatMap(rgb)),
    seed: opts.seed,
    freq: opts.freq ?? 3.4,
    animated: opts.animated && !still,
    visible: false,
    dirty: true,
  };
  surfaces.add(s);
  const resize = new ResizeObserver(() => {
    const scale = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.round(canvas.clientWidth * scale);
    const h = Math.round(canvas.clientHeight * scale);
    if (w === canvas.width && h === canvas.height) return;
    canvas.width = w;
    canvas.height = h;
    s.dirty = true;
    // Redraw before the next paint, so a resize never flashes an empty canvas.
    if (s.visible) {
      draw(s, s.animated ? performance.now() / 1000 : 0);
      s.dirty = false;
    }
  });
  const seen = new IntersectionObserver(([entry]) => {
    s.visible = entry.isIntersecting;
    if (s.visible) schedule();
  }, { rootMargin: "120px" });
  resize.observe(canvas);
  seen.observe(canvas);
  return () => {
    resize.disconnect();
    seen.disconnect();
    surfaces.delete(s);
  };
}
