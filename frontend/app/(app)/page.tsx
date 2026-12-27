"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowUpRight, FileText } from "lucide-react";
import type { Activity, DocSummary } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { DocumentList } from "@/components/DocumentList";
import { GettingStarted } from "@/components/GettingStarted";
import { NewDocumentButton } from "@/components/NewDocument";
import { EmptyState, Skeleton } from "@/components/ui";
import { Panels } from "@/components/site/Panels";

type Insights = {
  stats: { documents: number; projects: number; files_ready: number; files_processing: number; files_failed: number };
  knowledge_gaps: string[];
  themes: { term: string; documents: number }[];
  recommendations: { kind: string; text: string; action: string }[];
  activity_series: { week: string; documents: number }[];
  forecast: { available: boolean; reason?: string; next_week_documents?: number; trend?: string };
};

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** Section heading with a rule, as on the public home page. */
function Rule({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex items-end justify-between gap-6 border-b border-white/15 pb-6">
      <h2 className="font-serif text-[clamp(22px,2.2vw,30px)] !font-medium leading-[1.2] !tracking-[-0.025em]">{title}</h2>
      <span className="text-[13px] text-muted">{children}</span>
    </div>
  );
}

function Column({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="min-w-0 border-t border-white/20 pt-5">
      <span className="block text-[13px] tabular-nums text-faint">{String(n).padStart(2, "0")}</span>
      <h3 className="mb-4 mt-6 font-serif text-lg !font-medium !tracking-[-0.025em]">{title}</h3>
      {children}
    </section>
  );
}

