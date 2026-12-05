"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, BookOpen, FileText, Lightbulb, Sparkles, TrendingUp, Upload } from "lucide-react";
import type { Activity, DocSummary } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { DocumentList } from "@/components/DocumentList";
import { NewDocumentButton } from "@/components/NewDocument";
import { Card, EmptyState, Skeleton } from "@/components/ui";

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

  return (
    <div className="mx-auto max-w-6xl px-6 py-10 lg:px-10">
      <div className="mb-8">
        <h1 className="font-serif text-3xl tracking-tight">
          {greeting()}, {user.name.split(" ")[0]}
        </h1>
        <p className="mt-1 text-sm text-muted">Here's what's happening in your workspace.</p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (ask.trim()) router.push(`/assistant?q=${encodeURIComponent(ask)}`);
        }}
        className="mb-8 flex items-center gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-[0_1px_2px_rgb(0_0_0/0.03)] focus-within:border-accent"
      >
        <Sparkles size={18} className="text-accent" />
        <input
          value={ask}
          onChange={(e) => setAsk(e.target.value)}
          placeholder="Ask anything about your workspace…"
          className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
          aria-label="Ask MODAI"
        />
        <ArrowRight size={16} className="text-faint" />
      </form>

      <div className="mb-10 flex flex-wrap gap-2">
        <NewDocumentButton />
        <Link href="/knowledge" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 text-sm font-medium hover:bg-subtle">
          <Upload size={15} /> Upload files
        </Link>
        <Link href="/workflows" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 text-sm font-medium hover:bg-subtle">
          <TrendingUp size={15} /> Run a workflow
        </Link>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-8">
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Recent documents</h2>
              <Link href="/documents" className="text-xs text-muted hover:text-ink">View all</Link>
            </div>
            {docs.data && docs.data.length === 0 ? (
              <EmptyState
                icon={<FileText size={20} />}
                title="No documents yet"
                description="Write a spec, take meeting notes, or start from a template. Everything you write becomes searchable knowledge."
                action={<NewDocumentButton label="Create a document" />}
              />
            ) : (
              <DocumentList docs={docs.data} loading={docs.loading} />
            )}
          </section>

          <section>
            <h2 className="mb-3 text-sm font-semibold">Activity</h2>
            <Card className="p-1">
              {activity.loading && !activity.data && <Skeleton className="m-3 h-20" />}
              {activity.data?.length === 0 && <p className="px-4 py-6 text-center text-sm text-faint">Activity from you and your team will appear here.</p>}
              {activity.data?.map((a) => (
                <div key={a.id} className="flex items-center gap-3 px-3 py-2">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-subtle text-[11px] font-semibold text-muted">
                    {a.actor?.name?.[0] ?? "·"}
                  </span>
                  <p className="min-w-0 flex-1 truncate text-sm">
                    <span className="font-medium">{a.actor?.name ?? "Someone"}</span> <span className="text-muted">{a.summary}</span>
                  </p>
                  <span className="shrink-0 text-xs text-faint">{timeAgo(a.created_at)}</span>
                </div>
              ))}
            </Card>
          </section>
        </div>

        <aside className="space-y-6">
          <Card className="p-5">
            <h2 className="mb-4 text-sm font-semibold">Workspace</h2>
            {i ? (
              <dl className="grid grid-cols-3 gap-3 text-center">
                {[
                  ["Documents", i.stats.documents],
                  ["Projects", i.stats.projects],
                  ["Files", i.stats.files_ready],
                ].map(([k, v]) => (
                  <div key={k as string} className="rounded-lg bg-subtle py-3">
                    <dd className="text-xl font-semibold tabular-nums">{v}</dd>
                    <dt className="text-[11px] text-muted">{k}</dt>
                  </div>
                ))}
              </dl>
            ) : (
              <Skeleton className="h-16" />
            )}
            {i && <WeeklyBars series={i.activity_series} forecast={i.forecast} />}
          </Card>

          {!!i?.recommendations.length && (
            <Card className="p-5">
              <h2 className="mb-3 flex items-center gap-2 text-sm font-semibold">
                <Lightbulb size={15} className="text-accent" /> Suggestions
              </h2>
              <ul className="space-y-2.5">
                {i.recommendations.map((r, idx) => (
                  <li key={idx}>
                    <Link href={r.action} className="group flex gap-2 text-sm text-muted hover:text-ink">
                      <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-accent" />
                      <span>{r.text}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {!!i?.themes.length && (
            <Card className="p-5">
              <h2 className="mb-3 text-sm font-semibold">Recurring themes</h2>
              <div className="flex flex-wrap gap-1.5">
                {i.themes.map((t) => (
                  <Link
                    key={t.term}
                    href={`/assistant?q=${encodeURIComponent(`What do our documents say about ${t.term}?`)}`}
                    className="rounded-full border border-line px-2.5 py-0.5 text-xs text-muted hover:border-accent hover:text-accent"
                  >
                    {t.term} <span className="text-faint">{t.documents}</span>
                  </Link>
                ))}
              </div>
            </Card>
          )}

          {!!i?.knowledge_gaps.length && (
            <Card className="p-5">
              <h2 className="mb-1 flex items-center gap-2 text-sm font-semibold">
                <BookOpen size={15} className="text-warn" /> Knowledge gaps
              </h2>
              <p className="mb-3 text-xs text-faint">Questions the workspace couldn't answer well.</p>
              <ul className="space-y-1.5 text-sm text-muted">
                {i.knowledge_gaps.map((g) => (
                  <li key={g} className="truncate">“{g}”</li>
                ))}
              </ul>
            </Card>
          )}
        </aside>
      </div>
    </div>
  );
}

function WeeklyBars({ series, forecast }: { series: Insights["activity_series"]; forecast: Insights["forecast"] }) {
  const max = Math.max(1, ...series.map((s) => s.documents));
  return (
    <div className="mt-5">
      <p className="mb-2 text-[11px] text-muted">Documents created per week</p>
      <div className="flex h-14 items-end gap-1.5" role="img" aria-label="Documents created per week, last 8 weeks">
        {series.map((s) => (
          <div key={s.week} className="flex-1" title={`Week of ${s.week}: ${s.documents}`}>
            <div className="rounded-t-[3px] bg-accent/80" style={{ height: `${Math.max(3, (s.documents / max) * 56)}px`, opacity: s.documents ? 1 : 0.25 }} />
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-faint">
        {forecast.available ? `Trend: ${forecast.trend}. About ${forecast.next_week_documents} expected next week.` : forecast.reason}
      </p>
    </div>
  );
}
