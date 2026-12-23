import Link from "next/link";
import { Aurora } from "@/components/Aurora";
import { BrandLogo } from "@/components/Logo";

export const metadata = {
  title: "modAI · AI-native infrastructure for your internal team",
  description: "AI-native infrastructure for your internal team. Your data stays on your premises.",
};

const PRINCIPLES = [
  {
    title: "Private",
    body: "Runs on your servers with local models. Documents, questions and answers never leave your network.",
  },
  {
    title: "Permission-aware",
    body: "Every answer is drawn only from what the person asking is allowed to read, down to the team and the file.",
  },
  {
    title: "Auditable",
    body: "Every question, download and change is written to an append-only record your IT and compliance teams can export.",
  },
];

const CAPABILITIES = [
  {
    seed: "cap-hub",
    title: "Knowledge Hub",
    body: "Publish handbooks, policies and guides to exactly the teams and roles that need them, and nobody else.",
  },
  {
    seed: "cap-assistant",
    title: "Assistant and agents",
    body: "Assistants for onboarding, research and operations that answer from your sources and cite every claim.",
  },
  {
    seed: "cap-docs",
    title: "Documents",
    body: "Write, summarise and rewrite with AI beside the page, grounded in the workspace's own knowledge.",
  },
  {
    seed: "cap-admin",
    title: "Administration",
    body: "Teams, roles, models, retention and audit in one console, with live usage and health.",
  },
];

// Abstract light tiles scattered around the statement section: [left %, top %, width px, height px, seed, dim].
const TILES: [number, number, number, number, string, boolean][] = [
  [2, 6, 230, 150, "t1", false],
  [24, 2, 170, 110, "t2", true],
  [58, 0, 250, 120, "t3", false],
  [83, 8, 200, 210, "t4", false],
  [0, 44, 150, 210, "t5", true],
  [13, 66, 190, 120, "t6", false],
  [86, 46, 170, 160, "t7", true],
  [72, 70, 260, 170, "t8", false],
  [33, 78, 220, 140, "t9", true],
  [55, 82, 130, 110, "t10", false],
];

function Cta({ href, children, primary }: { href: string; children: React.ReactNode; primary?: boolean }) {
  return (
    <Link
      href={href}
      className={
        primary
          ? "inline-flex h-12 items-center justify-center bg-ink px-7 text-[15px] font-medium text-on-ink transition-colors hover:bg-ink/85"
          : "inline-flex h-12 items-center justify-center bg-white/[0.06] px-7 text-[15px] font-medium text-ink ring-1 ring-white/20 backdrop-blur transition-colors hover:bg-white/[0.12]"
      }
    >
      {children}
    </Link>
  );
}

