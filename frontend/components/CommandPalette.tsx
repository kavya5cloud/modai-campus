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
        { key: "ask", icon: <Sparkles size={15} />, title: `Ask MODAI: “${q}”`, href: `/assistant?q=${encodeURIComponent(q)}` },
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
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-ink/20 p-4 pt-[14vh]" onMouseDown={onClose}>
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-line/80 bg-surface shadow-float" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2.5 border-b border-line px-4">
          <Search size={16} className="text-faint" />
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
            className="h-12 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
            aria-label="Search"
          />
          {loading && <Spinner />}
        </div>
        <div className="max-h-[50vh] overflow-y-auto p-1.5">
          {!q.trim() && <p className="px-3 py-6 text-center text-sm text-faint">Search by title or meaning. Press Enter on the first result to ask the assistant.</p>}
          {items.map((it, i) => (
            <button
              key={it.key}
              onMouseEnter={() => setSel(i)}
              onClick={() => go(it.href)}
              className={cx("flex w-full items-start gap-3 rounded-lg px-3 py-2 text-left", i === sel && "bg-subtle")}
            >
              <span className={cx("mt-0.5", i === 0 ? "text-accent" : "text-faint")}>{it.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{it.title}</span>
                {it.sub && <span className="block truncate text-xs text-faint">{it.sub}</span>}
              </span>
            </button>
          ))}
          {q.trim() && res && items.length === 1 && <p className="px-3 py-4 text-center text-sm text-faint">No matches in this workspace.</p>}
        </div>
      </div>
    </div>
  );
}
