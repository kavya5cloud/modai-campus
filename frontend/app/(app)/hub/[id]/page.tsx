"use client";

import Link from "next/link";
import { use } from "react";
import { ArrowLeft, Download, FileText } from "lucide-react";
import { type Collection, type Source } from "@/lib/api";
import { formatBytes, useApi } from "@/lib/hooks";
import { EmptyState, ErrorNote, PageHeader, Skeleton } from "@/components/ui";

export default function HubCollection({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error } = useApi<Collection & { sources: Source[] }>(`/hub/collections/${id}`);
  return (
    <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
      <Link href="/hub" className="mb-6 inline-flex items-center gap-1.5 font-mono text-[12px] text-faint hover:text-ink">
        <ArrowLeft size={13} /> Knowledge Hub
      </Link>
      {error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : !data ? (
        <Skeleton className="h-40" />
      ) : (
        <>
          <PageHeader title={data.name} description={`${data.workspace?.name ?? ""}${data.description ? ` · ${data.description}` : ""}`} />
          {!data.sources.length ? (
            <EmptyState icon={<FileText size={20} />} title="Empty collection" description="Nothing in this collection has been shared yet." />
          ) : (
            <ul className="divide-y divide-line border-y border-line">
              {data.sources.map((s) => (
                <li key={s.id} className="flex items-center gap-4 py-3.5">
                  <Link href={`/hub/source/${s.id}`} className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] hover:underline hover:underline-offset-4">{s.title}</span>
                    <span className="block truncate font-mono text-[11px] text-faint">
                      {s.filename ?? "document"}{s.page_count ? ` · ${s.page_count} pages` : ""}{s.size_bytes ? ` · ${formatBytes(s.size_bytes)}` : ""}
                    </span>
                  </Link>
                  {s.filename && (
                    <a href={`/api/hub/sources/${s.id}/download`} className="rounded-md p-2 text-faint hover:bg-hover hover:text-ink" aria-label={`Download ${s.title}`}>
                      <Download size={15} />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
