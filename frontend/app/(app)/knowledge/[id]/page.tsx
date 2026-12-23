"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, BookOpen, Download, FileText, RefreshCw, Sparkles } from "lucide-react";
import { api, stream, type Collection, type Source } from "@/lib/api";
import { formatBytes, timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Markdown } from "@/components/Markdown";
import { Button, ErrorNote, Select, Skeleton } from "@/components/ui";

type Detail = Source & {
  chunks: { ordinal: number; heading: string | null; page: number | null; content: string }[];
  related: { source_id: string; document_id: string | null; kind: string; title: string; similarity: number }[];
};

export default function SourcePage() {
  const { id } = useParams<{ id: string }>();
  const { ws, canEdit } = useWorkspace();
  const { data: s, error, reload } = useApi<Detail>(ws(`/knowledge/sources/${id}`));
  const collections = useApi<Collection[]>(ws("/knowledge/collections"));
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);

  if (error) return <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10"><ErrorNote>{error}</ErrorNote></div>;
  if (!s)
    return (
      <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
        <Skeleton className="mb-8 h-4 w-24" />
        <Skeleton className="mb-3 h-12 w-2/3" />
        <Skeleton className="mb-12 h-4 w-1/2" />
        <Skeleton className="h-40" />
      </div>
    );

  async function summarize() {
    setBusy(true);
    setSummary("");
    // Files are summarised from their indexed text.
    const text = s!.chunks.map((c) => c.content).join("\n\n");
    await stream(ws("/assistant/actions"), { action: "summarize", text, style: "concise" }, (e) => {
      if (e.type === "delta") setSummary((t) => t + e.text);
      if (e.type === "error") setSummary((t) => t + `\n\n_${e.message}_`);
    }).finally(() => setBusy(false));
  }

  const meta = [
    s.filename,
    formatBytes(s.size_bytes),
    s.page_count ? `${s.page_count} pages` : null,
    `${s.char_count.toLocaleString()} characters`,
    `added ${timeAgo(s.created_at)}`,
  ].filter(Boolean) as string[];

  return (
    <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
      <Link href="/knowledge" className="mb-8 inline-flex items-center gap-1.5 font-mono text-[12px] text-faint transition-colors hover:text-ink">
        <ArrowLeft size={13} /> Knowledge
      </Link>
      <div className="mb-12 border-b border-line pb-10">
        <p className="eyebrow mb-4 flex items-center gap-2">
          <BookOpen size={12} className="text-faint" /> File
        </p>
        <h1 className="break-words font-serif text-[2.4rem] leading-[1.02] sm:text-[3.2rem]">{s.title}</h1>
        <p className="mt-4 flex flex-wrap gap-x-2 gap-y-1 text-[13px] text-muted">
          {meta.map((m, i) => (
            <span key={i} className={i === 0 ? "break-all text-ink/80" : undefined}>
              {i > 0 && <span className="mr-2 text-faint">·</span>}
              {m}
            </span>
          ))}
        </p>
        {s.error && <p className="mt-4 rounded-[3px] bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{s.error}</p>}
        <div className="mt-8 flex flex-wrap items-center gap-2">
          <Link href={`/assistant?source=${s.id}`} className="inline-flex h-10 items-center gap-1.5 rounded-[3px] bg-ink px-5 text-[14px] font-medium text-on-ink transition-colors hover:bg-ink/85">
            <Sparkles size={15} /> Ask about this file
          </Link>
          <a
            href={`/api${ws(`/knowledge/sources/${s.id}/download`)}`}
            className="inline-flex h-10 items-center gap-1.5 rounded-[3px] bg-white/[0.06] px-5 text-[14px] font-medium ring-1 ring-white/15 transition-colors hover:bg-white/[0.11]"
          >
            <Download size={15} /> Download
          </a>
          {canEdit && s.status === "failed" && (
            <Button onClick={async () => (await api(ws(`/knowledge/sources/${s.id}/reprocess`), { method: "POST" }), reload())}>
              <RefreshCw size={15} /> Retry
            </Button>
          )}
          {canEdit && (
            <Select
              value={s.collection_id ?? ""}
              aria-label="Collection"
              className="sm:ml-auto"
              onChange={async (e) => {
                await api(ws(`/knowledge/sources/${s.id}`), { method: "PATCH", body: e.target.value ? { collection_id: e.target.value } : { clear_collection: true } });
                reload();
              }}
            >
              <option value="">No collection</option>
              {collections.data?.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          )}
        </div>
      </div>

      <div className="grid gap-12 lg:grid-cols-[1fr_260px]">
        <div className="min-w-0 space-y-12">
          <section>
            <div className="mb-5 flex h-10 items-center justify-between gap-4 border-b border-line">
              <h2 className="eyebrow"><span className="mr-3 text-faint">01</span>Summary</h2>
              <Button size="sm" variant="ghost" onClick={summarize} disabled={busy || s.status !== "ready"}>
                <Sparkles size={13} /> {summary ? "Regenerate" : "Summarize"}
              </Button>
            </div>
            {summary ? (
              <Markdown text={summary} streaming={busy} />
            ) : (
              <p className="max-w-prose text-[15px] leading-relaxed text-muted">{s.summary || "No preview available."}</p>
            )}
          </section>
          <section>
            <h2 className="eyebrow mb-1 flex h-10 items-center justify-between gap-4 border-b border-line">
              <span><span className="mr-3 text-faint">02</span>Extracted content</span>
              <span className="text-faint">{s.chunks.length} passage{s.chunks.length === 1 ? "" : "s"} indexed</span>
            </h2>
            <ol>
              {s.chunks.map((c, i) => (
                <li key={c.ordinal} className="grid grid-cols-[2.25rem_1fr] gap-x-3 border-b border-line py-5">
                  <span className="pt-0.5 font-mono text-[11px] tabular-nums text-faint">{String(i + 1).padStart(2, "0")}</span>
                  <div className="min-w-0">
                    {(c.heading || c.page) && (
                      <p className="meta mb-2 text-[10.5px]">
                        {c.heading}
                        {c.heading && c.page ? " · " : ""}
                        {c.page ? `Page ${c.page}` : ""}
                      </p>
                    )}
                    <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted">{c.content}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        </div>
        <aside className="lg:sticky lg:top-10 lg:self-start">
          <h2 className="eyebrow mb-1 flex h-10 items-center border-b border-line"><span className="mr-3 text-faint">03</span>Related</h2>
          {s.related.length === 0 && <p className="py-4 text-sm text-faint">No related knowledge yet.</p>}
          <ul>
            {s.related.map((r) => (
              <li key={r.source_id} className="border-b border-line">
                <Link href={r.document_id ? `/documents/${r.document_id}` : `/knowledge/${r.source_id}`} className="-mx-2 flex items-center gap-2.5 rounded-[3px] px-2 py-2.5 text-[13.5px] transition-colors hover:bg-white/[0.04]">
                  {r.kind === "file" ? <BookOpen size={14} className="shrink-0 text-faint" /> : <FileText size={14} className="shrink-0 text-faint" />}
                  <span className="flex-1 truncate">{r.title}</span>
                  <span className="font-mono text-[11px] tabular-nums text-faint">{Math.round(r.similarity * 100)}%</span>
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
