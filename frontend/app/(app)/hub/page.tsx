"use client";

import Link from "next/link";
import { useState } from "react";
import { Landmark, Search } from "lucide-react";
import { api, type Collection } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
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
    <div className="mx-auto max-w-6xl px-6 py-10 lg:px-10">
      <PageHeader title="Knowledge Hub" description="Handbooks, syllabi, policies and guides published by faculty and staff, shared with you by role and department." />
      <form onSubmit={search} className="relative mb-10">
        <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search everything published to you…" className="h-11 pl-10 text-[15px]" />
        {busy && <Spinner className="absolute right-3.5 top-3.5" />}
      </form>

      {hits && (
        <section className="mb-12">
          <div className="mb-2 flex items-center justify-between">
            <p className="eyebrow">{hits.length} passages</p>
            <button className="text-xs text-muted hover:text-ink" onClick={() => setHits(null)}>Clear</button>
          </div>
          {hits.length === 0 && <p className="text-sm text-faint">Nothing published to you matches that.</p>}
          {hits.map((h) => (
            <Link key={`${h.source_id}-${h.n}`} href={`/hub/source/${h.source_id}`} className="group block border-b border-line/80 py-4 first:border-t">
              <p className="mb-1.5 flex flex-wrap items-center gap-2 text-xs text-faint">
                <span className="text-[13.5px] font-medium text-ink group-hover:underline group-hover:underline-offset-4">{h.title}</span>
                {h.collection_id && names[h.collection_id] && <span>· {names[h.collection_id]}</span>}
                {h.page && <span>· page {h.page}</span>}
              </p>
              <p className="line-clamp-2 text-[13.5px] leading-relaxed text-muted">{h.content}</p>
            </Link>
          ))}
        </section>
      )}

      {cols.loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-36" />)}</div>
      ) : !cols.data?.length ? (
        <EmptyState
          icon={<Landmark size={20} />}
          title="Nothing published to you yet"
          description="When faculty or staff publish a collection to your role or department, it appears here and the assistant can cite it."
        />
      ) : (
        <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-3">
          {cols.data.map((c) => (
            <Link key={c.id} href={`/hub/${c.id}`} className="group flex min-h-40 flex-col bg-surface p-6 transition-colors hover:bg-subtle/60">
              <p className="meta text-[10px]">{c.workspace?.kind} · {c.workspace?.name}</p>
              <h3 className="mt-3 font-serif text-[1.6rem] leading-tight group-hover:underline group-hover:decoration-line-strong group-hover:underline-offset-4">{c.name}</h3>
              {c.description && <p className="mt-2 line-clamp-2 text-sm text-muted">{c.description}</p>}
              <p className="mt-auto pt-5 font-mono text-[11px] text-faint">
                {c.source_count} item{c.source_count === 1 ? "" : "s"}{c.published_at ? ` · published ${timeAgo(c.published_at)}` : ""}
              </p>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
