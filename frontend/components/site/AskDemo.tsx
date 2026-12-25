"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp } from "lucide-react";
import { Desk, type Sheet } from "@/components/desk/Desk";
import { TalkToEngineer } from "@/components/TalkToEngineer";

type Cite = { n: number; mark: string };
type Answer = { q: string; sheets: string[]; text: (string | Cite)[] };

const ASKS: Answer[] = [
  { q: "How much leave can I carry over?", sheets: ["leave"], text: ["Up to 6 unused days.", { n: 1, mark: "carry" }, "They expire at the end of March.", { n: 2, mark: "expire" }] },
  { q: "What do we charge for a workshop?", sheets: ["rates"], text: ["20,000 INR a day, before tax.", { n: 1, mark: "workshop" }, "Plus 18% GST in India.", { n: 2, mark: "gst" }] },
  { q: "Who signs off the new website?", sheets: ["brief", "notes"], text: ["Sam approves the design,", { n: 1, mark: "sam" }, "and wants to see it before Friday.", { n: 2, mark: "friday" }] },
];

/** The opening: a desk of example pages, and three questions that really point at the sentences on them. */
export function AskDemo() {
  const [at, setAt] = useState<number | null>(null);
  const stage = useRef<HTMLElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const touched = useRef(false);
  const ask = at === null ? null : ASKS[at];

  useEffect(() => {
    const t = setTimeout(() => !touched.current && setAt(0), 1700);
    return () => clearTimeout(t);
  }, []);

  const on = ask ? ask.text.filter((t): t is Cite => typeof t !== "string") : [];
  const m = (id: string, children: React.ReactNode) => {
    const i = on.findIndex((c) => c.mark === id);
    return <mark className="mark" data-mark={id} data-on={i >= 0 ? "" : undefined} style={{ "--wait": `${0.45 + i * 0.5}s` } as React.CSSProperties}>{children}</mark>;
  };

  const sheets: Sheet[] = [
    { id: "plan", x: 0.2, y: 0.24, r: -9, label: "Example page: Office plan", content: <><small>Office plan</small><h3>Second floor</h3><svg viewBox="0 0 100 78" className="w-full" fill="none" stroke="currentColor" strokeWidth="1"><path d="M2 2h96v74H2zM2 34h38M40 2v20M40 30v14M40 52v24M62 52h36M62 52v10M62 70v6M66 2v26h32" /><path d="M10 12h16v10H10zM72 10h18v9H72zM70 60h18v8H70zM10 44h9v9h-9zM10 60h9v9h-9zM25 44h9v9h-9zM25 60h9v9h-9z" strokeWidth=".6" /></svg></> },
    { id: "rates", x: 0.79, y: 0.23, r: 6, label: "Example page: Consulting rate card", content: <><small>Rate card, valid through 2027</small><h3>Consulting rates</h3><table><tbody><tr><td>Product design, hour</td><td>2,500 INR</td></tr><tr><td>Engineering, hour</td><td>3,000 INR</td></tr><tr><td>{m("workshop", "Workshop, day")}</td><td>20,000 INR</td></tr></tbody></table><p className="pt-[1em]">Rates are before tax. {m("gst", "We add 18% GST for customers in India.")} Invoices are due within 15 days.</p></> },
    { id: "notes", x: 0.24, y: 0.73, r: 5, label: "Example page: Monday notes", content: <><small>Meeting notes</small><h3>Monday, 9:30</h3><p>Priya walked through the new home page. Everyone prefers the second version.</p><p>{m("friday", "Sam wants to see the final design before Friday.")}</p><p>The blog moves last, after launch.</p></> },
    { id: "brief", x: 0.82, y: 0.74, r: -5, label: "Example page: Website relaunch", content: <><small>Project brief</small><h3>Website relaunch</h3><p>Visitors should understand what we do within ten seconds.</p><h4>Decisions</h4><p>Priya owns the project. {m("sam", "Sam approves the design.")}</p><p>Budget is capped at 400,000 INR.</p></> },
    { id: "leave", x: 0.5, y: 0.5, r: -2, label: "Example page: Leave policy", content: <><small>People handbook</small><h3>Leave policy</h3><p>Everyone gets 24 days of paid leave a year, plus public holidays. {m("carry", "Up to 6 unused days carry over to the next year")} and {m("expire", "expire at the end of March.")}</p><h4>Asking for leave</h4><p>Ask your team lead at least two weeks ahead. For three days or fewer, one working day is enough.</p></> },
  ];

  // Each thread runs from the highlighted words to the number in the answer, wherever the paper is.
  const draw = useCallback(() => {
    const s = svg.current;
    const st = stage.current;
    if (!s || !st) return;
    const o = st.getBoundingClientRect();
    s.querySelectorAll<SVGPathElement>("path").forEach((p) => {
      const a = st.querySelector(`[data-cite="${p.dataset.n}"]`)?.getBoundingClientRect();
      const b = st.querySelector(`[data-mark="${p.dataset.to}"]`)?.getClientRects()[0];
      if (!a || !b) return;
      const x1 = a.right - o.left;
      const y1 = a.top + a.height / 2 - o.top;
      const x2 = b.left - o.left;
      const y2 = b.top + b.height / 2 - o.top;
      p.setAttribute("d", `M${x1} ${y1}C${x1 + (x2 - x1) * 0.55} ${y1} ${x2 - (x2 - x1) * 0.4} ${y2} ${x2} ${y2}`);
    });
  }, []);
  useEffect(() => {
    draw();
    const s = () => draw();
    window.addEventListener("resize", s);
    return () => window.removeEventListener("resize", s);
  }, [at, draw]);

  let w = 0;
  return (
    <section ref={stage} className="ask-stage">
      <div className="ask-copy">
        <div className="ask-lead">
        <h1 className="display text-[clamp(38px,min(4.7vw,8.4svh),76px)]">AI-native infrastructure for your internal team.</h1>
        <p className="mt-5 max-w-[34ch] text-[clamp(16px,1.25vw,19px)] leading-[1.5] text-muted">Ask your company&apos;s own pages. Every answer points at the sentence it came from.</p>
        </div>
        <div className="ask-list" role="group" aria-label="Try an example question">
          {ASKS.map((x, i) => (
            <button key={x.q} className="ask-q" aria-pressed={at === i} onClick={() => ((touched.current = true), setAt(i))}>
              {x.q}
              <ArrowUp size={16} strokeWidth={2} aria-hidden />
            </button>
          ))}
        </div>
        <div className="ask-answer" aria-live="polite">
          {ask?.text.map((t, i) => typeof t === "string" && (
            // One statement to a line, with its number last, so the thread leaves from the end of it.
            <p key={`${at}-${i}`}>
              {t.split(" ").map((word) => <span key={w}><span className="word" style={{ animationDelay: `${500 + w++ * 55}ms` }}>{word}</span> </span>)}
              <span className="word" style={{ animationDelay: `${500 + w * 55}ms` }}><span className="cite" data-cite={(ask.text[i + 1] as Cite).n}>{(ask.text[i + 1] as Cite).n}</span></span>
            </p>
          ))}
        </div>
        <div className="ask-go">
          <Link href="/signup" className="site-cta">Get started</Link>
          <TalkToEngineer className="inline-flex min-h-11 items-center gap-2 text-[15px] text-muted hover:text-ink" />
        </div>
      </div>
      <Desk sheets={sheets} lit={ask?.sheets} spots={ask && ask.sheets.length > 1 ? [[0.34, 0.42], [0.72, 0.6]] : [[0.5, 0.5]]} onFrame={draw} className="ask-desk" />
      <svg ref={svg} className="pointer-events-none absolute inset-0 z-20 hidden h-full w-full overflow-visible lg:block" aria-hidden>
        {on.map((c, i) => <path key={`${at}-${c.n}`} data-n={c.n} data-to={c.mark} pathLength={1} className="thread" style={{ "--wait": `${1 + i * 0.5}s` } as React.CSSProperties} />)}
      </svg>
    </section>
  );
}
