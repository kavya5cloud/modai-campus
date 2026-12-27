"use client";

import Link from "next/link";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { BadgeCheck, BookOpen, Download, FileText } from "lucide-react";
import type { Citation } from "@/lib/api";
import { useWorkspace } from "@/lib/workspace";
import { cx } from "./ui";

/** Where a source opens. One in another workspace takes the reader there; plain clicks do it without a reload. */
function sourceLink(c: Citation, enter: (id: string) => void) {
  const path = c.hub ? `/hub/source/${c.source_id}` : c.document_id ? `/documents/${c.document_id}` : `/knowledge/${c.source_id}`;
  if (!c.workspace || !c.workspace_id) return { href: path };
  const id = c.workspace_id;
  return { href: `${path}?ws=${id}`, onClick: (e: React.MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey) && enter(id) };
}

/** Renders model output. Inline [n] markers become links to the cited source. */
export function Markdown({ text, citations = [], streaming }: { text: string; citations?: Citation[]; streaming?: boolean }) {
  const { enterWorkspace } = useWorkspace();
  const byN = new Map(citations.map((c) => [c.n, c]));
  // Turn [1] / [2][3] into markdown links with a cite: scheme we render as chips.
  const linked = text.replace(/\[(\d{1,2})\](?!\()/g, (m, n) => (byN.has(Number(n)) ? `[${n}](cite:${n})` : m));
  return (
    <div className={cx([
        "prose prose-sm prose-invert max-w-none",
        // Quiet grey body, light ink headings in the display face.
        "prose-p:text-ink/85 prose-li:text-ink/85 prose-strong:text-ink prose-headings:font-serif prose-headings:font-semibold prose-headings:tracking-tight prose-headings:text-ink",
        "prose-a:text-accent prose-a:underline-offset-2 prose-hr:border-line prose-blockquote:border-l-line-strong prose-blockquote:font-normal prose-blockquote:text-muted",
        // Code: hairline-framed blocks, subtle inline chips, no typographic backticks.
        "prose-pre:prose-pre:border prose-pre:border-line prose-pre:bg-[#0e0e0e] prose-pre:text-[12.5px]",
        "prose-code:font-normal prose-code:before:content-none prose-code:after:content-none",
        "[&_:not(pre)>code]:[&_:not(pre)>code]:bg-white/[0.07] [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:py-px [&_:not(pre)>code]:text-[0.88em]",
        // Tables: hairline rules, tracked uppercase headers.
        "prose-table:text-sm prose-thead:border-line-strong prose-tr:border-line prose-th:font-mono prose-th:text-[11px] prose-th:font-normal prose-th:uppercase prose-th:tracking-[0.12em] prose-th:text-muted",
      ], streaming && "ai-caret")}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => (url.startsWith("cite:") ? url : /^(https?:|mailto:|\/(?!\/))/.test(url) ? url : "")}
        components={{
          a({ href, children }) {
            if (href?.startsWith("cite:")) {
              const c = byN.get(Number(href.slice(5)));
              if (!c) return <>{children}</>;
              return (
                <Link
                  {...sourceLink(c, enterWorkspace)}
                  title={`${c.title}${c.workspace ? `, in ${c.workspace}` : ""}${c.page ? `, page ${c.page}` : ""}\n\n${c.snippet}`}
                  className="mx-0.5 inline-flex h-[17px] min-w-[17px] items-center justify-center bg-accent-soft px-1 align-[1px] font-mono text-[10px] font-medium tabular-nums text-accent no-underline ring-1 ring-accent/20 transition-colors hover:bg-accent hover:text-on-ink"
                >
                  {c.n}
                </Link>
              );
            }
            if (href?.startsWith("/api/") && href.endsWith("/pdf")) {
              return (
                <a href={href} download className="not-prose group my-1 inline-flex max-w-full items-center gap-3.5 border border-line-strong bg-white/[0.04] py-3 pl-3.5 pr-4 text-ink !no-underline transition-colors hover:border-ink/60 hover:bg-white/[0.08]">
                  <FileText size={20} strokeWidth={1.4} className="shrink-0 text-muted" aria-hidden />
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-medium leading-snug">{children}</span>
                    <span className="block text-[12px] leading-snug text-muted">Download PDF</span>
                  </span>
                  <Download size={15} strokeWidth={1.6} className="ml-3 shrink-0 text-muted transition-colors group-hover:text-ink" aria-hidden />
                </a>
              );
            }
            if (href?.startsWith("/") && !href.startsWith("/api/")) return <Link href={href}>{children}</Link>;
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
  const { enterWorkspace } = useWorkspace();
  if (!citations.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-1.5">
      {citations.map((c) => (
        <Link
          key={c.n}
          {...sourceLink(c, enterWorkspace)}
          title={c.snippet}
          className="flex max-w-[260px] items-center gap-1.5 border border-line bg-white/[0.02] px-2 py-1 text-xs text-muted transition-colors hover:border-line-strong hover:bg-white/[0.05] hover:text-ink"
        >
          <span className="font-mono text-[10.5px] font-medium tabular-nums text-accent">{c.n}</span>
          {c.kind === "file" ? <BookOpen size={12} /> : <FileText size={12} />}
          <span className="truncate">{c.title}</span>
          {c.page && <span className="shrink-0 text-faint">p.{c.page}</span>}
          {c.workspace && <span className="max-w-[110px] shrink-0 truncate text-faint">{c.workspace}</span>}
          {c.hub && <span className="shrink-0 font-mono text-[9.5px] uppercase tracking-[0.14em] text-faint">hub</span>}
          {c.trust === "verified" && <BadgeCheck size={12} className="shrink-0 text-accent" aria-label="Verified" />}
          {c.trust === "review_due" && <span className="shrink-0 text-[10.5px] text-danger">review due</span>}
        </Link>
      ))}
    </div>
  );
}
