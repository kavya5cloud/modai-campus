"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { BookOpen, FolderOpen, Plus, Search, Trash2, Upload } from "lucide-react";
import { api, type Collection, type Source } from "@/lib/api";
import { formatBytes, timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Badge, Button, EmptyState, ErrorNote, Input, Label, Modal, PageHeader, Spinner, cx } from "@/components/ui";
import { StatusBadge } from "@/components/StatusBadge";

const ACCEPT = ".pdf,.docx,.txt,.md,.markdown,.csv,.json,.html,.htm";

type Hit = { n: number; title: string; source_id: string; document_id: string | null; kind: string; heading: string | null; page: number | null; content: string; similarity: number };

export default function KnowledgePage() {
  const { ws, canEdit } = useWorkspace();
  const [collection, setCollection] = useState<string>("");
  const collections = useApi<Collection[]>(ws("/knowledge/collections"));
  const sourcesPath = ws(`/knowledge/sources${collection ? `?collection_id=${collection}` : ""}`);
  const sources = useApi<Source[]>(sourcesPath, { poll: 2500 });
  const pending = sources.data?.some((s) => s.status === "pending" || s.status === "processing");
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [drag, setDrag] = useState(false);
  const [newCol, setNewCol] = useState(false);
  const [colName, setColName] = useState("");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  async function upload(files: FileList | File[]) {
    if (!files.length) return;
    setUploading(true);
    setError("");
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append("files", f));
    if (collection) fd.append("collection_id", collection);
    try {
      await api(ws("/knowledge/sources"), { method: "POST", body: fd });
      sources.reload();
      collections.reload();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUploading(false);
    }
  }

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (!query.trim()) return setHits(null);
    setSearching(true);
    const params = new URLSearchParams({ q: query, k: "10" });
    if (collection) params.append("collection_id", collection);
    try {
      setHits(await api<Hit[]>(ws(`/knowledge/search?${params}`)));
    } finally {
      setSearching(false);
    }
  }

  const activeCol = collections.data?.find((c) => c.id === collection);

  return (
    <div className="mx-auto max-w-6xl px-6 py-10 lg:px-10">
      <PageHeader
        title="Knowledge"
        description="Files and documents MODAI can search, cite and reason over."
        actions={
          canEdit && (
            <Button variant="primary" onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? <Spinner className="border-white/40 border-t-white" /> : <Upload size={15} />} Upload
            </Button>
          )
        }
      />
      <input ref={fileRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => e.target.files && upload(e.target.files)} />

      <div className="grid gap-8 lg:grid-cols-[200px_1fr]">
        <nav className="space-y-0.5" aria-label="Collections">
          <p className="mb-1 px-2.5 text-[11px] font-medium uppercase tracking-wider text-faint">Collections</p>
          <ColButton active={!collection} onClick={() => setCollection("")} label="All files" />
          {collections.data?.map((c) => (
            <ColButton key={c.id} active={collection === c.id} onClick={() => setCollection(c.id)} label={c.name} count={c.source_count} />
          ))}
          {canEdit && (
            <button onClick={() => setNewCol(true)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-faint hover:bg-hover hover:text-ink">
              <Plus size={14} /> New collection
            </button>
          )}
        </nav>

        <div className="min-w-0 space-y-6">
          <form onSubmit={search} className="relative">
            <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Semantic search ${activeCol ? `in ${activeCol.name}` : "across all knowledge"}…`}
              className="h-11 pl-10 text-[15px]"
            />
            {searching && <Spinner className="absolute right-3.5 top-3.5" />}
          </form>

          {hits && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold">{hits.length} passages</h2>
                <button className="text-xs text-muted hover:text-ink" onClick={() => setHits(null)}>Clear</button>
              </div>
              {hits.length === 0 && <p className="text-sm text-faint">Nothing matched. Try different words.</p>}
              {hits.map((h) => (
                <Link
                  key={`${h.source_id}-${h.n}`}
                  href={h.document_id ? `/documents/${h.document_id}` : `/knowledge/${h.source_id}`}
                  className="block rounded-xl border border-line bg-surface p-4 hover:border-line-strong"
                >
                  <p className="mb-1 flex items-center gap-2 text-xs text-muted">
                    <span className="font-medium text-ink">{h.title}</span>
                    {h.heading && <span>· {h.heading}</span>}
                    {h.page && <span>· page {h.page}</span>}
                    <Badge tone="accent">{Math.round(h.similarity * 100)}%</Badge>
                  </p>
                  <p className="line-clamp-3 text-sm text-muted">{h.content}</p>
                </Link>
              ))}
            </section>
          )}

          {canEdit && (
            <div
              onDragOver={(e) => (e.preventDefault(), setDrag(true))}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                upload(e.dataTransfer.files);
              }}
              onClick={() => fileRef.current?.click()}
              className={cx(
                "flex cursor-pointer flex-col items-center rounded-xl border border-dashed px-6 py-7 text-center transition",
                drag ? "border-accent bg-accent-soft/50" : "border-line-strong hover:border-accent",
              )}
            >
              <Upload size={18} className="mb-2 text-accent" />
              <p className="text-sm font-medium">Drop files here or click to upload</p>
              <p className="mt-0.5 text-xs text-faint">PDF, Word, Markdown, text, CSV, JSON or HTML · up to 50 MB each</p>
            </div>
          )}
          <ErrorNote>{error}</ErrorNote>

          {sources.data?.length === 0 ? (
            <EmptyState icon={<BookOpen size={20} />} title="No files yet" description="Upload reports, contracts, research or notes. MODAI extracts and indexes them so you can search and ask questions with citations." />
          ) : (
            <div className="overflow-hidden rounded-xl border border-line bg-surface">
              {pending && <p className="border-b border-line bg-subtle px-4 py-2 text-xs text-muted">Indexing files…</p>}
              <table className="w-full text-sm">
                <thead className="border-b border-line text-left text-xs text-faint">
                  <tr>
                    <th className="px-4 py-2 font-medium">Name</th>
                    <th className="hidden px-4 py-2 font-medium sm:table-cell">Size</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="hidden px-4 py-2 font-medium md:table-cell">Added</th>
                    <th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {sources.data?.map((s) => (
                    <tr key={s.id} className="hover:bg-subtle/60">
                      <td className="max-w-0 px-4 py-2.5">
                        <Link href={`/knowledge/${s.id}`} className="block truncate font-medium hover:text-accent">{s.title}</Link>
                        <span className="block truncate text-xs text-faint">{s.filename}{s.page_count ? ` · ${s.page_count} pages` : ""}</span>
                      </td>
                      <td className="hidden px-4 py-2.5 text-muted sm:table-cell">{formatBytes(s.size_bytes)}</td>
                      <td className="px-4 py-2.5"><StatusBadge s={s} /></td>
                      <td className="hidden px-4 py-2.5 text-muted md:table-cell">{timeAgo(s.created_at)}</td>
                      <td className="px-3 text-right">
                        {canEdit && (
                          <button
                            className="rounded p-1 text-faint hover:text-danger"
                            aria-label={`Delete ${s.title}`}
                            onClick={async () => {
                              if (!confirm(`Delete ${s.filename}? It will no longer be searchable.`)) return;
                              await api(ws(`/knowledge/sources/${s.id}`), { method: "DELETE" });
                              sources.reload();
                              collections.reload();
                            }}
                          >
                            <Trash2 size={14} />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      <Modal open={newCol} onClose={() => setNewCol(false)} title="New collection">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const c = await api<Collection>(ws("/knowledge/collections"), { method: "POST", body: { name: colName } });
            setNewCol(false);
            setColName("");
            await collections.reload();
            setCollection(c.id);
          }}
        >
          <label className="block">
            <Label>Name</Label>
            <Input autoFocus required value={colName} onChange={(e) => setColName(e.target.value)} placeholder="e.g. Customer research" />
          </label>
          <div className="flex justify-end">
            <Button variant="primary">Create</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function ColButton({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count?: number }) {
  return (
    <button onClick={onClick} className={cx("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm", active ? "bg-hover font-medium" : "text-muted hover:bg-hover")}>
      <FolderOpen size={14} className={active ? "text-accent" : "text-faint"} />
      <span className="flex-1 truncate text-left">{label}</span>
      {count !== undefined && <span className="text-xs text-faint">{count}</span>}
    </button>
  );
}
