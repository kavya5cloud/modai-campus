"use client";

import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { Step } from "@/lib/api";
import { Spinner, cx } from "./ui";

/** What the company brain did to answer: each step appears as it happens, and opens to show its details. */
export function BrainSteps({ steps, working }: { steps: Step[]; working?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!steps.length) return null;
  return (
    <ol className="mb-5 border-l border-line-strong" aria-label="How this was worked out" aria-live={working ? "polite" : undefined}>
      {steps.map((s) => {
        const has = s.state === "done" && !!s.items?.length;
        const shown = open === s.id;
        return (
          <li key={s.id} className="page-in relative pl-5">
            <span aria-hidden className={cx("absolute -left-[8px] top-[9px] flex h-[15px] w-[15px] items-center justify-center rounded-full", s.state === "done" ? "bg-marker text-paper-ink" : "bg-canvas")}>
              {s.state === "done" ? <Check size={10} strokeWidth={3} /> : <Spinner className="h-[13px] w-[13px]" />}
            </span>
            <button type="button" disabled={!has} aria-expanded={has ? shown : undefined} onClick={() => setOpen(shown ? null : s.id)} className="flex min-h-8 items-center gap-1.5 text-left text-[14px] text-muted enabled:hover:text-ink">
              {s.label}
              {has && <ChevronDown size={13} aria-hidden className={cx("shrink-0 transition-transform duration-300", shown && "rotate-180")} />}
            </button>
            {has && shown && <ul className="pop-in space-y-1 pb-3 text-[13.5px] text-faint">{s.items!.map((x) => <li key={x}>{x}</li>)}</ul>}
          </li>
        );
      })}
    </ol>
  );
}

export type Where = { model: boolean; outside: string[]; hosted: string | null };

/** Says plainly whether anything leaves the organisation when a question is asked. */
export function whereText(w: Where): string {
  const names = w.outside.join(" and ");
  if (w.hosted) return names ? `Hosted on ${w.hosted}. Questions and the passages used go to ${names}.` : `Hosted on ${w.hosted}. Nothing is sent to an AI company.`;
  return names ? `Questions and the passages used go to ${names}.` : "Stays on your premises. Nothing is sent outside.";
}
