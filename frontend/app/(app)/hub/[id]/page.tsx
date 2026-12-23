"use client";

import Link from "next/link";
import { use } from "react";
import { ArrowLeft, Download, FileText } from "lucide-react";
import { type Collection, type Source } from "@/lib/api";
import { formatBytes, useApi } from "@/lib/hooks";
import { Aurora } from "@/components/Aurora";
import { EmptyState, ErrorNote, PageHeader, Skeleton } from "@/components/ui";

export default function HubCollection({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error } = useApi<Collection & { sources: Source[] }>(`/hub/collections/${id}`);
  return (
    <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
      <Link href="/hub" className="mb-8 inline-flex items-center gap-1.5 font-mono text-[12px] text-faint transition-colors hover:text-ink">
        <ArrowLeft size={13} /> Knowledge Hub
      </Link>
      {error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : !data ? (
        <div>
          <Skeleton className="mb-10 h-14 w-1/2" />
          <Skeleton className="h-40" />
        </div>
      ) : (
        <>
          <Aurora seed={data.id} blur={40} animated={false} className="mb-10 h-28 rounded-[3px] ring-1 ring-line sm:h-36" />
          <PageHeader title={data.name} description={`${data.workspace?.name ?? ""}${data.description ? ` · ${data.description}` : ""}`} />
          {!data.sources.length ? (
            <EmptyState icon={<FileText size={20} />} title="Empty collection" description="Nothing in this collection has been shared yet." />
          ) : (
            <>
            <p className="eyebrow mb-1 flex items-baseline justify-between">
              <span>Contents</span>
              <span className="tabular-nums text-faint">{data.sources.length} item{data.sources.length === 1 ? "" : "s"}</span>
            </p>
            <ul className="divide-y divide-line border-y border-line">
              {data.sources.map((s, i) => (
                <li key={s.id} className="group -mx-3 flex items-center gap-4 px-3 py-4 transition-colors hover:bg-white/[0.03]">
                  <span className="w-6 shrink-0 font-mono text-[11px] tabular-nums text-faint">{String(i + 1).padStart(2, "0")}</span>
                  <FileText size={15} className="hidden shrink-0 text-faint sm:block" />
                  <Link href={`/hub/source/${s.id}`} className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] decoration-line-strong underline-offset-4 group-hover:underline">{s.title}</span>
                    <span className="mt-0.5 block truncate font-mono text-[11px] text-faint">
                      {s.filename ?? "document"}{s.page_count ? ` · ${s.page_count} pages` : ""}{s.size_bytes ? ` · ${formatBytes(s.size_bytes)}` : ""}
                    </span>
                  </Link>
                  {s.filename && (
                    <a href={`/api/hub/sources/${s.id}/download`} className="rounded-[3px] p-2 text-faint ring-1 ring-transparent transition-colors hover:bg-hover hover:text-ink hover:ring-line-strong" aria-label={`Download ${s.title}`}>
                      <Download size={15} />
                    </a>
                  )}
                </li>
              ))}
            </ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