export default function HomePage() {
  const { user, ws, workspace, workspaces, canEdit, isAdmin, business } = useWorkspace();
  const router = useRouter();
  // Someone brand new, such as a first single sign-on, starts with the welcome.
  const fresh = isAdmin && workspaces.length === 1 && !!business?.empty && (business.status === "new" || business.status === "started");
  useEffect(() => {
    if (fresh) router.replace("/start");
  }, [fresh, router]);
  const [ask, setAsk] = useState("");
  const docs = useApi<DocSummary[]>(ws("/documents?limit=6"));
  const activity = useApi<Activity[]>(ws("/activity?limit=8"));
  const insights = useApi<Insights>(ws("/insights"));
  const i = insights.data;
  const today = new Date().toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
  const link = (href: string, label: string) => <Link href={href} className="site-cta">{label}</Link>;

  const actions = [
    ...(canEdit
      ? [{ palette: 0, title: "Write", body: "Start a spec, take meeting notes or use a template. What you write becomes searchable knowledge.", action: <NewDocumentButton trigger={(open) => <button onClick={open} className="site-cta">New document</button>} /> }]
      : []),
    { palette: 4, title: "Add knowledge", body: "Upload files, and modAI reads and indexes them so answers can cite the exact passage.", action: link("/knowledge", "Upload files") },
    { palette: 1, title: "Ask", body: "Put a question to everything you are allowed to read, and check the sources behind each answer.", action: link("/assistant", "Open the assistant") },
    { palette: 2, title: "Automate", body: "Run a workflow to summarize, compare or research across your documents, step by step.", action: link("/workflows", "See workflows") },
  ];

  return (
    <div className="overflow-clip pb-24 text-white [--rise-end:360px]">
      <section className="app-stage">
        <div className="site-enter w-full">
          <h1 className="site-h1"><span>{greeting()},</span> <span>{user.name.split(" ")[0]}.</span></h1>
          <p className="site-lede">{business?.name ? `What do you want to know about ${business.name}?` : "What does your workspace know?"}</p>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (ask.trim()) router.push(`/assistant?q=${encodeURIComponent(ask)}`);
          }}
          className="site-enter mt-8 flex w-full max-w-[620px] border border-white/25 bg-[#121212]/55 backdrop-blur-md transition-colors [animation-delay:120ms] focus-within:border-white/70"
        >
          <input
            value={ask}
            onChange={(e) => setAsk(e.target.value)}
            placeholder="Ask your whole company"
            className="min-w-0 flex-1 bg-transparent px-5 text-[16px] outline-none placeholder:text-white/65"
            aria-label="Ask modAI"
          />
          <button className="site-cta m-1.5">Ask</button>
        </form>
        <div className="site-under site-enter [animation-delay:240ms]">
          <p className="text-[13px] text-white/75">{today}, in {workspace.name}</p>
          <ul className="mx-auto mt-4 flex max-w-[560px] items-center justify-between gap-4 px-6 font-serif text-[clamp(14px,1.35vw,19px)] !font-medium !tracking-[-0.03em] text-white/90">
            <li><Link href="/documents" className="hover:text-white">{i ? plural(i.stats.documents, "document") : "Documents"}</Link></li>
            <li><Link href="/knowledge" className="hover:text-white">{i ? plural(i.stats.files_ready, "file") : "Files"}</Link></li>
            <li><Link href="/projects" className="hover:text-white">{i ? plural(i.stats.projects, "project") : "Projects"}</Link></li>
          </ul>
        </div>
      </section>

      <GettingStarted key={workspace.id} onExamples={() => (docs.reload(), insights.reload(), activity.reload())} />

      <section className="site-rise site-wrap relative pt-10">
        <div aria-hidden className="site-glow [--ga:0.12] [--gx:70%] [--gy:40%]" />
        <Rule title="Recent documents"><Link href="/documents" className="hover:text-white">View all</Link></Rule>
        <div className="[&>div]:border-t-0">
          {docs.data && docs.data.length === 0 ? (
            <EmptyState
              icon={<FileText size={20} strokeWidth={1.4} />}
              title="No documents yet"
              description="Write a spec, take meeting notes, or start from a template. Everything you write becomes searchable knowledge."
              action={<NewDocumentButton label="Create a document" />}
            />
          ) : (
            <DocumentList docs={docs.data} loading={docs.loading} numbered />
          )}
        </div>
      </section>

      <section className="site-rise site-wrap relative pt-28 max-sm:pt-20">
        <div aria-hidden className="site-glow [--gx:28%] [--gy:30%]" />
        <div className="mb-10 text-center">
          <h2 className="text-balance font-serif text-[clamp(27px,3.1vw,42px)] !font-medium leading-[1.2] !tracking-[-0.035em]">What do you want to do?</h2>
        </div>
        <div className="[--panel-height:460px]"><Panels items={actions} /></div>
      </section>

      <section className="site-rise site-wrap relative pt-28 max-sm:pt-20">
        <Rule title="Your workspace" />
        <div className="mt-12 grid gap-x-[4%] gap-y-12 lg:grid-cols-3">
          <Column n={1} title="Documents per week">
            {i ? <WeeklyBars series={i.activity_series} forecast={i.forecast} /> : <Skeleton className="h-12" />}
          </Column>
          <Column n={2} title="Latest activity">
            {activity.loading && !activity.data && <Skeleton className="h-12" />}
            {activity.data?.length === 0 && <p className="text-[15px] leading-[1.6] text-muted">Activity from you and your team will appear here.</p>}
            <ul className="space-y-3.5">
              {activity.data?.slice(0, 6).map((a) => (
                <li key={a.id} className="text-[15px] leading-[1.5]">
                  {a.actor?.name ?? "Someone"} <span className="text-muted">{a.summary}</span>
                  <span className="block text-[12.5px] text-faint">{timeAgo(a.created_at)}</span>
                </li>
              ))}
            </ul>
          </Column>
          <Column n={3} title={i?.recommendations.length ? "Suggestions" : "Themes"}>
            <ul className="space-y-3 text-[15px] leading-[1.5]">
              {i?.recommendations.map((r, idx) => (
                <li key={idx}>
                  <Link href={r.action} className="group flex items-start justify-between gap-4 text-muted hover:text-white">
                    {r.text} <ArrowUpRight size={16} strokeWidth={1.4} className="mt-1 shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
            {!!i?.themes.length && (
              <ul className="mt-6 flex flex-wrap gap-2 first:mt-0">
                {i.themes.slice(0, 8).map((t) => (
                  <li key={t.term}>
                    <Link href={`/assistant?q=${encodeURIComponent(`What do our documents say about ${t.term}?`)}`} className="inline-flex border border-white/20 px-3 py-1.5 text-[13px] text-muted hover:border-white/50 hover:text-white">
                      {t.term}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {i && !i.recommendations.length && !i.themes.length && <p className="text-[15px] leading-[1.6] text-muted">Themes appear once a few documents share them.</p>}
          </Column>
        </div>
      </section>

      {!!i?.knowledge_gaps.length && (
        <section className="site-rise site-wrap relative pt-28 max-sm:pt-20">
          <Rule title="Knowledge gaps"><span className="max-sm:hidden">Questions the workspace couldn&apos;t answer well</span></Rule>
          <ul className="mt-10 space-y-3 font-serif text-[clamp(22px,2.6vw,36px)] !font-medium leading-[1.2] !tracking-[-0.035em]">
            {i.knowledge_gaps.map((g) => (
              <li key={g} className="truncate">{g}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function WeeklyBars({ series, forecast }: { series: Insights["activity_series"]; forecast: Insights["forecast"] }) {
  const max = Math.max(1, ...series.map((s) => s.documents));
  return (
    <div>
      <div className="flex h-12 items-end gap-[5px] border-b border-line" role="img" aria-label="Documents created per week, last 8 weeks">
        {series.map((s) => (
          <div key={s.week} className="flex-1" title={`Week of ${s.week}: ${s.documents}`}>
            <div className={s.documents ? "bg-accent" : "bg-line"} style={{ height: `${Math.max(2, (s.documents / max) * 44)}px` }} />
          </div>
        ))}
      </div>
      <p className="mt-2 flex justify-between font-mono text-[10.5px] uppercase tracking-[0.1em] text-faint">
        <span>8 wks</span>
        <span>Now</span>
      </p>
      <p className="mt-3 text-[12.5px] leading-relaxed text-faint">
        {forecast.available ? `Trend: ${forecast.trend}. About ${forecast.next_week_documents} expected next week.` : forecast.reason}
      </p>
    </div>
  );
}
