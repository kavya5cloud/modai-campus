"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BookOpen, FileText, FolderKanban, Quote, Search, Sparkles } from "lucide-react";
import { api, type Citation, type DocSummary, type Project, type Source } from "@/lib/api";
import { useWorkspace } from "@/lib/workspace";
import { Spinner, cx } from "./ui";

type Results = { documents: DocSummary[]; projects: Project[]; files: Source[]; passages: Citation[] };
type Item = { key: string; icon: React.ReactNode; title: string; sub?: string; href: string };

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { ws } = useWorkspace();
  const router = useRouter();
  const [q, setQ] = useState("");
  const [res, setRes] = useState<Results | null>(null);
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQ("");
      setRes(null);
      setTimeout(() => inputRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => {
    if (!q.trim()) {
      setRes(null);
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      try {
        setRes(await api<Results>(ws(`/search?q=${encodeURIComponent(q)}&limit=6`)));
        setSel(0);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [q, ws]);

  if (!open) return null;

  const items: Item[] = q.trim()
    ? [
        { key: "ask", icon: <Sparkles size={15} />, title: `Ask modAI: “${q}”`, href: `/assistant?q=${encodeURIComponent(q)}` },
        ...(res?.documents ?? []).map((d) => ({ key: d.id, icon: <FileText size={15} />, title: d.title, sub: "Document", href: `/documents/${d.id}` })),
        ...(res?.projects ?? []).map((p) => ({ key: p.id, icon: <FolderKanban size={15} />, title: p.name, sub: "Project", href: `/projects/${p.id}` })),
        ...(res?.files ?? []).map((f) => ({ key: f.id, icon: <BookOpen size={15} />, title: f.title, sub: "File", href: `/knowledge/${f.id}` })),
        ...(res?.passages ?? []).map((p) => ({
          key: p.source_id + p.n,
          icon: <Quote size={15} />,
          title: p.snippet.slice(0, 110),
          sub: `${p.title}${p.page ? ` · p.${p.page}` : ""}`,
          href: p.document_id ? `/documents/${p.document_id}` : `/knowledge/${p.source_id}`,
        })),
      ]
    : [];

  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 p-4 pt-[14vh] backdrop-blur-[3px]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        className="w-full max-w-xl overflow-hidden rounded-[4px] bg-surface shadow-float ring-1 ring-line-strong"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search size={16} strokeWidth={1.6} className="text-faint" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") onClose();
              if (e.key === "ArrowDown") (e.preventDefault(), setSel((s) => Math.min(s + 1, items.length - 1)));
              if (e.key === "ArrowUp") (e.preventDefault(), setSel((s) => Math.max(s - 1, 0)));
              if (e.key === "Enter" && items[sel]) go(items[sel].href);
            }}
            placeholder="Search documents, files and knowledge…"
            className="h-14 flex-1 bg-transparent text-[15px] tracking-[-0.005em] outline-none placeholder:text-faint"
            aria-label="Search"
          />
          {loading ? <Spinner /> : <kbd className="rounded-[2px] px-1.5 py-0.5 font-mono text-[10px] tracking-[0.08em] text-faint ring-1 ring-line">ESC</kbd>}
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-1.5">
          {!q.trim() && (
            <div className="px-4 py-8 text-center">
              <p className="meta text-[10px]">Search · Ask</p>
              <p className="mx-auto mt-3 max-w-xs text-[13px] leading-relaxed text-muted">Search by title or meaning. Press Enter on the first result to ask the assistant.</p>
            </div>
          )}
          {items.map((it, i) => (
            <button
              key={it.key}
              onMouseEnter={() => setSel(i)}
              onClick={() => go(it.href)}
              className={cx(
                "relative flex w-full items-start gap-3 rounded-[3px] px-3 py-2.5 text-left transition-colors",
                i === sel ? "bg-white/[0.06] text-ink" : "text-muted",
              )}
            >
              {i === sel && <span className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 bg-ink" />}
              <span className={cx("mt-0.5", i === 0 ? "text-accent" : i === sel ? "text-ink" : "text-faint")}>{it.icon}</span>
              <span className="min-w-0 flex-1">
                <span className={cx("block truncate text-[13.5px]", i === sel ? "text-ink" : "text-ink/85")}>{it.title}</span>
                {it.sub && <span className="mt-0.5 block truncate font-mono text-[10.5px] uppercase tracking-[0.12em] text-faint">{it.sub}</span>}
              </span>
              {i === sel && <span className="mt-0.5 font-mono text-[10px] tracking-[0.08em] text-faint">↵</span>}
            </button>
          ))}
          {q.trim() && res && items.length === 1 && <p className="px-3 py-5 text-center text-[13px] text-faint">No matches in this workspace.</p>}
        </div>
        {items.length > 0 && (
          <div className="flex items-center gap-4 border-t border-line px-4 py-2 font-mono text-[10px] uppercase tracking-[0.12em] text-faint">
            <span>↑↓ Move</span>
            <span>↵ Open</span>
            <span className="flex-1" />
            <span>Esc Close</span>
          </div>
        )}
      </div>
    </div>
  );
}
