"use client";

import Link from "next/link";
import { useState } from "react";
import { Landmark, Search } from "lucide-react";
import { api, type Collection } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { Pile } from "@/components/desk/Pile";
import { EmptyState, Input, PageHeader, Skeleton, Spinner } from "@/components/ui";

type Hit = { n: number; title: string; source_id: string; heading: string | null; page: number | null; content: string; collection_id: string | null };

export default function HubPage() {
  const cols = useApi<Collection[]>("/hub/collections");
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const names = Object.fromEntries((cols.data ?? []).map((c) => [c.id, c.name]));

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!q.trim()) return setHits(null);
    setBusy(true);
    try {
      setHits(await api<Hit[]>(`/hub/search?${new URLSearchParams({ q, k: "12" })}`));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="site-wrap py-10">
      <PageHeader title="Knowledge Hub" description="Handbooks, syllabi, policies and guides published by faculty and staff, shared with you by role and department." />
      <form onSubmit={search} className="relative mb-12">
        <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search everything published to you…" className="h-12 pl-10 text-[15px]" />
        {busy && <Spinner className="absolute right-4 top-4" />}
      </form>

      {hits && (
        <section className="mb-12">
          <div className="mb-3 flex items-baseline justify-between">
            <p className="eyebrow">{hits.length} passage{hits.length === 1 ? "" : "s"}</p>
            <button className="text-[12.5px] text-faint transition-colors hover:text-ink" onClick={() => setHits(null)}>Clear</button>
          </div>
          {hits.length === 0 && <p className="border-t border-line py-6 text-sm text-faint">Nothing published to you matches that.</p>}
          {hits.map((h) => (
            <Link key={`${h.source_id}-${h.n}`} href={`/hub/source/${h.source_id}`} className="group grid grid-cols-[2.25rem_1fr] border-b border-line py-4 pr-3 transition-colors first:border-t hover:bg-white/[0.03]">
              <span className="pl-1 pt-[3px] text-[12.5px] tabular-nums text-faint">{h.n}</span>
              <div className="min-w-0">
                <p className="mb-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-faint">
                  <span className="text-[14px] font-medium text-ink group-hover:underline group-hover:decoration-line-strong group-hover:underline-offset-4">{h.title}</span>
                  {h.collection_id && names[h.collection_id] && <span>· {names[h.collection_id]}</span>}
                  {h.page && <span>· page {h.page}</span>}
                </p>
                <p className="line-clamp-2 text-[13.5px] leading-relaxed text-muted">{h.content}</p>
              </div>
            </Link>
          ))}
        </section>
      )}

      {cols.loading ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-72 " />)}</div>
      ) : !cols.data?.length ? (
        <EmptyState
          icon={<Landmark size={20} />}
          title="Nothing published to you yet"
          description="When faculty or staff publish a collection to your role or department, it appears here and the assistant can cite it."
        />
      ) : (
        <>
          <p className="eyebrow mb-4 flex items-baseline justify-between border-b border-line pb-3">
            <span>Collections</span>
            <span className="tabular-nums text-faint">{cols.data.length}</span>
          </p>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {cols.data.map((c) => (
              <Link
                key={c.id}
                href={`/hub/${c.id}`}
                className="group flex flex-col overflow-hidden border border-line bg-surface transition-colors hover:border-line-strong hover:bg-white/[0.02]"
              >
                <Pile count={c.source_count} className="block h-36 overflow-hidden border-b border-line bg-canvas/50" />
                <div className="flex flex-1 flex-col p-6">
                  <p className="meta truncate text-[12.5px]">{c.workspace?.kind} · {c.workspace?.name}</p>
                  <h3 className="mt-3 font-serif text-[1.6rem] leading-[1.1] decoration-line-strong underline-offset-4 group-hover:underline">{c.name}</h3>
                  {c.description && <p className="mt-2.5 line-clamp-2 text-sm leading-relaxed text-muted">{c.description}</p>}
                  <div className="mt-auto pt-6">
                    <p className="flex items-center justify-between gap-3 border-t border-line pt-4 text-[12.5px] text-faint">
                      <span>{c.source_count} item{c.source_count === 1 ? "" : "s"}</span>
                      {c.published_at && <span className="truncate">Published {timeAgo(c.published_at)}</span>}
                    </p>
                  </div>
                </div>
              </Link>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
