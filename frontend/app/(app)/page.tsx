"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowUpRight, FileText, Sparkles } from "lucide-react";
import type { Activity, DocSummary } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { DocumentList } from "@/components/DocumentList";
import { NewDocumentButton } from "@/components/NewDocument";
import { EmptyState, Skeleton, cx } from "@/components/ui";
import { Aurora } from "@/components/Aurora";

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

function longDate(d = new Date()) {
  const day = d.getDate();
  const suffix = day % 10 === 1 && day !== 11 ? "st" : day % 10 === 2 && day !== 12 ? "nd" : day % 10 === 3 && day !== 13 ? "rd" : "th";
  return `${d.toLocaleDateString("en-US", { month: "long" })} ${day}${suffix}, ${d.getFullYear()}`;
}

export default function HomePage() {
  const { user, ws, workspace } = useWorkspace();
  const router = useRouter();
  const [ask, setAsk] = useState("");
  const docs = useApi<DocSummary[]>(ws("/documents?limit=6"));
  const activity = useApi<Activity[]>(ws("/activity?limit=8"));
  const insights = useApi<Insights>(ws("/insights"));
  const i = insights.data;
  const weekday = new Date().toLocaleDateString("en-US", { weekday: "long" });

  return (
    <div className="mx-auto max-w-[1240px] px-6 pb-24 pt-16 lg:px-14">
      <header className="flex flex-wrap items-end justify-between gap-8 border-b border-line pb-14">
        <h1 className="font-serif text-[3.2rem] leading-[1] sm:text-[4.2rem]">
          {greeting()},
          <br />
          {user.name.split(" ")[0]}
        </h1>
        <p className="font-mono text-[12px] leading-[1.9] text-faint sm:text-right">
          {weekday}.
          <br />
          {i ? `${i.stats.documents} ${i.stats.documents === 1 ? "document" : "documents"}, ${i.stats.files_ready} ${i.stats.files_ready === 1 ? "file" : "files"}, ${i.stats.projects} ${i.stats.projects === 1 ? "project" : "projects"} in ${workspace.name}.` : "\u00a0"}
        </p>
      </header>

      <div className="grid gap-12 pt-12 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-16">
        <aside className="order-2 space-y-12 lg:sticky lg:top-12 lg:order-1 lg:self-start">
          <nav aria-label="Start">
            <p className="meta mb-4">Start</p>
            <ul className="space-y-3 font-mono text-[13px] uppercase tracking-[0.1em]">
              <li>
                <NewDocumentButton
                  trigger={(open) => (
                    <button onClick={open} className="group flex items-center gap-3 uppercase tracking-[0.1em] text-ink">
                      <span className="h-4 w-[2px] bg-ink" /> New document
                    </button>
                  )}
                />
              </li>
              {[
                ["/knowledge", "Upload files"],
                ["/assistant", "Ask the assistant"],
                ["/workflows", "Run a workflow"],
              ].map(([href, label]) => (
                <li key={href}>
                  <Link href={href} className="flex items-center gap-3 text-muted transition-colors hover:text-ink">
                    <span className="h-4 w-[2px]" /> {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {i && (
            <section>
              <p className="meta mb-4">Activity</p>
              <WeeklyBars series={i.activity_series} forecast={i.forecast} />
            </section>
          )}

          {!!i?.themes.length && (
            <section>
              <p className="meta mb-4">Themes</p>
              <ul className="space-y-2 text-[14px]">
                {i.themes.slice(0, 8).map((t) => (
                  <li key={t.term}>
                    <Link
                      href={`/assistant?q=${encodeURIComponent(`What do our documents say about ${t.term}?`)}`}
                      className="flex items-baseline justify-between text-muted hover:text-ink"
                    >
                      <span>{t.term}</span>
                      <span className="font-mono text-[11px] text-faint">{String(t.documents).padStart(2, "0")}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </aside>

        <div className="order-1 min-w-0 lg:order-2">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (ask.trim()) router.push(`/assistant?q=${encodeURIComponent(ask)}`);
            }}
            className="relative h-[300px] overflow-hidden rounded-[3px] bg-subtle sm:h-[340px]"
          >
            <Aurora seed={workspace.id} className="absolute inset-0 h-full w-full" />
            <div className="absolute inset-x-4 bottom-4 flex items-center gap-3 rounded-[3px] bg-canvas/85 py-2 pl-4 pr-2 ring-1 ring-white/10 backdrop-blur transition-shadow focus-within:ring-white/25 sm:inset-x-8 sm:bottom-8">
              <Sparkles size={16} strokeWidth={1.5} className="shrink-0 text-accent" />
              <input
                value={ask}
                onChange={(e) => setAsk(e.target.value)}
                placeholder="Ask anything about your workspace…"
                className="min-w-0 flex-1 bg-transparent py-1.5 text-[15px] outline-none placeholder:text-faint"
                aria-label="Ask modAI"
              />
              <button aria-label="Ask" className={cx("flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] transition-colors", ask.trim() ? "bg-ink text-on-ink hover:bg-ink/85" : "text-faint hover:text-muted")}>
                <ArrowUpRight size={16} strokeWidth={1.5} />
              </button>
            </div>
          </form>
          <div className="mt-4 flex items-baseline justify-between gap-4 font-mono text-[11px] uppercase tracking-[0.14em]">
            <span className="whitespace-nowrap text-ink">
              Assistant <span className="ml-4 text-muted">{longDate()}</span>
            </span>
            <span className="hidden whitespace-nowrap text-faint sm:inline">Cites sources</span>
          </div>
          <p className="mt-3 font-serif text-[1.8rem] leading-[1.1] sm:text-[2.1rem]">What does your workspace know?</p>

          <section className="mt-20">
            <div className="mb-2 flex items-baseline justify-between">
              <h2 className="meta text-muted">Recent documents</h2>
              <Link href="/documents" className="font-mono text-[11.5px] uppercase tracking-[0.14em] text-faint hover:text-ink">View all</Link>
            </div>
            {docs.data && docs.data.length === 0 ? (
              <EmptyState
                icon={<FileText size={20} strokeWidth={1.4} />}
                title="No documents yet"
                description="Write a spec, take meeting notes, or start from a template. Everything you write becomes searchable knowledge."
                action={<NewDocumentButton label="Create a document" />}
              />
            ) : (
              <DocumentList docs={docs.data} loading={docs.loading} />
            )}
          </section>

          {!!i?.recommendations.length && (
            <section className="mt-16">
              <h2 className="meta mb-2 text-muted">Suggestions</h2>
              <ul className="border-t border-line">
                {i.recommendations.map((r, idx) => (
                  <li key={idx} className="border-b border-line">
                    <Link href={r.action} className="group flex items-center justify-between gap-6 py-4 text-[15px] text-muted transition-colors hover:text-ink">
                      <span>{r.text}</span>
                      <ArrowUpRight size={16} strokeWidth={1.4} className="shrink-0 text-faint transition group-hover:text-ink" />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="mt-16">
            <h2 className="meta mb-2 text-muted">Activity</h2>
            {activity.loading && !activity.data && (
              <div className="space-y-px">
                {[0, 1, 2].map((k) => (
                  <Skeleton key={k} className="my-3 h-4" />
                ))}
              </div>
            )}
            {activity.data?.length === 0 && <p className="py-6 text-sm text-faint">Activity from you and your team will appear here.</p>}
            <ul className="border-t border-line">
              {activity.data?.map((a) => (
                <li key={a.id} className="flex items-baseline gap-4 border-b border-line py-3.5 sm:gap-6">
                  <span className="w-16 shrink-0 sm:w-24 font-mono text-[11px] uppercase tracking-[0.12em] text-faint">{timeAgo(a.created_at)}</span>
                  <p className="min-w-0 flex-1 truncate text-[14px]">
                    <span>{a.actor?.name ?? "Someone"}</span> <span className="text-muted">{a.summary}</span>
                  </p>
                </li>
              ))}
            </ul>
          </section>

          {!!i?.knowledge_gaps.length && (
            <section className="mt-16">
              <h2 className="meta mb-1 text-muted">Knowledge gaps</h2>
              <p className="mb-4 text-[13px] text-faint">Questions the workspace couldn't answer well.</p>
              <ul className="space-y-2 font-serif text-[1.4rem] leading-snug text-muted">
                {i.knowledge_gaps.map((g) => (
                  <li key={g} className="truncate">“{g}”</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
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
