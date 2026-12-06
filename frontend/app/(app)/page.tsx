"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowUp, BookOpen, FileText, Lightbulb, Sparkles, TrendingUp, Upload } from "lucide-react";
import type { Activity, DocSummary } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { DocumentList } from "@/components/DocumentList";
import { NewDocumentButton } from "@/components/NewDocument";
import { EmptyState, Skeleton, cx } from "@/components/ui";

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

export default function HomePage() {
  const { user, ws } = useWorkspace();
  const router = useRouter();
  const [ask, setAsk] = useState("");
  const docs = useApi<DocSummary[]>(ws("/documents?limit=6"));
  const activity = useApi<Activity[]>(ws("/activity?limit=12"));
  const insights = useApi<Insights>(ws("/insights"));
  const i = insights.data;

  const today = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

  return (
    <div className="mx-auto max-w-[1120px] px-6 pb-20 pt-14 lg:px-14">
      <div className="mb-10">
        <p className="eyebrow mb-3">{today}</p>
        <h1 className="font-serif text-[2.6rem] leading-[1.02] sm:text-[3.25rem]">
          {greeting()}, <span className="italic text-muted">{user.name.split(" ")[0]}</span>
        </h1>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ask.trim()) router.push(`/assistant?q=${encodeURIComponent(ask)}`);
        }}
        className="group mb-5 flex items-center gap-3 rounded-2xl bg-surface px-5 py-4 shadow-[var(--shadow-soft)] ring-1 ring-line transition focus-within:shadow-float focus-within:ring-line-strong"
      >
        <Sparkles size={17} strokeWidth={1.6} className="text-accent" />
        <input
          value={ask}
          onChange={(e) => setAsk(e.target.value)}
          placeholder="Ask anything about your workspace…"
          className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
          aria-label="Ask MODAI"
        />
        <button
          aria-label="Ask"
          className={cx("flex h-8 w-8 items-center justify-center rounded-full transition", ask.trim() ? "bg-ink text-white" : "bg-subtle text-faint")}
        >
          <ArrowUp size={15} />
        </button>
      </form>

      <div className="mb-16 flex flex-wrap items-center gap-2">
        <NewDocumentButton />
        <Link href="/knowledge" className={pill}>
          <Upload size={14} strokeWidth={1.7} /> Upload files
        </Link>
        <Link href="/workflows" className={pill}>
          <TrendingUp size={14} strokeWidth={1.7} /> Run a workflow
        </Link>
      </div>

      <div className="grid gap-14 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-14">
          <section>
            <div className="mb-4 flex items-baseline justify-between">
              <h2 className="eyebrow">Recent documents</h2>
              <Link href="/documents" className="text-xs text-muted hover:text-ink">View all →</Link>
            </div>
            {docs.data && docs.data.length === 0 ? (
              <EmptyState
                icon={<FileText size={20} strokeWidth={1.6} />}
                title="No documents yet"
                description="Write a spec, take meeting notes, or start from a template. Everything you write becomes searchable knowledge."
                action={<NewDocumentButton label="Create a document" />}
              />
            ) : (
              <DocumentList docs={docs.data} loading={docs.loading} />
            )}
          </section>

          <section>
            <h2 className="eyebrow mb-4">Activity</h2>
            {activity.loading && !activity.data && <Skeleton className="h-20" />}
            {activity.data?.length === 0 && <p className="py-6 text-sm text-faint">Activity from you and your team will appear here.</p>}
            <ol className="relative space-y-4 border-l border-line pl-5">
              {activity.data?.map((a) => (
                <li key={a.id} className="relative flex items-baseline gap-3">
                  <span className="absolute -left-[23.5px] top-[7px] h-[7px] w-[7px] rounded-full bg-canvas ring-[1.5px] ring-line-strong" />
                  <p className="min-w-0 flex-1 truncate text-[13.5px]">
                    <span className="font-medium">{a.actor?.name ?? "Someone"}</span> <span className="text-muted">{a.summary}</span>
                  </p>
                  <span className="shrink-0 text-[11.5px] tabular-nums text-faint">{timeAgo(a.created_at)}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>

        <aside className="space-y-12">
          <section>
            <h2 className="eyebrow mb-5">At a glance</h2>
            {i ? (
              <dl className="grid grid-cols-3 divide-x divide-line">
                {[
                  ["Documents", i.stats.documents],
                  ["Projects", i.stats.projects],
                  ["Files", i.stats.files_ready],
                ].map(([k, v]) => (
                  <div key={k as string} className="px-4 first:pl-0">
                    <dd className="font-serif text-[2.4rem] leading-none tabular-nums">{v}</dd>
                    <dt className="mt-2 text-[11.5px] text-muted">{k}</dt>
                  </div>
                ))}
              </dl>
            ) : (
              <Skeleton className="h-16" />
            )}
            {i && <WeeklyBars series={i.activity_series} forecast={i.forecast} />}
          </section>

          {!!i?.recommendations.length && (
            <section>
              <h2 className="eyebrow mb-4 flex items-center gap-2">
                <Lightbulb size={13} strokeWidth={1.8} /> Suggestions
              </h2>
              <ul className="space-y-3">
                {i.recommendations.map((r, idx) => (
                  <li key={idx}>
                    <Link href={r.action} className="group flex gap-2.5 text-[13.5px] leading-snug text-muted hover:text-ink">
                      <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                      <span className="group-hover:underline group-hover:decoration-line-strong group-hover:underline-offset-4">{r.text}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {!!i?.themes.length && (
            <section>
              <h2 className="eyebrow mb-4">Recurring themes</h2>
              <div className="flex flex-wrap gap-1.5">
                {i.themes.map((t) => (
                  <Link
                    key={t.term}
                    href={`/assistant?q=${encodeURIComponent(`What do our documents say about ${t.term}?`)}`}
                    className="rounded-full bg-surface px-3 py-1 text-[12px] text-muted ring-1 ring-line transition hover:text-ink hover:ring-line-strong"
                  >
                    {t.term}
                  </Link>
                ))}
              </div>
            </section>
          )}

          {!!i?.knowledge_gaps.length && (
            <section>
              <h2 className="eyebrow mb-1 flex items-center gap-2">
                <BookOpen size={13} strokeWidth={1.8} /> Knowledge gaps
              </h2>
              <p className="mb-4 text-xs text-faint">Questions the workspace couldn't answer well.</p>
              <ul className="space-y-2 font-serif text-[1.05rem] italic text-muted">
                {i.knowledge_gaps.map((g) => (
                  <li key={g} className="truncate">“{g}”</li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

const pill =
  "inline-flex h-9 items-center gap-1.5 rounded-full bg-surface px-4 text-[13px] font-medium shadow-[var(--shadow-soft)] ring-1 ring-line transition hover:ring-line-strong";

function WeeklyBars({ series, forecast }: { series: Insights["activity_series"]; forecast: Insights["forecast"] }) {
  const max = Math.max(1, ...series.map((s) => s.documents));
  return (
    <div className="mt-8">
      <p className="mb-3 text-[11.5px] text-muted">Documents created per week</p>
      <div className="flex h-12 items-end gap-2" role="img" aria-label="Documents created per week, last 8 weeks">
        {series.map((s) => (
          <div key={s.week} className="flex-1" title={`Week of ${s.week}: ${s.documents}`}>
            <div className={cx("mx-auto w-1.5 rounded-full", s.documents ? "bg-ink" : "bg-line")} style={{ height: `${Math.max(3, (s.documents / max) * 48)}px` }} />
          </div>
        ))}
      </div>
      <p className="mt-3 text-[11.5px] leading-relaxed text-faint">
        {forecast.available ? `Trend: ${forecast.trend}. About ${forecast.next_week_documents} expected next week.` : forecast.reason}
      </p>
    </div>
  );
}
