"use client";

import Link from "next/link";
import { FileText, Lock } from "lucide-react";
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
    <div className="divide-y divide-line/80 border-y border-line/80">
      {docs?.map((d) => (
        <Link key={d.id} href={`/documents/${d.id}`} className="group flex items-center gap-4 px-1 py-3.5 transition-colors hover:bg-surface/70">
          <span className="flex w-5 shrink-0 justify-center text-[15px] text-faint">{d.icon || <FileText size={15} strokeWidth={1.6} />}</span>
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[14px] font-medium tracking-[-0.005em] group-hover:underline group-hover:decoration-line-strong group-hover:underline-offset-4">{d.title || "Untitled"}</span>
              {d.visibility === "private" && <Lock size={11} className="shrink-0 text-faint" aria-label="Private" />}
            </span>
            <span className="mt-0.5 block truncate text-[12.5px] text-faint">{d.excerpt || "Empty document"}</span>
          </span>
          {d.project_id && projectName.get(d.project_id) && (
            <span className="hidden shrink-0 text-[11px] text-muted sm:block">{projectName.get(d.project_id)}</span>
          )}
          <span className="w-20 shrink-0 text-right text-[11.5px] tabular-nums text-faint">{timeAgo(d.updated_at)}</span>
        </Link>
      ))}
    </div>
  );
}
