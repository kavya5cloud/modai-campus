import Link from "next/link";
import { Network, Cpu, Plus, Server } from "lucide-react";
import { BrandLogo } from "@/components/Logo";
import { TalkToEngineer } from "@/components/TalkToEngineer";
import { Hero } from "@/components/site/Hero";
import { Panels } from "@/components/site/Panels";
import "@fontsource-variable/geist";
import "@fontsource-variable/manrope";
import "@/components/site/parallax.css";

export const metadata = {
  title: "modAI · Superintelligence for your company, on your premises only",
  description: "One AI that reads what your company has written, works through hard questions and cites every answer, on your own servers.",
};

// This website itself may be a hosted copy. Say so where it invites people to sign up.
const HOSTED = !!process.env.VERCEL;

const PRINCIPLES = [
  { title: "Private", body: "Runs on your servers with local models. Documents, questions and answers never leave your network." },
  { title: "Permission-aware", body: "Every answer is drawn only from what the person asking is allowed to read, down to the team and the file." },
  { title: "Auditable", body: "Questions, downloads and changes go to an append-only record that IT and compliance can export." },
];

const CAPABILITIES = [
  { palette: 0, title: "Cited answers", body: "Ask in plain words and get an answer drawn from your own documents, with every claim linked to the passage it came from." },
  { palette: 4, title: "Trusted knowledge", body: "Every page has an owner and a review date. Verified pages rank higher, and outdated ones say so before anyone relies on them." },
  { palette: 1, title: "Agent access", body: "Connect Claude Code, Codex or your own scripts. Each agent sees only what its owner can, and every call is recorded." },
  { palette: 2, title: "Knowledge Hub", body: "Publish handbooks, policies and guides to exactly the teams and roles that need them, and nobody else." },
];

const QUESTIONS = [
  { q: "What do you mean by superintelligence?", a: "One AI that has read everything your company has written down, which no single person has. It connects pages from different teams, works through hard questions in steps and shows its sources. It is as capable as the AI model you connect, it can be wrong, and it tells you when your pages don't cover something." },
  { q: "Does our data leave our network?", a: "Not when modAI runs on your own servers with a local model. If an administrator connects an outside AI service instead, questions and the passages used to answer them go to that service, and the setup screen says so. Outside services are off by default on your own servers." + (HOSTED ? " An account you create on this website is a hosted trial, so its data is stored in our cloud hosting instead." : "") },
  { q: "How do we know an answer is right?", a: "Each answer links to the passages it came from, so you can open the source and check. When your documents don't cover a question, modAI tells you." },
  { q: "Do we need a GPU?", a: "No. modAI runs on an ordinary server, and a GPU makes written answers faster. Without any AI model, search and cited passages still work." },
  { q: "Can we use our existing sign-in?", a: "Yes. modAI supports single sign-on through OpenID Connect, which Microsoft Entra ID, Okta, Google Workspace and Keycloak provide." },
  { q: "What can it read?", a: "PDF, Word, Markdown, text, CSV, JSON and HTML files, and everything your team writes in modAI." },
  { q: "Can our coding agents use it?", a: "Yes. modAI is an MCP server. Each person creates a token that sees only what they can see, and every call is recorded." },
];

const RUNS_ON = [
  { icon: Server, label: "Your servers" },
  { icon: Cpu, label: "Your models" },
  { icon: Network, label: "Your network" },
];

const navLink = "inline-flex min-h-11 items-center text-[14px] text-[#d9d8d4] hover:text-white";

