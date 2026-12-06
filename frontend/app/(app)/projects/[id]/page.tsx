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

  if (project.error) return <div className="p-10"><ErrorNote>{project.error}</ErrorNote></div>;
  if (!p) return <div className="mx-auto max-w-5xl p-10"><Skeleton className="h-24" /></div>;

  const askHref = `/assistant?q=${encodeURIComponent(`Give me a status overview of the ${p.name} project.`)}`;

  return (
    <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
      <Link href="/projects" className="mb-6 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft size={15} /> Projects
      </Link>
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <span className="mb-3 block h-1.5 w-10 rounded-full" style={{ background: PROJECT_COLORS[p.color] ?? PROJECT_COLORS.slate }} />
          <h1 className="font-serif text-[2.6rem] leading-[1.05]">{p.name}</h1>
          {p.description && <p className="mt-1 max-w-2xl text-sm text-muted">{p.description}</p>}
        </div>
        <div className="flex gap-2">
          {canEdit && (
            <Button onClick={() => (setForm({ name: p.name, description: p.description }), setEditing(true))}>
              <Pencil size={14} /> Edit
            </Button>
          )}
          <Link href={askHref} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 text-sm font-medium hover:bg-subtle">
            <Sparkles size={14} /> Ask about project
          </Link>
          <NewDocumentButton projectId={p.id} />
        </div>
      </div>
      {docs.data?.length === 0 ? (
        <EmptyState icon={<FileText size={20} />} title="No documents in this project" description="Create one here, or move existing documents in from the editor's menu." action={<NewDocumentButton projectId={p.id} />} />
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
          <div className="flex justify-between">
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
