"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { ArrowUp, ArrowUpRight, ReceiptText, Upload } from "lucide-react";
import { api, type Activity, type DocSummary } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Desk, type Sheet } from "@/components/desk/Desk";
import { GettingStarted } from "@/components/GettingStarted";
import { NewDocumentButton } from "@/components/NewDocument";
import { Skeleton } from "@/components/ui";

type Insights = {
  stats: { documents: number; projects: number; files_ready: number; files_processing: number; files_failed: number };
  knowledge_gaps: string[];
  themes: { term: string; documents: number }[];
  recommendations: { kind: string; text: string; action: string }[];
  activity_series: { week: string; documents: number }[];
  forecast: { available: boolean; reason?: string; next_week_documents?: number; trend?: string };
};
type Hit = { document_id: string | null; title: string; similarity: number };

// Where recent pages rest on the desk: middle first, then around it.
const PLACES = [[0.5, 0.5, -2], [0.2, 0.27, -8], [0.8, 0.26, 6], [0.82, 0.74, -5], [0.2, 0.74, 5], [0.5, 0.2, 3], [0.5, 0.82, -4]];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default function HomePage() {
  const { user, ws, workspace, canEdit } = useWorkspace();
  const router = useRouter();
  const [ask, setAsk] = useState("");
  const [found, setFound] = useState<string[] | null>(null);
  const docs = useApi<DocSummary[]>(ws("/documents?limit=7"));
  const activity = useApi<Activity[]>(ws("/activity?limit=8"));
  const insights = useApi<Insights>(ws("/insights"));
  const i = insights.data;

  // While someone types, the pages that mention it come to the front.
  const query = ask.trim();
  useEffect(() => {
    if (query.length < 3) return setFound(null);
    let stale = false;
    const t = setTimeout(async () => {
      try {
        const hits = await api<Hit[]>(ws(`/knowledge/search?${new URLSearchParams({ q: query, k: "8" })}`));
        if (!stale) setFound([...new Set(hits.map((h) => h.document_id).filter((d): d is string => !!d))]);
      } catch {
        if (!stale) setFound(null);
      }
    }, 280);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [query, ws]);

  const list = docs.data;
  const sheets = useMemo<Sheet[]>(() => {
    if (!list) return [];
    if (!list.length)
      return [
        { id: "new", x: 0.5, y: 0.48, r: -3, href: "/documents", label: "Documents", content: <><small>Nothing here yet</small><h3>{canEdit ? "Write your first page" : "Pages will land here"}</h3><p>Notes, a policy, a plan. modAI can answer from it as soon as you save.</p></> },
        ...(canEdit ? [{ id: "file", x: 0.24, y: 0.66, r: 7, href: "/knowledge", label: "Upload a file", content: <><small>Or start with</small><h3>A file you already have</h3><p>PDF, Word, text or a spreadsheet export.</p></> }] : []),
      ];
    return list.slice(0, PLACES.length).map((d, n) => ({
      id: d.id, x: PLACES[n][0], y: PLACES[n][1], r: PLACES[n][2], href: `/documents/${d.id}`, label: d.title || "Untitled",
      content: <><small>{timeAgo(d.updated_at)}</small><h3>{d.title || "Untitled"}</h3><p>{d.excerpt || "Empty page"}</p></>,
    }));
  }, [list, canEdit]);
  const lit = (found ?? []).filter((id) => sheets.some((s) => s.id === id)).slice(0, 2);

  return (
    <div className="pb-24">
      <section className="home-stage">
        <div className="relative z-10 self-center py-10">
          <h1 className="display text-[clamp(36px,min(4.6vw,8svh),72px)]">{greeting()}, {user.name.split(" ")[0]}.</h1>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (query) router.push(`/assistant?q=${encodeURIComponent(query)}`);
            }}
            className="mt-8 flex max-w-[520px] items-center rounded-[4px] bg-paper p-1.5 pl-5 text-paper-ink shadow-[0_16px_34px_-16px_#000a] transition-shadow focus-within:shadow-[0_0_0_3px_var(--color-marker),0_22px_44px_-16px_#000c]"
          >
            <input
              value={ask}
              onChange={(e) => setAsk(e.target.value)}
              placeholder="Ask anything about your pages"
              className="h-12 min-w-0 flex-1 bg-transparent text-[17px] outline-none placeholder:text-paper-faint"
              aria-label="Ask modAI"
            />
            <button className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[3px] bg-canvas text-ink transition-[scale,background-color] hover:bg-hover active:scale-95" aria-label="Ask"><ArrowUp size={19} strokeWidth={2} /></button>
          </form>
          <p className="mt-4 min-h-6 text-[15px] text-muted" aria-live="polite">
            {found ? (found.length ? "The closest pages are on top. Press Enter for an answer." : "No page comes close yet. Press Enter to ask anyway.") : i ? <>
              <Link href="/documents" className="hover:text-ink hover:underline hover:underline-offset-4">{plural(i.stats.documents, "page")}</Link>, <Link href="/knowledge" className="hover:text-ink hover:underline hover:underline-offset-4">{plural(i.stats.files_ready, "file")}</Link> and <Link href="/projects" className="hover:text-ink hover:underline hover:underline-offset-4">{plural(i.stats.projects, "project")}</Link> in {workspace.name}
            </> : null}
          </p>
          {canEdit && (
            <div className="mt-8 flex flex-wrap items-center gap-2">
              <NewDocumentButton label="New page" />
              <Link href="/knowledge" className="inline-flex h-11 items-center gap-2 rounded-[3px] px-3 text-[14.5px] font-medium text-muted transition-colors hover:bg-hover hover:text-ink"><Upload size={16} strokeWidth={1.8} /> Upload</Link>
              <Link href="/invoices" className="inline-flex h-11 items-center gap-2 rounded-[3px] px-3 text-[14.5px] font-medium text-muted transition-colors hover:bg-hover hover:text-ink"><ReceiptText size={16} strokeWidth={1.8} /> Invoice</Link>
            </div>
          )}
        </div>
        <Desk sheets={sheets} lit={lit} spots={lit.length > 1 ? [[0.33, 0.46], [0.7, 0.54]] : [[0.5, 0.5]]} className="home-desk" />
      </section>

      <GettingStarted key={workspace.id} onExamples={() => (docs.reload(), insights.reload(), activity.reload())} />

      <section className="site-wrap grid gap-x-[7%] gap-y-14 pt-20 lg:grid-cols-[1.25fr_1fr]">
        <div>
          <h2 className="font-serif text-[clamp(22px,2vw,28px)]">Latest</h2>
          {activity.loading && !activity.data && <Skeleton className="mt-6 h-40" />}
          {activity.data?.length === 0 && <p className="mt-5 text-[15px] text-muted">What you and your team do will appear here.</p>}
          <ul className="stagger mt-5">
            {activity.data?.slice(0, 7).map((a) => (
              <li key={a.id} className="flex items-baseline justify-between gap-6 border-b border-line py-3.5 text-[15.5px]">
                <span className="min-w-0">{a.actor?.name ?? "Someone"} <span className="text-muted">{a.summary}</span></span>
                <span className="shrink-0 text-[13.5px] text-faint">{timeAgo(a.created_at)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-14">
          <div>
            <h2 className="font-serif text-[clamp(22px,2vw,28px)]">Pages written each week</h2>
            <div className="mt-6">{i ? <WeeklyBars series={i.activity_series} forecast={i.forecast} /> : <Skeleton className="h-24" />}</div>
          </div>
          {!!(i?.recommendations.length || i?.themes.length) && (
            <div>
              <h2 className="font-serif text-[clamp(22px,2vw,28px)]">Worth a look</h2>
              <ul className="mt-5 space-y-3 text-[15.5px] leading-[1.5]">
                {i?.recommendations.map((r) => (
                  <li key={r.text}>
                    <Link href={r.action} className="group flex items-start justify-between gap-4 text-muted hover:text-ink">
                      {r.text} <ArrowUpRight size={17} strokeWidth={1.6} className="mt-0.5 shrink-0 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
                    </Link>
                  </li>
                ))}
              </ul>
              {!!i?.themes.length && (
                <ul className="mt-6 flex flex-wrap gap-2">
                  {i.themes.slice(0, 8).map((t) => (
                    <li key={t.term}>
                      <Link href={`/assistant?q=${encodeURIComponent(`What do our documents say about ${t.term}?`)}`} className="inline-flex rounded-[3px] bg-subtle px-3 py-1.5 text-[14px] text-muted transition-colors hover:bg-marker hover:text-paper-ink">{t.term}</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          {!!i?.knowledge_gaps.length && (
            <div>
              <h2 className="font-serif text-[clamp(22px,2vw,28px)]">Questions nobody has written down</h2>
              <ul className="mt-5 space-y-2.5 text-[15.5px] text-muted">{i.knowledge_gaps.map((g) => <li key={g} className="truncate">{g}</li>)}</ul>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function WeeklyBars({ series, forecast }: { series: Insights["activity_series"]; forecast: Insights["forecast"] }) {
  const [over, setOver] = useState<number | null>(null);
  const max = Math.max(1, ...series.map((s) => s.documents));
  const s = over === null ? null : series[over];
  return (
    <div>
      <div className="flex h-24 items-end gap-1.5" role="img" aria-label={`Pages written per week, oldest first: ${series.map((x) => x.documents).join(", ")}`} onPointerLeave={() => setOver(null)}>
        {series.map((x, n) => (
          <div key={x.week} className="flex h-full flex-1 items-end" onPointerEnter={() => setOver(n)}>
            <div className={`w-full rounded-[1px] transition-[background-color,height] duration-300 ${over === n ? "bg-marker" : x.documents ? "bg-paper" : "bg-line"}`} style={{ height: `${Math.max(3, (x.documents / max) * 100)}%` }} />
          </div>
        ))}
      </div>
      <p className="mt-3 text-[14px] text-muted">
        {s ? `${plural(s.documents, "page")} in the week of ${new Date(s.week).toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : forecast.available ? `About ${forecast.next_week_documents} expected next week` : `${plural(series[series.length - 1]?.documents ?? 0, "page")} this week`}
      </p>
    </div>
  );
}
