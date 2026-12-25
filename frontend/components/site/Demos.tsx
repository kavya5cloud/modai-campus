"use client";

import { useRef, useState } from "react";
import { EyeOff } from "lucide-react";
import "@/components/desk/desk.css";

const PEOPLE = [
  { name: "Priya", role: "Runs the project", sees: ["Leave policy", "Website relaunch", "Consulting rates", "Salary bands", "Board minutes", "Monday notes"] },
  { name: "Sam", role: "Designer", sees: ["Leave policy", "Website relaunch", "Consulting rates", "Monday notes"] },
  { name: "Noor", role: "Joined this week", sees: ["Leave policy", "Monday notes"] },
];
const PAGES = PEOPLE[0].sees;

/** Choose a person, and the pages they can't read turn over. */
export function WhoSees() {
  const [who, setWho] = useState(0);
  const p = PEOPLE[who];
  return (
    <div className="grid items-center gap-x-[7%] gap-y-10 lg:grid-cols-[1.5fr_1fr]">
      <ul className="grid grid-cols-3 gap-3 sm:gap-5">
        {PAGES.map((t, i) => {
          const ok = p.sees.includes(t);
          return (
            <li key={t} className="flip" data-hidden={ok ? undefined : ""} aria-label={`${t}: ${p.name} ${ok ? "can" : "can't"} read this`} style={{ "--wait": `${(i % 3) * 60 + Math.floor(i / 3) * 40}ms` } as React.CSSProperties}>
              <div className="flip-card" aria-hidden>
                <div className="aspect-[1/1.18] rounded-[2px] bg-paper p-[9%] text-paper-ink shadow-[0_12px_24px_-10px_#0008]">
                  <p className="display text-[clamp(13px,1.7vw,23px)] leading-[1.1]">{t}</p>
                  <span className="mt-[12%] block h-[42%] bg-[repeating-linear-gradient(#0000_0_7px,#17231d1c_7px_9px)]" style={{ width: `${70 + ((i * 13) % 28)}%` }} />
                </div>
                <div className="flip-back"><EyeOff size={18} strokeWidth={1.5} /> <span className="max-sm:hidden">Not shared with {p.name}</span></div>
              </div>
            </li>
          );
        })}
      </ul>
      <div>
        <h2 className="display text-[clamp(28px,3.3vw,48px)]">Answers stop where your access does.</h2>
        <div className="mt-8" role="group" aria-label="Choose who is asking">
          {PEOPLE.map((x, i) => (
            <button key={x.name} className="ask-q" aria-pressed={who === i} onClick={() => setWho(i)}>
              <span>{x.name} <span className="ml-2 text-[14px] opacity-65">{x.role}</span></span>
              <span className="text-[14px] tabular-nums opacity-65">{x.sees.length} of {PAGES.length}</span>
            </button>
          ))}
        </div>
        <p className="mt-6 max-w-[40ch] text-[16px] leading-[1.6] text-muted">modAI answers {p.name} from these {p.sees.length} pages only. {p.sees.length < PAGES.length ? "The rest are left out before the search even starts." : "Pick someone else to see pages turn over."}</p>
      </div>
    </div>
  );
}

/** A number in a sentence: drag it sideways, or use the arrow keys. */
function Dial({ value, set, min, max, step = 1, label, text }: { value: number; set: (n: number) => void; min: number; max: number; step?: number; label: string; text: string }) {
  const from = useRef<{ x: number; v: number } | null>(null);
  const to = (n: number) => set(Math.min(max, Math.max(min, Math.round(n / step) * step)));
  return (
    <span
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={text}
      className="dial"
      onPointerDown={(e) => { from.current = { x: e.clientX, v: value }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => from.current && to(from.current.v + Math.round((e.clientX - from.current.x) / 7) * step)}
      onPointerUp={() => (from.current = null)}
      onPointerCancel={() => (from.current = null)}
      onKeyDown={(e) => {
        const d = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
        if (d) (e.preventDefault(), to(value + d * step));
      }}
    >
      {text}
    </span>
  );
}

const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

/** The sentence is the form: drag its numbers and the invoice changes. */
export function InvoiceDemo() {
  const [hours, setHours] = useState(10);
  const [rate, setRate] = useState(2500);
  const [tax, setTax] = useState(18);
  const sub = hours * rate;
  const gst = Math.round(sub * tax) / 100;
  return (
    <div className="grid items-center gap-x-[8%] gap-y-12 lg:grid-cols-[1.15fr_1fr]">
      <div>
        <h2 className="display text-[clamp(28px,3.3vw,48px)]">Say it once. Send the invoice.</h2>
        <p className="mt-9 max-w-[24ch] text-[clamp(23px,2.5vw,36px)] leading-[1.5] tracking-[-0.02em] text-muted">
          Bill Acme for <Dial label="Hours" value={hours} set={setHours} min={1} max={80} text={`${hours} hour${hours === 1 ? "" : "s"}`} /> of design at{" "}
          <Dial label="Hourly rate" value={rate} set={setRate} min={500} max={9000} step={100} text={inr(rate)} />, plus <Dial label="GST" value={tax} set={setTax} min={0} max={28} text={`${tax}% GST`} />.
        </p>
        <p className="mt-6 max-w-[42ch] text-[15px] leading-[1.6] text-muted">Drag a number. In modAI you type the sentence and get a PDF. The sums are worked out by code, never guessed by a model.</p>
      </div>
      <div className="mx-auto w-full max-w-[430px] rotate-[1.4deg] rounded-[2px] bg-paper p-7 text-[14px] text-paper-ink shadow-[0_40px_70px_-26px_#000c] transition-transform duration-500 hover:rotate-0 sm:p-9">
        <div className="flex items-start justify-between"><p className="display text-[30px]">Invoice</p><p className="text-paper-faint">INV-0042</p></div>
        <p className="mt-7 text-paper-faint">Bill to</p>
        <p className="font-semibold">Acme Corp</p>
        <dl className="mt-7 tabular-nums [&>div]:flex [&>div]:justify-between [&>div]:gap-4 [&>div]:border-b [&>div]:border-paper-ink/15 [&>div]:py-2.5">
          <div><dt>Design, {hours} × {inr(rate)}</dt><dd>{inr(sub)}</dd></div>
          <div><dt>GST {tax}%</dt><dd>{inr(gst)}</dd></div>
          <div className="!border-0 pt-5 text-[22px] font-semibold"><dt>Total</dt><dd aria-live="polite">{inr(sub + gst)}</dd></div>
        </dl>
      </div>
    </div>
  );
}
