"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowUpRight, BadgeCheck, Lock } from "lucide-react";
import type { DocSummary, Project } from "@/lib/api";
import { timeAgo } from "@/lib/hooks";
import { Peek } from "./desk/Peek";
import { Skeleton, cx } from "./ui";

export function DocumentList({
  docs,
  projects,
  loading,
}: {
  docs?: DocSummary[];
  projects?: Project[];
  loading?: boolean;
}) {
  const [peek, setPeek] = useState<{ doc: DocSummary; at: { x: number; y: number } } | null>(null);
  const projectName = new Map((projects ?? []).map((p) => [p.id, p.name]));
  if (loading && !docs) {
    return (
      <div className="border-t border-line" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-2.5 border-b border-line py-6">
            <Skeleton className={cx("h-5", i === 1 ? "w-1/3" : "w-2/5")} />
            <Skeleton className={cx("h-3", i === 2 ? "w-1/2" : "w-3/4")} />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="stagger border-t border-line" onPointerLeave={() => setPeek(null)}>
      {peek && <Peek at={peek.at} page={{ title: peek.doc.title || "Untitled", excerpt: peek.doc.excerpt || "Empty page", note: `Edited ${timeAgo(peek.doc.updated_at)}` }} />}
      {docs?.map((d) => {
        const proj = d.project_id ? projectName.get(d.project_id) : undefined;
        return (
          <Link
            key={d.id}
            href={`/documents/${d.id}`}
            onPointerEnter={(e) => e.pointerType === "mouse" && setPeek({ doc: d, at: { x: e.clientX, y: e.clientY } })}
            className={cx(
              "group grid items-baseline gap-x-6 border-b border-line py-5 transition-colors hover:bg-white/[0.025] sm:gap-x-8",
              "grid-cols-[minmax(0,1fr)_auto]",
            )}
          >
            <span className="min-w-0">
              <span className="flex items-baseline gap-2.5">
                <span className="truncate font-serif text-[1.3rem] leading-tight tracking-[-0.035em] text-ink">{d.title || "Untitled"}</span>
                {d.trust?.status === "verified" && <BadgeCheck size={14} strokeWidth={1.75} className="shrink-0 self-center text-accent" aria-label="Verified" />}
                {d.visibility === "private" && <Lock size={12} strokeWidth={1.5} className="shrink-0 self-center text-faint" aria-label="Private" />}
                <ArrowUpRight
                  size={15}
                  strokeWidth={1.5}
                  className="hidden shrink-0 self-center -translate-x-1 text-ink opacity-0 transition duration-200 group-hover:translate-x-0 group-hover:opacity-100 sm:block"
                  aria-hidden
                />
              </span>
              <span className="mt-1.5 block truncate text-[13px] text-faint transition-colors group-hover:text-muted">{d.excerpt || "Empty document"}</span>
              {proj && <span className="meta mt-2 block truncate sm:hidden">{proj}</span>}
            </span>
            <span className="flex flex-col items-end gap-1.5 text-[12.5px]">
              <span className="whitespace-nowrap text-faint">{timeAgo(d.updated_at)}</span>
              {proj && <span className="hidden max-w-[14rem] truncate text-muted sm:block">{proj}</span>}
            </span>
          </Link>
        );
      })}
    </div>
  );
}