export default function WelcomePage() {
  return (
    <div className="site text-white">
      <div aria-hidden className="site-air" />

      <header className="absolute inset-x-0 top-0 z-30">
        <div className="site-wrap grid h-24 grid-cols-[1fr_auto_1fr] items-center gap-4">
          <Link href="/welcome" aria-label="modAI home" className="justify-self-start"><BrandLogo height={26} /></Link>
          <nav className="flex items-center gap-5 sm:gap-10">
            <a href="#why" className={navLink}>Why modAI</a>
            <a href="#platform" className={navLink + " max-sm:hidden"}>Platform</a>
          </nav>
          <div className="flex items-center gap-2.5 justify-self-end">
          <TalkToEngineer className="hidden min-h-11 items-center gap-2 px-3 text-[14px] text-[#d9d8d4] hover:text-white lg:inline-flex" />
          <Link href="/login" className="inline-flex min-h-11 items-center border border-white/25 bg-white/[0.06] px-[18px] text-[14px] font-medium hover:bg-white/[0.13]">
            Sign in
          </Link>
          </div>
        </div>
      </header>

      <main>
        <Hero
          first={
            <div className="site-enter">
              <h1 className="site-h1"><span>Superintelligence</span> <span>for your company.</span></h1>
              <p className="site-lede">One AI that reads what your team knows, works through hard questions and cites every answer.</p>
            </div>
          }
          second={
            <>
              <h2 className="site-h2">On your premises only.</h2>
              <p className="site-lede">Your documents, your models and your answers stay on your own servers. Nothing leaves the building.</p>
            </>
          }
          action={
            <div className="site-enter flex flex-wrap items-center justify-center gap-3 [animation-delay:120ms]">
            <Link href="/signup" className="inline-flex min-h-13 items-center bg-white px-7 font-serif text-[16px] !font-medium !tracking-normal text-[#121212] hover:bg-[#d9d8d4]">
              Get started
            </Link>
            <TalkToEngineer className="inline-flex min-h-13 items-center gap-2.5 border border-white/30 bg-white/[0.06] px-6 font-serif text-[16px] !font-medium !tracking-normal hover:bg-white/[0.13]" />
            </div>
          }
          footer={
            <div className="site-enter text-center [animation-delay:240ms]">
              <p className="text-[13px] text-[#b9b8b4]">Runs entirely on</p>
              <ul className="mx-auto mt-4 flex max-w-[560px] items-center justify-between gap-4 px-6 font-serif text-[clamp(14px,1.35vw,19px)] !font-medium !tracking-[-0.03em] text-white/90">
                {RUNS_ON.map(({ icon: Icon, label }) => (
                  <li key={label} className="flex items-center gap-2.5 whitespace-nowrap">
                    <Icon size={20} strokeWidth={1.5} className="max-sm:hidden" /> {label}
                  </li>
                ))}
              </ul>
              {HOSTED && <p className="mx-auto mt-4 max-w-[36em] px-6 text-[13px] text-[#b9b8b4]">Get started opens a hosted trial. Install modAI to run it on your own servers.</p>}
            </div>
          }
        />

        <section id="why" className="site-rise site-wrap relative pt-16">
          <div aria-hidden className="site-glow [--ga:0.12] [--gx:70%] [--gy:40%]" />
          <div className="mb-11 flex items-end justify-between gap-6 border-b border-white/15 pb-6">
            <h2 className="font-serif text-[clamp(22px,2.2vw,30px)] !font-medium leading-[1.2] !tracking-[-0.025em]">Why modAI</h2>
            <span className="text-[13px] text-[#b9b8b4] max-sm:hidden">Built for your premises, not someone else&apos;s cloud</span>
          </div>
          <p className="mt-16 max-w-[22em] font-serif text-[clamp(28px,3.4vw,48px)] !font-medium leading-[1.15] !tracking-[-0.035em] text-[#7d7c79]">
            <span className="text-white">Your team&apos;s knowledge lives in documents.</span> Yet the AI tools that understand it send it somewhere else:{" "}
            <span className="text-white">off-site</span>, <span className="text-white">unaudited</span>, and <span className="text-white">out of your control</span>.
            <span className="mt-[.5em] block">
              modAI keeps <span className="text-white">intelligence on your premises</span>: models that <span className="text-white">read, cite, and answer</span> in place.
            </span>
          </p>
          <ol className="mt-14 grid gap-x-[4%] gap-y-10 sm:mt-20 sm:grid-cols-3">
            {PRINCIPLES.map((p, i) => (
              <li key={p.title} className="border-t border-white/20 pt-5">
                <span className="block text-[13px] tabular-nums text-[#9d9c99]">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="mt-6 font-serif text-lg !font-medium !tracking-[-0.025em]">{p.title}</h3>
                <p className="mt-2.5 max-w-[34ch] text-[15px] leading-[1.6] text-[#b9b8b4]">{p.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="platform" className="site-rise site-wrap relative pb-24 pt-36 max-sm:pt-24">
          <div aria-hidden className="site-glow [--gx:28%] [--gy:30%]" />
          <div className="site-drift mb-10 text-center [--depth:50px]">
            <p className="text-[11px] uppercase tracking-[0.16em] text-[#b9b8b4]">What modAI does</p>
            <h2 className="mt-4 text-balance font-serif text-[clamp(27px,3.1vw,42px)] !font-medium leading-[1.2] !tracking-[-0.035em]">Ask what you know. Check every answer.</h2>
          </div>
          <Panels items={CAPABILITIES} />
        </section>

        <section id="questions" className="site-rise site-wrap relative pb-32 pt-10">
          <div className="grid gap-x-[6%] gap-y-10 border-t border-white/25 pt-10 lg:grid-cols-[1fr_2fr]">
            <h2 className="font-serif text-[clamp(22px,2.2vw,30px)] !font-medium leading-[1.2] !tracking-[-0.025em]">Questions</h2>
            <div>
              {QUESTIONS.map((x) => (
                <details key={x.q} className="group border-b border-white/15 first:border-t lg:first:border-t-0">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-6 py-4 font-serif text-[18px] [&::-webkit-details-marker]:hidden">
                    {x.q} <Plus size={18} strokeWidth={1.4} aria-hidden className="shrink-0 text-[#b9b8b4] transition-transform group-open:rotate-45" />
                  </summary>
                  <p className="max-w-[62ch] pb-6 text-[15px] leading-[1.65] text-[#b9b8b4]">{x.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="site-wrap flex flex-wrap items-center justify-between gap-4 border-t border-white/25 py-5">
        <span className="text-[11px] uppercase text-[#d9d8d4]">© {new Date().getFullYear()} modAI · On your premises</span>
        <nav className="flex gap-7 text-[13px] text-[#d9d8d4]">
          <Link href="/signup" className="py-1.5 hover:text-white">Get started</Link>
          <TalkToEngineer icon={false} className="py-1.5 hover:text-white" />
          <a href="#why" className="py-1.5 hover:text-white">Why modAI</a>
          <a href="#platform" className="py-1.5 hover:text-white">Platform</a>
        </nav>
      </footer>
    </div>
  );
}
