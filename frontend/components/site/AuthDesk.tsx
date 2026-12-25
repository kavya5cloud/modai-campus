"use client";

import Link from "next/link";
import { Wordmark } from "@/components/Logo";
import { Desk, type Sheet } from "@/components/desk/Desk";

const on = { "data-on": "" };
const SHEETS: Sheet[] = [
  { id: "a", x: 0.27, y: 0.36, r: -8, content: <><small>Rate card</small><h3>Consulting rates</h3><p>Product design, 2,500 INR an hour. Workshops, 20,000 INR a day.</p><p>Rates are before tax.</p></> },
  { id: "b", x: 0.76, y: 0.3, r: 7, content: <><small>Meeting notes</small><h3>Monday, 9:30</h3><p>Everyone prefers the second version of the home page.</p><p>Sam wants to see the final design before Friday.</p></> },
  { id: "c", x: 0.3, y: 0.76, r: 5, content: <><small>Project brief</small><h3>Website relaunch</h3><p>Visitors should understand what we do within ten seconds.</p></> },
  { id: "d", x: 0.62, y: 0.68, r: -3, content: <><small>People handbook</small><h3>Leave policy</h3><p>Everyone gets 24 days of paid leave a year. <mark className="mark" {...on}>Up to 6 unused days carry over to the next year.</mark></p><h4>Asking for leave</h4><p>Ask your team lead at least two weeks ahead.</p></> },
];

/** The other half of the sign-in screen. The paper can be moved about. */
export function AuthDesk() {
  return (
    <div className="sticky top-0 hidden h-screen w-[54%] overflow-hidden border-r border-line bg-surface lg:block">
      <Link href="/welcome" aria-label="modAI home" className="absolute left-10 top-10 z-10"><Wordmark /></Link>
      <Desk sheets={SHEETS} className="h-full" />
    </div>
  );
}