export default function WelcomePage() {
  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Navigation */}
      <header className="absolute inset-x-0 top-0 z-30">
        <div className="mx-auto flex max-w-[1240px] items-center justify-between px-6 py-6 sm:px-10">
          <BrandLogo height={24} />
          <nav className="hidden items-center gap-10 text-[14px] text-ink/80 md:flex">
            <a href="#why" className="transition-colors hover:text-ink">Why modAI</a>
            <a href="#platform" className="transition-colors hover:text-ink">Platform</a>
          </nav>
          <Link
            href="/login"
            className="inline-flex h-11 items-center px-5 text-[14px] font-medium ring-1 ring-white/25 transition-colors hover:bg-white/[0.08]"
          >
            Sign in
          </Link>
        </div>
      </header>

      {/* Hero */}
      <Aurora seed="modai-hero" palette={0} intensity={1.15} className="min-h-[100svh]">
        <section className="relative mx-auto flex min-h-[100svh] max-w-[1240px] flex-col items-center justify-center px-6 pb-36 pt-32 text-center">
          <h1 className="max-w-[16ch] font-serif text-[clamp(2.9rem,7vw,6.4rem)] leading-[0.95]">
            AI-native infrastructure for your internal team.
          </h1>
          <p className="mt-7 max-w-[31rem] text-[clamp(1.05rem,1.5vw,1.25rem)] leading-[1.45] text-ink/80">
            Your data stays on your premises. modAI runs on your own servers with local models, and every answer cites its source.
          </p>
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            <Cta href="/signup" primary>Get started</Cta>
            <Cta href="/login">Sign in</Cta>
          </div>
          <div className="absolute inset-x-0 bottom-10 flex flex-col items-center gap-4 px-6">
            <span className="text-[13px] text-ink/60">Runs entirely on</span>
            <div className="flex flex-wrap justify-center gap-x-12 gap-y-2 font-serif text-[1.15rem] text-ink/85">
              <span>Your servers</span>
              <span>Your models</span>
              <span>Your network</span>
            </div>
          </div>
        </section>
      </Aurora>

      {/* Statement */}
      <section className="relative overflow-hidden bg-[#1c1c1c]">
        <div className="pointer-events-none absolute inset-0 hidden md:block">
          {TILES.map(([left, top, width, height, seed, dim]) => (
            <div key={seed} className={dim ? "absolute opacity-45" : "absolute"} style={{ left: `${left}%`, top: `${top}%`, width, height }}>
              <Aurora seed={seed} animated={false} blur={14} intensity={1.6} className="h-full w-full ring-1 ring-white/5" />
            </div>
          ))}
        </div>
        <div className="relative mx-auto flex min-h-[92vh] max-w-[1240px] flex-col items-center justify-center px-6 py-32 text-center">
          <div className="absolute inset-0 -z-0 bg-[radial-gradient(45%_40%_at_50%_50%,#1c1c1c_55%,transparent)]" />
          <h2 className="relative font-serif text-[clamp(2.6rem,6.4vw,5.6rem)] leading-[0.98]">Your knowledge. Connected.</h2>
          <p className="relative mt-6 max-w-[34rem] text-[clamp(1rem,1.4vw,1.2rem)] leading-[1.5] text-ink/75">
            Search, write and ask across everything your team knows.
            <br className="hidden sm:block" /> Every answer shows where it came from.
          </p>
          <div className="relative mt-10">
            <Cta href="/signup" primary>Get started</Cta>
          </div>
        </div>
      </section>

      {/* Why */}
      <section id="why" className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_50%_at_80%_10%,rgb(70_80_120/0.22),transparent_70%)]" />
        <div className="relative mx-auto max-w-[1240px] px-6 py-28 sm:px-10">
          <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
            <h2 className="font-serif text-[1.9rem] !font-medium !tracking-[-0.03em]">Why modAI</h2>
            <span className="text-[13px] text-ink/55">Built for your premises, not someone else&apos;s cloud</span>
          </div>
          <div className="mt-16 max-w-[66rem] space-y-8 font-serif text-[clamp(1.9rem,3.6vw,3.3rem)] !font-medium leading-[1.14] !tracking-[-0.035em]">
            <p>
              <span className="text-ink">Your team&apos;s knowledge lives in documents.</span>{" "}
              <span className="text-ink/40">Yet the AI tools that understand it send it somewhere else: </span>
              <span className="text-ink">off-site</span>
              <span className="text-ink/40">, </span>
              <span className="text-ink">unaudited</span>
              <span className="text-ink/40">, and </span>
              <span className="text-ink">open to everyone</span>
              <span className="text-ink/40">.</span>
            </p>
            <p>
              <span className="text-ink/40">modAI keeps </span>
              <span className="text-ink">intelligence on your premises</span>
              <span className="text-ink/40">: models that </span>
              <span className="text-ink">read, cite and answer</span>
              <span className="text-ink/40"> from your own documents, inside your own network.</span>
            </p>
          </div>
          <div className="mt-24 grid gap-12 md:grid-cols-3">
            {PRINCIPLES.map((p, i) => (
              <div key={p.title} className="border-t border-white/15 pt-6">
                <span className="text-[13px] text-ink/50">{String(i + 1).padStart(2, "0")}</span>
                <h3 className="mt-8 text-[1.15rem] font-medium">{p.title}</h3>
                <p className="mt-3 max-w-[21rem] text-[15px] leading-[1.6] text-ink/65">{p.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Platform */}
      <section id="platform" className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(55%_45%_at_15%_20%,rgb(60_70_110/0.25),transparent_70%)]" />
        <div className="relative mx-auto max-w-[1240px] px-6 pb-32 pt-12 sm:px-10">
          <p className="eyebrow text-center !text-ink/55">What modAI does</p>
          <h2 className="mt-5 text-center font-serif text-[clamp(2.2rem,4.4vw,3.6rem)] !font-medium leading-[1.05] !tracking-[-0.04em]">
            Ask your team&apos;s knowledge. Check every answer.
          </h2>
          <div className="caps mt-16 flex flex-col gap-3 md:h-[560px] md:flex-row">
            {CAPABILITIES.map((c, i) => (
              <Aurora
                key={c.title}
                seed={c.seed}
                className={
                  "group/cap min-h-[260px] ring-1 ring-white/10 transition-[flex-grow] duration-700 ease-[cubic-bezier(.2,.7,.2,1)] md:min-h-0 md:flex-1 md:hover:flex-[3.2] " +
                  (i === 0 ? "md:[.caps:not(:hover)_&]:flex-[3.2]" : "")
                }
              >
                <div className="flex h-full flex-col items-center justify-end px-6 pb-12 text-center">
                  <span className="border border-white/35 px-2 py-0.5 text-[12px] text-ink/85">{String(i + 1).padStart(2, "0")}</span>
                  <h3 className="mt-6 max-w-[14rem] text-[1.45rem] font-medium leading-[1.2] tracking-[-0.02em]">{c.title}</h3>
                  {/* The description opens with its card (grid rows 0fr to 1fr), so every title sits at the same height. */}
                  <div
                    className={
                      "grid w-full grid-rows-[1fr] transition-[grid-template-rows,opacity] duration-700 ease-[cubic-bezier(.2,.7,.2,1)] md:grid-rows-[0fr] md:opacity-0 md:group-hover/cap:grid-rows-[1fr] md:group-hover/cap:opacity-100 " +
                      (i === 0 ? "md:[.caps:not(:hover)_&]:grid-rows-[1fr] md:[.caps:not(:hover)_&]:opacity-100" : "")
                    }
                  >
                    <div className="overflow-hidden">
                      <p className="mx-auto mt-5 max-w-[24rem] text-[15px] leading-[1.6] text-ink/75">{c.body}</p>
                    </div>
                  </div>
                </div>
              </Aurora>
            ))}
          </div>
        </div>
      </section>

      {/* Closing */}
      <Aurora seed="modai-close" palette={2} className="border-t border-white/10">
        <section className="mx-auto flex max-w-[1240px] flex-col items-center px-6 py-36 text-center">
          <h2 className="font-serif text-[clamp(2.4rem,5.4vw,4.6rem)] leading-[1]">Bring intelligence home.</h2>
          <p className="mt-6 max-w-[30rem] text-[1.1rem] leading-[1.5] text-ink/75">
            One command installs the whole platform on your own server, CPU or GPU. Your data never leaves.
          </p>
          <div className="mt-10 flex flex-wrap justify-center gap-3">
            <Cta href="/signup" primary>Get started</Cta>
            <Cta href="/login">Sign in</Cta>
          </div>
        </section>
      </Aurora>

      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-[1240px] flex-wrap items-center justify-between gap-4 px-6 py-8 text-[11px] uppercase tracking-[0.16em] text-ink/45 sm:px-10">
          <span>© {new Date().getFullYear()} modAI · AI-native infrastructure, on your premises</span>
          <span>Private · Permission-aware · Auditable</span>
        </div>
      </footer>
    </div>
  );
}
