"use client";

import Link from "next/link";
import { use } from "react";
import { ArrowLeft, Download } from "lucide-react";
import { type Source } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Markdown } from "@/components/Markdown";
import { ErrorNote, PageHeader, Skeleton } from "@/components/ui";

type Detail = Source & { collection: { id: string; name: string }; chunks: { ordinal: number; heading: string | null; page: number | null; content: string }[] };

export default function HubSource({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data, error } = useApi<Detail>(`/hub/sources/${id}`);
  return (
    <div className="mx-auto max-w-3xl px-6 py-10 lg:px-10">
      {data && (
        <Link href={`/hub/${data.collection.id}`} className="mb-8 inline-flex items-center gap-1.5 font-mono text-[12px] text-faint transition-colors hover:text-ink">
          <ArrowLeft size={13} /> {data.collection.name}
        </Link>
      )}
      {error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : !data ? (
        <div>
          <Skeleton className="mb-10 h-14 w-2/3" />
          <Skeleton className="h-60" />
        </div>
      ) : (
        <>
          <PageHeader
            title={data.title}
            description={data.summary ?? undefined}
            actions={
              data.filename && (
                <a href={`/api/hub/sources/${data.id}/download`} className="inline-flex h-10 items-center gap-1.5 rounded-[3px] bg-white/[0.06] px-5 text-[14px] font-medium ring-1 ring-white/15 transition-colors hover:bg-white/[0.11]">
                  <Download size={15} /> Download
                </a>
              )
            }
          />
          <article className="space-y-10">
            {data.chunks.map((c) => (
              <section key={c.ordinal}>
                {(c.heading || c.page) && (
                  <p className="meta mb-3 border-b border-line pb-2 text-[10.5px]">{[c.heading, c.page ? `page ${c.page}` : null].filter(Boolean).join(" · ")}</p>
                )}
                <Markdown text={c.content} />
              </section>
            ))}
          </article>
        </>
      )}
    </div>
  );
}
