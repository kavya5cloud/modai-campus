import Link from "next/link";
import { Wordmark } from "./Logo";
import "./site/site.css";

/** A full page with one thing to say. */
export function Message({ title, body, children }: { title: string; body: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-[100svh] flex-col items-center justify-center px-6 py-16 text-center">
      <Link href="/welcome" aria-label="modAI home"><Wordmark /></Link>
      <h1 className="mt-14 max-w-[18ch] text-balance font-serif text-[clamp(34px,5vw,60px)] leading-[1.05]">{title}</h1>
      <p className="mt-5 max-w-[46ch] text-[16px] leading-[1.6] text-muted">{body}</p>
      <div className="mt-10 flex flex-wrap items-center justify-center gap-3">{children}</div>
    </main>
  );
}
