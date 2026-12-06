"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { ArrowLeft, BookOpen, Download, FileText, RefreshCw, Sparkles } from "lucide-react";
import { api, stream, type Collection, type Source } from "@/lib/api";
import { formatBytes, timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Markdown } from "@/components/Markdown";
import { Button, Card, ErrorNote, Select, Skeleton } from "@/components/ui";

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

  if (error) return <div className="p-10"><ErrorNote>{error}</ErrorNote></div>;
  if (!s) return <div className="mx-auto max-w-4xl p-10"><Skeleton className="h-40" /></div>;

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

  return (
    <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
      <Link href="/knowledge" className="mb-6 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft size={15} /> Knowledge
      </Link>
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-serif text-[2.6rem] leading-[1.05]">{s.title}</h1>
          <p className="mt-1 text-sm text-muted">
            {s.filename} · {formatBytes(s.size_bytes)}
            {s.page_count ? ` · ${s.page_count} pages` : ""} · {s.char_count.toLocaleString()} characters · added {timeAgo(s.created_at)}
          </p>
          {s.error && <p className="mt-2 text-sm text-danger">{s.error}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && (
            <Select
              value={s.collection_id ?? ""}
              aria-label="Collection"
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
          <a href={`/api${ws(`/knowledge/sources/${s.id}/download`)}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface px-3.5 text-sm font-medium hover:bg-subtle">
            <Download size={15} /> Download
          </a>
          {canEdit && s.status === "failed" && (
            <Button onClick={async () => (await api(ws(`/knowledge/sources/${s.id}/reprocess`), { method: "POST" }), reload())}>
              <RefreshCw size={15} /> Retry
            </Button>
          )}
          <Link href={`/assistant?source=${s.id}`} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-sm font-medium text-white hover:bg-accent-strong">
            <Sparkles size={15} /> Ask about this file
          </Link>
        </div>
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_280px]">
        <div className="space-y-6">
          <Card className="p-5">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Summary</h2>
              <Button size="sm" variant="ghost" onClick={summarize} disabled={busy || s.status !== "ready"}>
                <Sparkles size={13} /> {summary ? "Regenerate" : "Summarize"}
              </Button>
            </div>
            {summary ? <Markdown text={summary} streaming={busy} /> : <p className="text-sm text-muted">{s.summary || "No preview available."}</p>}
          </Card>
          <section>
            <h2 className="mb-3 text-sm font-semibold">Extracted content <span className="font-normal text-faint">({s.chunks.length} passages indexed)</span></h2>
            <div className="space-y-2">
              {s.chunks.map((c) => (
                <div key={c.ordinal} className="rounded-2xl border border-line/80 bg-surface p-4">
                  {(c.heading || c.page) && (
                    <p className="mb-1.5 text-xs text-faint">
                      {c.heading}
                      {c.heading && c.page ? " · " : ""}
                      {c.page ? `Page ${c.page}` : ""}
                    </p>
                  )}
                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted">{c.content}</p>
                </div>
              ))}
            </div>
          </section>
        </div>
        <aside>
          <h2 className="mb-2 text-sm font-semibold">Related</h2>
          {s.related.length === 0 && <p className="text-sm text-faint">No related knowledge yet.</p>}
          <ul className="space-y-1">
            {s.related.map((r) => (
              <li key={r.source_id}>
                <Link href={r.document_id ? `/documents/${r.document_id}` : `/knowledge/${r.source_id}`} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-subtle">
                  {r.kind === "file" ? <BookOpen size={14} className="text-faint" /> : <FileText size={14} className="text-faint" />}
                  <span className="flex-1 truncate">{r.title}</span>
                  <span className="text-[11px] text-faint">{Math.round(r.similarity * 100)}%</span>
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
