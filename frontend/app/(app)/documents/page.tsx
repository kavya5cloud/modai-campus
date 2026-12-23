"use client";

import { useState } from "react";
import { FileText, Search } from "lucide-react";
import type { DocSummary, Project } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { DocumentList } from "@/components/DocumentList";
import { NewDocumentButton } from "@/components/NewDocument";
import { EmptyState, Input, PageHeader, Select } from "@/components/ui";

export default function DocumentsPage() {
  const { ws } = useWorkspace();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("updated");
  const [project, setProject] = useState("");
  const projects = useApi<Project[]>(ws("/projects"));
  const params = new URLSearchParams({ sort, limit: "200" });
  if (q) params.set("q", q);
  if (project === "__unfiled") params.set("unfiled", "true");
  else if (project) params.set("project_id", project);
  const docs = useApi<DocSummary[]>(ws(`/documents?${params}`));

  return (
    <div className="mx-auto max-w-5xl px-5 py-10 sm:px-6 lg:px-10 lg:py-14">
      <PageHeader title="Documents" description="Everything written in this workspace." actions={<NewDocumentButton />} />
      <div className="mb-8 flex flex-wrap items-center gap-2">
        <div className="relative basis-full sm:min-w-[220px] sm:flex-1 sm:basis-auto">
          <Search size={14} strokeWidth={1.6} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by title" className="pl-9" />
        </div>
        <Select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project" className="min-w-0 flex-1 sm:flex-none">
          <option value="">All projects</option>
          <option value="__unfiled">Not in a project</option>
          {projects.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <Select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort" className="min-w-0 flex-1 sm:flex-none">
          <option value="updated">Last edited</option>
          <option value="created">Created</option>
          <option value="title">Title</option>
        </Select>
      </div>
      {docs.data && docs.data.length > 0 && (
        <div className="mb-3 flex items-baseline justify-between">
          <p className="eyebrow">{q || project ? "Matching" : "All documents"}</p>
          <p className="meta tabular-nums">{String(docs.data.length).padStart(2, "0")}</p>
        </div>
      )}
      {docs.data && docs.data.length === 0 ? (
        <EmptyState
          icon={<FileText size={20} />}
          title={q || project ? "No matching documents" : "Start writing"}
          description={q || project ? "Try a different filter." : "Documents you create are versioned, shareable and searchable by the assistant."}
          action={!q && !project ? <NewDocumentButton /> : undefined}
        />
      ) : (
        <DocumentList docs={docs.data} projects={projects.data} loading={docs.loading} numbered />
      )}
    </div>
  );
}
