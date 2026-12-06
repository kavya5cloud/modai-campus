"use client";

import Link from "next/link";
import { useState } from "react";
import { FolderKanban, Plus } from "lucide-react";
import { api, type Project } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { PROJECT_COLORS as COLORS } from "@/lib/colors";
import { Button, EmptyState, ErrorNote, Input, Label, Modal, PageHeader, Skeleton, Textarea } from "@/components/ui";


export default function ProjectsPage() {
  const { ws, canEdit } = useWorkspace();
  const projects = useApi<Project[]>(ws("/projects"));
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: "", description: "", color: "sage" });
  const [error, setError] = useState("");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api(ws("/projects"), { method: "POST", body: form });
      setOpen(false);
      setForm({ name: "", description: "", color: "sage" });
      projects.reload();
    } catch (err: any) {
      setError(err.message);
    }
  }

  const newBtn = canEdit && (
    <Button variant="primary" onClick={() => setOpen(true)}>
      <Plus size={15} /> New project
    </Button>
  );

  return (
    <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
      <PageHeader title="Projects" description="Group documents around goals, teams or initiatives." actions={newBtn} />
      {projects.loading && !projects.data && <Skeleton className="h-32" />}
      {projects.data?.length === 0 && (
        <EmptyState icon={<FolderKanban size={20} />} title="No projects yet" description="Projects keep related documents together and let you scope the assistant to them." action={newBtn || undefined} />
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {projects.data?.map((p) => (
          <Link key={p.id} href={`/projects/${p.id}`} className="group rounded-2xl border border-line/80 bg-surface p-5 transition hover:border-line-strong hover:shadow-float hover:-translate-y-px">
            <span className="mb-4 block h-1.5 w-8 rounded-full" style={{ background: COLORS[p.color] ?? COLORS.slate }} />
            <h3 className="font-medium">{p.name}</h3>
            <p className="mt-1 line-clamp-2 min-h-[2.5rem] text-sm text-muted">{p.description || "No description"}</p>
            <p className="mt-4 text-xs text-faint">
              {p.document_count ?? 0} document{p.document_count === 1 ? "" : "s"} · updated {timeAgo(p.updated_at)}
            </p>
          </Link>
        ))}
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title="New project">
        <form onSubmit={create} className="space-y-4">
          <label className="block">
            <Label>Name</Label>
            <Input required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="block">
            <Label>Description</Label>
            <Textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          </label>
          <div>
            <Label>Color</Label>
            <div className="flex gap-2">
              {Object.entries(COLORS).map(([k, v]) => (
                <button
                  type="button"
                  key={k}
                  onClick={() => setForm({ ...form, color: k })}
                  aria-label={k}
                  className="h-7 w-7 rounded-full ring-offset-2"
                  style={{ background: v, boxShadow: form.color === k ? `0 0 0 2px white, 0 0 0 4px ${v}` : undefined }}
                />
              ))}
            </div>
          </div>
          <ErrorNote>{error}</ErrorNote>
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary">Create project</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
