"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { Archive, ArrowLeft, FileText, Pencil, Sparkles } from "lucide-react";
import { api, type DocSummary, type Project } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { PROJECT_COLORS } from "@/lib/colors";
import { DocumentList } from "@/components/DocumentList";
import { NewDocumentButton } from "@/components/NewDocument";
import { Button, EmptyState, ErrorNote, Input, Label, Modal, Skeleton, Textarea } from "@/components/ui";

export default function ProjectPage() {
  const { id } = useParams<{ id: string }>();
  const { ws, canEdit, isAdmin } = useWorkspace();
  const router = useRouter();
  const project = useApi<Project>(ws(`/projects/${id}`));
  const docs = useApi<DocSummary[]>(ws(`/documents?project_id=${id}`));
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ name: "", description: "" });
  const p = project.data;

  if (project.error) return <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10"><ErrorNote>{project.error}</ErrorNote></div>;
  if (!p)
    return (
      <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
        <Skeleton className="mb-10 h-3 w-24" />
        <Skeleton className="h-14 w-2/3" />
        <Skeleton className="mt-4 h-4 w-1/2" />
      </div>
    );

  const askHref = `/assistant?q=${encodeURIComponent(`Give me a status overview of the ${p.name} project.`)}`;
  const color = PROJECT_COLORS[p.color] ?? PROJECT_COLORS.slate;
  const count = docs.data?.length;

  return (
    <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
      <Link href="/projects" className="mb-10 inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-faint transition-colors hover:text-ink">
        <ArrowLeft size={13} strokeWidth={1.6} /> Projects
      </Link>
      <header className="mb-10 border-b border-line pb-10">
        <p className="mb-5 flex items-center gap-2.5 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
          <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: color }} />
          Project
          {p.archived && <span className="text-warn">· Archived</span>}
        </p>
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
          <div className="min-w-0 max-w-3xl">
            <h1 className="font-serif text-[2.6rem] leading-[1.02] sm:text-[3.4rem]">{p.name}</h1>
            {p.description && <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-muted">{p.description}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {canEdit && (
              <Button variant="ghost" onClick={() => (setForm({ name: p.name, description: p.description }), setEditing(true))}>
                <Pencil size={14} strokeWidth={1.6} /> Edit
              </Button>
            )}
            <Link
              href={askHref}
              className="inline-flex h-10 items-center gap-1.5 rounded-[3px] bg-white/[0.06] px-5 text-[14px] font-medium text-ink ring-1 ring-white/15 transition-colors hover:bg-white/[0.11]"
            >
              <Sparkles size={14} strokeWidth={1.6} /> Ask about project
            </Link>
            <NewDocumentButton projectId={p.id} />
          </div>
        </div>
      </header>
      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="meta text-muted">Documents</h2>
        {count !== undefined && <span className="meta">{String(count).padStart(2, "0")}</span>}
      </div>
      {docs.data?.length === 0 ? (
        <div className="border-t border-line">
          <EmptyState icon={<FileText size={20} strokeWidth={1.4} />} title="No documents in this project" description="Create one here, or move existing documents in from the editor's menu." action={<NewDocumentButton projectId={p.id} />} />
        </div>
      ) : (
        <DocumentList docs={docs.data} loading={docs.loading} />
      )}

      <Modal open={editing} onClose={() => setEditing(false)} title="Edit project">
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            await api(ws(`/projects/${p.id}`), { method: "PATCH", body: form });
            setEditing(false);
            project.reload();
          }}
        >
          <label className="block">
            <Label>Name</Label>
            <Input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="block">
            <Label>Description</Label>
            <Textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <div className="flex flex-wrap justify-between gap-3 border-t border-line pt-5">
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                onClick={async () => {
                  await api(ws(`/projects/${p.id}`), { method: "PATCH", body: { archived: !p.archived } });
                  router.push("/projects");
                }}
              >
                <Archive size={14} /> {p.archived ? "Unarchive" : "Archive"}
              </Button>
              {isAdmin && (
                <Button
                  type="button"
                  variant="danger"
                  onClick={async () => {
                    if (!confirm("Delete this project? Its documents are kept and become unfiled.")) return;
                    await api(ws(`/projects/${p.id}`), { method: "DELETE" });
                    router.push("/projects");
                  }}
                >
                  Delete
                </Button>
              )}
            </div>
            <Button variant="primary">Save</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
