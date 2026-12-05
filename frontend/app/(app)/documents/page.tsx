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
    <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
      <PageHeader title="Documents" description="Everything written in this workspace." actions={<NewDocumentButton />} />
      <div className="mb-4 flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by title" className="pl-8" />
        </div>
        <Select value={project} onChange={(e) => setProject(e.target.value)} aria-label="Project">
          <option value="">All projects</option>
          <option value="__unfiled">Not in a project</option>
          {projects.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <Select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
          <option value="updated">Last edited</option>
          <option value="created">Created</option>
          <option value="title">Title</option>
        </Select>
      </div>
      {docs.data && docs.data.length === 0 ? (
        <EmptyState
          icon={<FileText size={20} />}
          title={q || project ? "No matching documents" : "Start writing"}
          description={q || project ? "Try a different filter." : "Documents you create are versioned, shareable and searchable by the assistant."}
          action={!q && !project ? <NewDocumentButton /> : undefined}
        />
      ) : (
        <DocumentList docs={docs.data} projects={projects.data} loading={docs.loading} />
      )}
    </div>
  );
}
