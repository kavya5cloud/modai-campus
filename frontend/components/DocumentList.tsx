"use client";

import Link from "next/link";
import { Lock } from "lucide-react";
import type { DocSummary, Project } from "@/lib/api";
import { timeAgo } from "@/lib/hooks";
import { Skeleton } from "./ui";

export function DocumentList({ docs, projects, loading }: { docs?: DocSummary[]; projects?: Project[]; loading?: boolean }) {
  const projectName = new Map((projects ?? []).map((p) => [p.id, p.name]));
  if (loading && !docs) {
    return (
      <div className="space-y-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-14" />
        ))}
      </div>
    );
  }
  return (
    <div className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-surface">
      {docs?.map((d) => (
        <Link key={d.id} href={`/documents/${d.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-subtle/70">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-subtle text-sm">{d.icon || "📄"}</span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-sm font-medium">{d.title || "Untitled"}</span>
              {d.visibility === "private" && <Lock size={12} className="shrink-0 text-faint" aria-label="Private" />}
            </span>
            <span className="block truncate text-xs text-faint">{d.excerpt || "Empty document"}</span>
          </span>
          {d.project_id && projectName.get(d.project_id) && (
            <span className="hidden shrink-0 rounded-md bg-subtle px-2 py-0.5 text-[11px] text-muted sm:block">{projectName.get(d.project_id)}</span>
          )}
          <span className="w-20 shrink-0 text-right text-xs text-faint">{timeAgo(d.updated_at)}</span>
        </Link>
      ))}
    </div>
  );
}
