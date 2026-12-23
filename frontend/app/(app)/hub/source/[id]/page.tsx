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
        <Link href={`/hub/${data.collection.id}`} className="mb-6 inline-flex items-center gap-1.5 font-mono text-[12px] text-faint hover:text-ink">
          <ArrowLeft size={13} /> {data.collection.name}
        </Link>
      )}
      {error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : !data ? (
        <Skeleton className="h-60" />
      ) : (
        <>
          <PageHeader
            title={data.title}
            description={data.summary ?? undefined}
            actions={
              data.filename && (
                <a href={`/api/hub/sources/${data.id}/download`} className="inline-flex h-10 items-center gap-1.5 rounded-[3px] px-5 text-[14px] ring-1 ring-line-strong hover:bg-subtle">
                  <Download size={15} /> Download
                </a>
              )
            }
          />
          <article className="space-y-6">
            {data.chunks.map((c) => (
              <section key={c.ordinal}>
                {(c.heading || c.page) && (
                  <p className="meta mb-2 text-[10px]">{[c.heading, c.page ? `page ${c.page}` : null].filter(Boolean).join(" · ")}</p>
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
