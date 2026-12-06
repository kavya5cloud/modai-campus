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
    <div className="border-t border-line">
      {docs?.map((d) => (
        <Link key={d.id} href={`/documents/${d.id}`} className="group grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-8 border-b border-line py-5">
          <span className="min-w-0">
            <span className="flex items-baseline gap-2.5">
              <span className="truncate text-[1.3rem] leading-tight tracking-[-0.025em] [font-family:var(--font-serif)] group-hover:underline group-hover:decoration-1 group-hover:underline-offset-[5px]">
                {d.title || "Untitled"}
              </span>
              {d.visibility === "private" && <Lock size={12} strokeWidth={1.5} className="shrink-0 self-center text-faint" aria-label="Private" />}
            </span>
            <span className="mt-1 block truncate text-[13px] text-faint">{d.excerpt || "Empty document"}</span>
          </span>
          <span className="flex flex-col items-end gap-1 font-mono text-[11px] uppercase tracking-[0.12em]">
            <span className="text-faint">{timeAgo(d.updated_at)}</span>
            {d.project_id && projectName.get(d.project_id) && <span className="hidden text-muted sm:block">{projectName.get(d.project_id)}</span>}
          </span>
        </Link>
      ))}
    </div>
  );
}
