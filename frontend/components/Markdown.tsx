"use client";

import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { BookOpen, FileText } from "lucide-react";
import type { Citation } from "@/lib/api";
import { cx } from "./ui";

/** Renders model output. Inline [n] markers become links to the cited source. */
export function Markdown({ text, citations = [], streaming }: { text: string; citations?: Citation[]; streaming?: boolean }) {
  const byN = new Map(citations.map((c) => [c.n, c]));
  // Turn [1] / [2][3] into markdown links with a cite: scheme we render as chips.
  const linked = text.replace(/\[(\d{1,2})\](?!\()/g, (m, n) => (byN.has(Number(n)) ? `[${n}](cite:${n})` : m));
  return (
    <div className={cx("prose prose-sm prose-invert max-w-none prose-headings:font-semibold prose-a:text-accent prose-pre:bg-subtle prose-table:text-sm", streaming && "ai-caret")}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => (url.startsWith("cite:") ? url : /^(https?:|mailto:|\/)/.test(url) ? url : "")}
        components={{
          a({ href, children }) {
            if (href?.startsWith("cite:")) {
              const c = byN.get(Number(href.slice(5)));
              if (!c) return <>{children}</>;
              return (
                <Link
                  href={c.hub ? `/hub/source/${c.source_id}` : c.document_id ? `/documents/${c.document_id}` : `/knowledge/${c.source_id}`}
                  title={`${c.title}${c.page ? `, page ${c.page}` : ""}\n\n${c.snippet}`}
                  className="mx-0.5 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded bg-accent-soft px-1 align-[1px] text-[10.5px] font-semibold text-accent no-underline hover:bg-accent hover:text-on-ink"
                >
                  {c.n}
                </Link>
              );
            }
            return (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {children}
              </a>
            );
          },
        }}
      >
        {linked}
      </ReactMarkdown>
    </div>
  );
}

export function SourceList({ citations }: { citations: Citation[] }) {
  if (!citations.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {citations.map((c) => (
        <Link
          key={c.n}
          href={c.hub ? `/hub/source/${c.source_id}` : c.document_id ? `/documents/${c.document_id}` : `/knowledge/${c.source_id}`}
          title={c.snippet}
          className="flex max-w-[260px] items-center gap-1.5 rounded-lg border border-line bg-surface px-2 py-1 text-xs text-muted hover:border-line-strong hover:text-ink"
        >
          <span className="font-semibold text-accent">{c.n}</span>
          {c.kind === "file" ? <BookOpen size={12} /> : <FileText size={12} />}
          <span className="truncate">{c.title}</span>
          {c.page && <span className="text-faint">p.{c.page}</span>}
          {c.hub && <span className="font-mono text-[9.5px] uppercase tracking-wider text-faint">hub</span>}
        </Link>
      ))}
    </div>
  );
}
