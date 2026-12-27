"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { BookOpen, FolderOpen, Landmark, Lock, Plus, Search, Trash2, Unlock, Upload } from "lucide-react";
import { api, type Audience, type CampusRole, type Collection, type OrgUnit, type Source } from "@/lib/api";
import { formatBytes, timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Button, EmptyState, ErrorNote, Input, Label, Modal, PageHeader, Skeleton, Spinner, cx } from "@/components/ui";
import { StatusBadge } from "@/components/StatusBadge";

const ACCEPT = ".pdf,.docx,.txt,.md,.markdown,.csv,.json,.html,.htm";

type Hit = { n: number; title: string; source_id: string; document_id: string | null; kind: string; heading: string | null; page: number | null; content: string; similarity: number };

export default function KnowledgePage() {
  const { ws, canEdit, isAdmin, workspace, user } = useWorkspace();
  const [privateUpload, setPrivateUpload] = useState(workspace.kind === "research");
  const limit = useApi<{ max_upload_mb: number }>("/auth/providers");
  const [publishing, setPublishing] = useState(false);
  const mayPublish =
    isAdmin && workspace.kind !== "personal" && (user.admin_role === "it_admin" || user.campus_role === "faculty" || user.campus_role === "staff");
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
    // One request per file: hosts limit the size of a request, and one bad file doesn't stop the rest.
    const failed: string[] = [];
    for (const f of Array.from(files)) {
      const fd = new FormData();
      fd.append("files", f);
      if (collection) fd.append("collection_id", collection);
      fd.append("visibility", privateUpload ? "private" : "workspace");
      try {
        await api(ws("/knowledge/sources"), { method: "POST", body: fd });
        sources.reload();
      } catch (e: any) {
        failed.push(e.message.includes(f.name) ? e.message : `${f.name}: ${e.message}`);
      }
    }
    collections.reload();
    setError(failed.join(" "));
    setUploading(false);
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
    <div className="site-wrap py-10">
      <PageHeader
        title="Knowledge"
        description="Files and documents modAI can search, cite and reason over."
        actions={
          canEdit && (
            <Button variant="primary" onClick={() => fileRef.current?.click()} disabled={uploading}>
              {uploading ? <Spinner className="border-on-ink/25 border-t-on-ink" /> : <Upload size={15} />} Upload
            </Button>
          )
        }
      />
      <input ref={fileRef} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => e.target.files && upload(e.target.files)} />

      <div className="grid gap-10 lg:grid-cols-[210px_1fr]">
        <nav className="-mx-1 flex gap-1 overflow-x-auto pb-1 lg:mx-0 lg:block lg:space-y-px lg:overflow-visible lg:pb-0" aria-label="Collections">
          <p className="mb-3 hidden px-3 eyebrow lg:block">Collections</p>
          <ColButton active={!collection} onClick={() => setCollection("")} label="All files" />
          {collections.data?.map((c) => (
            <ColButton key={c.id} active={collection === c.id} onClick={() => setCollection(c.id)} label={c.name} count={c.source_count} />
          ))}
          {canEdit && (
            <button onClick={() => setNewCol(true)} className="flex shrink-0 items-center gap-2 whitespace-nowrap px-3 py-2 text-[13.5px] text-faint transition-colors hover:bg-white/[0.04] hover:text-ink lg:mt-3 lg:w-full lg:border-t lg:border-line lg:pt-3">
              <Plus size={14} /> New collection
            </button>
          )}
        </nav>

        <div className="min-w-0 space-y-6">
          {activeCol && (activeCol.published || mayPublish) && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border border-line bg-white/[0.02] px-5 py-4">
              <Landmark size={15} className={activeCol.published ? "text-accent" : "text-faint"} />
              <p className="min-w-0 flex-1 text-[13.5px] leading-relaxed">
                {activeCol.published ? (
                  <>
                    <span className="font-medium">Published to the Knowledge Hub</span>
                    <span className="text-muted"> · {audienceLabel(activeCol.audience)}. Private files stay private.</span>
                  </>
                ) : (
                  <span className="text-muted">Share this collection with students, faculty or departments through the Knowledge Hub.</span>
                )}
              </p>
              {mayPublish && (
                <Button size="sm" variant={activeCol.published ? "secondary" : "primary"} onClick={() => setPublishing(true)}>
                  {activeCol.published ? "Change audience" : "Publish"}
                </Button>
              )}
              {activeCol.published && isAdmin && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    await api(ws(`/knowledge/collections/${activeCol.id}/publish`), { method: "DELETE" });
                    collections.reload();
                  }}
                >
                  Unpublish
                </Button>
              )}
            </div>
          )}
          <form onSubmit={search} className="relative">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Semantic search ${activeCol ? `in ${activeCol.name}` : "across all knowledge"}…`}
              className="h-12 pl-10 text-[15px]"
            />
            {searching && <Spinner className="absolute right-4 top-4" />}
          </form>

          {hits && (
            <section>
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="eyebrow">{hits.length} passage{hits.length === 1 ? "" : "s"}</h2>
                <button className="font-mono text-[11px] uppercase tracking-[0.14em] text-faint transition-colors hover:text-ink" onClick={() => setHits(null)}>Clear</button>
              </div>
              {hits.length === 0 && <p className="border-t border-line py-6 text-sm text-faint">Nothing matched. Try different words.</p>}
              {hits.map((h) => (
                <Link
                  key={`${h.source_id}-${h.n}`}
                  href={h.document_id ? `/documents/${h.document_id}` : `/knowledge/${h.source_id}`}
                  className="group grid grid-cols-[2.25rem_1fr] border-b border-line py-4 pr-3 transition-colors first:border-t hover:bg-white/[0.03]"
                >
                  <span className="pl-1 pt-[3px] font-mono text-[11px] tabular-nums text-faint">{String(h.n).padStart(2, "0")}</span>
                  <div className="min-w-0">
                    <p className="mb-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-faint">
                      <span className="text-[14px] font-medium text-ink group-hover:underline group-hover:decoration-line-strong group-hover:underline-offset-4">{h.title}</span>
                      {h.heading && <span className="truncate">· {h.heading}</span>}
                      {h.page && <span>· page {h.page}</span>}
                    </p>
                    <p className="line-clamp-2 text-[13.5px] leading-relaxed text-muted">{h.content}</p>
                  </div>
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
                "group flex cursor-pointer flex-col items-center border border-dashed px-6 py-9 text-center transition-colors",
                drag ? "border-accent bg-accent-soft/60" : "border-line-strong bg-white/[0.015] hover:border-white/30 hover:bg-white/[0.03]",
              )}
            >
              <span className={cx("mb-3 flex h-9 w-9 items-center justify-center ring-1 transition-colors", drag ? "text-accent ring-accent/50" : "text-muted ring-line-strong group-hover:text-ink")}>
                <Upload size={16} />
              </span>
              <p className="text-[14px] font-medium">Drop files here or click to upload</p>
              <p className="mt-1.5 font-mono text-[11px] uppercase tracking-[0.12em] text-faint">PDF, Word, Markdown, text, CSV, JSON or HTML · up to {limit.data?.max_upload_mb ?? 4} MB each</p>
            </div>
          )}
          {canEdit && (
            <label className="-mt-3 flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-muted">
              <input type="checkbox" checked={privateUpload} onChange={(e) => setPrivateUpload(e.target.checked)} className="mt-0.5 shrink-0 accent-ink" />
              Upload as private: only you can open, search or cite it (workspace admins included)
            </label>
          )}
          <ErrorNote>{error}</ErrorNote>

          {!sources.data && !sources.error ? (
            <div className="space-y-px overflow-hidden border border-line">
              {[0, 1, 2].map((i) => <Skeleton key={i} className="h-14 rounded-none" />)}
            </div>
          ) : sources.data?.length === 0 ? (
            <EmptyState icon={<BookOpen size={20} />} title="No files yet" description="Upload reports, contracts, research or notes. modAI extracts and indexes them so you can search and ask questions with citations." />
          ) : (
            <div className="overflow-hidden border border-line bg-surface">
              {pending && (
                <p className="flex items-center gap-2.5 border-b border-line bg-warn-soft/40 px-4 py-2.5 font-mono text-[11px] uppercase tracking-[0.14em] text-warn">
                  <Spinner className="h-3 w-3 border border-warn/30 border-t-warn" /> Indexing files…
                </p>
              )}
              <table className="w-full text-sm">
                <thead className="border-b border-line text-left font-mono text-[10.5px] uppercase tracking-[0.14em] text-faint">
                  <tr>
                    <th className="px-4 py-3 font-normal">Name</th>
                    <th className="hidden px-4 py-3 font-normal sm:table-cell">Size</th>
                    <th className="px-4 py-3 font-normal">Status</th>
                    <th className="hidden px-4 py-3 font-normal md:table-cell">Added</th>
                    <th className="w-px" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {sources.data?.map((s) => (
                    <tr key={s.id} className="group transition-colors hover:bg-white/[0.03]">
                      <td className="max-w-0 px-4 py-3">
                        <Link href={`/knowledge/${s.id}`} className="flex items-center gap-1.5 truncate font-medium decoration-line-strong underline-offset-4 hover:underline">
                          {s.visibility === "private" && <Lock size={12} className="shrink-0 text-faint" aria-label="Private" />}
                          <span className="truncate">{s.title}</span>
                        </Link>
                        <span className="mt-0.5 block truncate text-xs text-faint">{s.filename}{s.page_count ? ` · ${s.page_count} pages` : ""}</span>
                      </td>
                      <td className="hidden whitespace-nowrap px-4 py-3 tabular-nums text-muted sm:table-cell">{formatBytes(s.size_bytes)}</td>
                      <td className="px-4 py-3"><StatusBadge s={s} /></td>
                      <td className="hidden whitespace-nowrap px-4 py-3 text-muted md:table-cell">{timeAgo(s.created_at)}</td>
                      <td className="whitespace-nowrap px-3 text-right">
                        {canEdit && (s.created_by === user.id || isAdmin) && (
                          <button
                            className="p-1.5 text-faint transition-colors hover:bg-hover hover:text-ink"
                            title={s.visibility === "private" ? "Private to you. Click to share with the workspace." : "Visible to the workspace. Click to make private."}
                            aria-label={s.visibility === "private" ? `Share ${s.title} with the workspace` : `Make ${s.title} private`}
                            onClick={async () => {
                              await api(ws(`/knowledge/sources/${s.id}`), { method: "PATCH", body: { visibility: s.visibility === "private" ? "workspace" : "private" } });
                              sources.reload();
                            }}
                          >
                            {s.visibility === "private" ? <Lock size={14} /> : <Unlock size={14} />}
                          </button>
                        )}
                        {canEdit && (
                          <button
                            className="p-1.5 text-faint transition-colors hover:bg-danger-soft hover:text-danger"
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

      {activeCol && (
        <PublishDialog
          open={publishing}
          onClose={() => setPublishing(false)}
          collection={activeCol}
          onDone={() => {
            setPublishing(false);
            collections.reload();
          }}
        />
      )}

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
    <button
      onClick={onClick}
      aria-current={active ? "true" : undefined}
      className={cx(
        "relative flex shrink-0 items-center gap-2.5 whitespace-nowrap px-3 py-2 text-[13.5px] transition-colors lg:w-full",
        active ? "bg-white/[0.06] text-ink ring-1 ring-white/10 lg:ring-0" : "text-muted hover:bg-white/[0.04] hover:text-ink",
      )}
    >
      {active && <span className="absolute inset-y-1.5 left-0 hidden w-px bg-ink lg:block" />}
      <FolderOpen size={14} className={active ? "text-accent" : "text-faint"} />
      <span className="flex-1 truncate text-left">{label}</span>
      {count !== undefined && <span className="font-mono text-[11px] tabular-nums text-faint">{count}</span>}
    </button>
  );
}

const ROLES: { key: CampusRole; label: string }[] = [
  { key: "student", label: "Students" },
  { key: "faculty", label: "Faculty" },
  { key: "researcher", label: "Researchers" },
  { key: "staff", label: "Staff" },
];

function audienceLabel(a?: Audience) {
  const roles = a?.roles?.length ? a.roles.map((r) => ROLES.find((x) => x.key === r)?.label ?? r).join(", ") : "Everyone";
  const units = a?.org_units?.length ? ` in ${a.org_units.length} department${a.org_units.length === 1 ? "" : "s"}` : " on campus";
  return roles + units;
}

function PublishDialog({ open, onClose, collection, onDone }: { open: boolean; onClose: () => void; collection: Collection; onDone: () => void }) {
  const { ws } = useWorkspace();
  const units = useApi<OrgUnit[]>(open ? "/hub/org-units" : null);
  const [roles, setRoles] = useState<CampusRole[]>(collection.audience?.roles ?? []);
  const [orgs, setOrgs] = useState<string[]>(collection.audience?.org_units ?? []);
  const [error, setError] = useState("");
  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  return (
    <Modal open={open} onClose={onClose} title={collection.published ? "Change audience" : "Publish to the Knowledge Hub"}>
      <form
        className="space-y-5"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          try {
            await api(ws(`/knowledge/collections/${collection.id}/publish`), { method: "PUT", body: { roles, org_units: orgs } });
            onDone();
          } catch (err: any) {
            setError(err.message);
          }
        }}
      >
        <p className="text-sm leading-relaxed text-muted">
          People in the audience can read, download and ask the assistant about the files and documents in “{collection.name}” that are visible to this workspace.
          Private items are never published.
        </p>
        <div>
          <Label hint="none selected: every role">Who</Label>
          <div className="flex flex-wrap gap-2">
            {ROLES.map((r) => (
              <button
                type="button"
                key={r.key}
                onClick={() => setRoles(toggle(roles, r.key))}
                className={cx("h-8 px-3.5 text-[13px] ring-1 transition-colors", roles.includes(r.key) ? "bg-ink text-on-ink ring-ink" : "text-muted ring-line-strong hover:bg-white/[0.05] hover:text-ink")}
              >
                {r.label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <Label hint="none selected: whole campus; a faculty includes its departments">Where</Label>
          <div className="max-h-48 space-y-px overflow-y-auto border border-line bg-white/[0.02] p-1.5">
            {!units.data?.length && <p className="px-2 py-1.5 text-xs text-faint">No departments set up yet. Your IT team adds them in Administration.</p>}
            {units.data?.map((u) => (
              <label key={u.id} className="flex cursor-pointer items-center gap-2.5 px-2 py-1.5 text-sm hover:bg-white/[0.04]">
                <input type="checkbox" className="accent-ink" checked={orgs.includes(u.id)} onChange={() => setOrgs(toggle(orgs, u.id))} />
                {u.name} {u.code && <span className="font-mono text-[11px] text-faint">{u.code}</span>}
              </label>
            ))}
          </div>
        </div>
        <p className="border-t border-line pt-4 font-mono text-[11px] uppercase tracking-[0.12em] text-faint">Audience: {audienceLabel({ roles, org_units: orgs })}</p>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary">{collection.published ? "Save" : "Publish"}</Button>
        </div>
      </form>
    </Modal>
  );
}
