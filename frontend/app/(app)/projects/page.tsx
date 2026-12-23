"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, FolderKanban, Plus } from "lucide-react";
import { api, type Project } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { PROJECT_COLORS as COLORS } from "@/lib/colors";
import { Button, EmptyState, ErrorNote, Input, Label, Modal, PageHeader, Skeleton, Textarea } from "@/components/ui";
import { Aurora } from "@/components/Aurora";

// Pair each project colour with the closest aurora palette, so a project's light matches its marker.
const AURORA_PALETTE: Record<string, number> = { slate: 0, sage: 1, ocean: 3, clay: 4, plum: 2, amber: 4 };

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
      {projects.loading && !projects.data && (
        <div className="border-t border-line">
          {[0, 1, 2].map((k) => (
            <div key={k} className="flex items-center gap-6 border-b border-line py-8">
              <Skeleton className="h-3 w-6" />
              <div className="flex-1 space-y-3">
                <Skeleton className="h-7 w-1/3" />
                <Skeleton className="h-3.5 w-1/2" />
              </div>
              <Skeleton className="hidden h-20 w-36 sm:block" />
            </div>
          ))}
        </div>
      )}
      {projects.data?.length === 0 && (
        <EmptyState icon={<FolderKanban size={20} strokeWidth={1.4} />} title="No projects yet" description="Projects keep related documents together and let you scope the assistant to them." action={newBtn || undefined} />
      )}
      {!!projects.data?.length && (
        <>
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="meta text-muted">All projects</h2>
            <span className="meta">{String(projects.data.length).padStart(2, "0")}</span>
          </div>
          <ul className="border-t border-line">
            {projects.data.map((p, idx) => {
              const color = COLORS[p.color] ?? COLORS.slate;
              return (
                <li key={p.id} className="border-b border-line">
                  <Link
                    href={`/projects/${p.id}`}
                    className="group grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-x-4 py-7 transition-colors hover:bg-white/[0.02] sm:grid-cols-[3rem_minmax(0,1fr)_9rem_1.25rem] sm:gap-x-6 sm:px-2"
                  >
                    <span className="pt-2.5 font-mono text-[11px] tracking-[0.14em] text-faint">{String(idx + 1).padStart(2, "0")}</span>
                    <div className="min-w-0">
                      <h3 className="flex items-center gap-3 font-serif text-[1.75rem] leading-tight sm:text-[2rem]">
                        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: color }} />
                        <span className="truncate">{p.name}</span>
                      </h3>
                      <p className="mt-2 line-clamp-2 max-w-xl text-[14px] leading-relaxed text-muted">{p.description || "No description"}</p>
                      <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px] uppercase tracking-[0.14em] text-faint">
                        <span>
                          <span className="text-muted">{String(p.document_count ?? 0).padStart(2, "0")}</span> document{p.document_count === 1 ? "" : "s"}
                        </span>
                        <span>Updated {timeAgo(p.updated_at)}</span>
                      </p>
                    </div>
                    <div className="relative hidden h-24 overflow-hidden rounded-[3px] bg-subtle sm:block">
                      <Aurora seed={p.id} palette={AURORA_PALETTE[p.color] ?? 0} blur={24} intensity={0.85} animated={false} className="absolute inset-0 h-full w-full transition-opacity duration-300 group-hover:opacity-80" />
                    </div>
                    <ArrowUpRight size={16} strokeWidth={1.4} className="mt-3 hidden text-faint transition-colors group-hover:text-ink sm:block" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </>
      )}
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
            <div className="flex gap-2.5">
              {Object.entries(COLORS).map(([k, v]) => (
                <button
                  type="button"
                  key={k}
                  onClick={() => setForm({ ...form, color: k })}
                  aria-label={k}
                  aria-pressed={form.color === k}
                  className="h-6 w-6 rounded-full transition-shadow"
                  style={{ background: v, boxShadow: form.color === k ? `0 0 0 2px var(--color-surface), 0 0 0 3.5px ${v}` : undefined }}
                />
              ))}
            </div>
          </div>
          <ErrorNote>{error}</ErrorNote>
          <div className="flex justify-end gap-2 border-t border-line pt-5">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary">Create project</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
