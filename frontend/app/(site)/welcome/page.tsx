import Link from "next/link";
import { Plus } from "lucide-react";
import { BrandLogo } from "@/components/Logo";
import { TalkToEngineer } from "@/components/TalkToEngineer";
import { AskDemo } from "@/components/site/AskDemo";
import { InvoiceDemo, WhoSees } from "@/components/site/Demos";
import "@/components/site/site.css";

export const metadata = {
  title: "modAI · AI-native infrastructure for your internal team",
  description: "AI-native infrastructure for your internal team. Your data stays on your premises.",
};

const ALSO = [
  { title: "Runs on your servers", body: "Install it on your own machine with local models. Documents, questions and answers stay on your network." },
  { title: "Pages have owners", body: "Someone verifies each page and a date to check it again. Out-of-date pages say so before anyone relies on them." },
  { title: "Agents can use it too", body: "Connect Claude Code, Codex or your own scripts. Each agent sees only what its owner can." },
  { title: "Everything is on record", body: "Questions, downloads and changes go into a log that your IT team can search and export." },
];

const QUESTIONS = [
  { q: "Does our data leave our network?", a: "Not when modAI runs on your own servers with a local model. If an administrator connects an outside AI service instead, questions and the passages used to answer them go to that service, and the setup screen says so. Outside services are off by default on your own servers." },
  { q: "How do we know an answer is right?", a: "Each answer links to the passages it came from, so you can open the source and check. When your documents don't cover a question, modAI tells you." },
  { q: "Do we need a GPU?", a: "No. modAI runs on an ordinary server, and a GPU makes written answers faster. Without any AI model, search and cited passages still work." },
  { q: "Can we use our existing sign-in?", a: "Yes. modAI supports single sign-on through OpenID Connect, which Microsoft Entra ID, Okta, Google Workspace and Keycloak provide." },
  { q: "What can it read?", a: "PDF, Word, Markdown, text, CSV, JSON and HTML files, and everything your team writes in modAI." },
  { q: "Can our coding agents use it?", a: "Yes. modAI is an MCP server. Each person creates a token that sees only what they can see, and every call is recorded." },
];

const navLink = "inline-flex min-h-11 items-center text-[15px] text-muted hover:text-ink";

export default function WelcomePage() {
  return (
    <div className="site">
      <header className="absolute inset-x-0 top-0 z-30">
        <div className="mx-auto flex h-20 w-[calc(100%-var(--gutter)*2)] max-w-[1440px] items-center gap-8">
          <Link href="/welcome" aria-label="modAI home"><BrandLogo height={26} /></Link>
          <nav className="flex flex-1 items-center gap-7">
            <a href="#access" className={navLink + " max-sm:hidden"}>Access</a>
            <a href="#invoices" className={navLink + " max-sm:hidden"}>Invoices</a>
            <a href="#questions" className={navLink + " max-sm:hidden"}>Questions</a>
          </nav>
          <Link href="/login" className={navLink}>Sign in</Link>
          <Link href="/signup" className="site-cta !min-h-11 !px-5 max-sm:!hidden">Get started</Link>
        </div>
      </header>

      <main>
        <AskDemo />

        <section className="border-y border-line bg-surface">
          <div className="site-wrap py-28 max-sm:py-20">
            <p className="display max-w-[21em] text-[clamp(28px,4vw,58px)] !leading-[1.22]">
              Most AI tools copy your company&apos;s knowledge to someone else&apos;s cloud. modAI <span className="read">reads it where it already is</span>, on your own servers, and <span className="read">shows its sources</span>.
            </p>
          </div>
        </section>

        <section id="access" className="site-wrap scroll-mt-6 py-32 max-sm:py-20"><WhoSees /></section>
        <section id="invoices" className="site-wrap scroll-mt-6 pb-32 pt-8 max-sm:pb-20"><InvoiceDemo /></section>

        <section className="border-t border-line bg-surface">
          <dl className="site-wrap grid gap-x-[8%] sm:grid-cols-2 [&>div]:border-line [&>div]:py-10 max-sm:[&>div+div]:border-t sm:[&>div:nth-child(n+3)]:border-t">
            {ALSO.map((x) => (
              <div key={x.title}>
                <dt className="display text-[clamp(21px,2vw,28px)]">{x.title}</dt>
                <dd className="mt-3 max-w-[46ch] text-[16px] leading-[1.6] text-muted">{x.body}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="questions" className="site-wrap scroll-mt-6 grid gap-x-[6%] gap-y-8 py-28 max-sm:py-20 lg:grid-cols-[1fr_2fr]">
          <h2 className="display text-[clamp(28px,3.3vw,48px)]">Questions</h2>
          <div>
            {QUESTIONS.map((x) => (
              <details key={x.q} className="faq group border-b border-line-strong">
                <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-6 py-4 text-[18px] font-medium transition-[padding] duration-300 hover:pl-2 [&::-webkit-details-marker]:hidden">
                  {x.q} <Plus size={20} strokeWidth={1.6} aria-hidden className="shrink-0 text-muted transition-transform duration-300 group-open:rotate-45" />
                </summary>
                <p className="max-w-[62ch] pb-7 text-[16px] leading-[1.65] text-muted">{x.a}</p>
              </details>
            ))}
          </div>
        </section>

        <section className="bg-paper text-paper-ink">
          <div className="site-wrap flex flex-wrap items-end justify-between gap-10 py-24 max-sm:py-16">
            <h2 className="display max-w-[14em] text-[clamp(34px,5vw,72px)]">Put your own pages on the desk.</h2>
            <div className="flex flex-wrap items-center gap-6">
              <Link href="/signup" className="inline-flex min-h-13 items-center rounded-[3px] bg-canvas px-7 text-[16px] font-semibold text-ink transition-transform hover:bg-surface active:scale-[.97]">Get started</Link>
              <TalkToEngineer className="inline-flex min-h-11 items-center gap-2 text-[16px] font-medium hover:underline hover:underline-offset-4" />
            </div>
          </div>
        </section>
      </main>

      <footer className="site-wrap flex flex-wrap items-center justify-between gap-4 py-7 text-[14px] text-muted">
        <span>© {new Date().getFullYear()} modAI</span>
        <nav className="flex gap-7"><Link href="/login" className="py-1.5 hover:text-ink">Sign in</Link><a href="#questions" className="py-1.5 hover:text-ink">Questions</a></nav>
      </footer>
    </div>
  );
}
