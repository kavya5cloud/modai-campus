"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { ArrowLeft, BadgeCheck, Copy, Download, Ellipsis, FolderInput, History, Lock, MessageSquare, Network, Share2, Sparkles, Trash2 } from "lucide-react";
import { api, ApiError, type Doc, type Project } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { DocEditorContent, Toolbar, useDocEditor } from "@/components/editor/Editor";
import { AIPanel } from "@/components/editor/AIPanel";
import { CommentsPanel, ContextPanel, HistoryPanel, ShareModal } from "@/components/editor/Panels";
import { Button, EmptyState, Modal, Select, Skeleton, cx } from "@/components/ui";
import { Aurora } from "@/components/Aurora";
import { TrustBadge, TrustTab } from "@/components/Trust";
import type { TrustStatus } from "@/lib/api";

type SaveState = "saved" | "unsaved" | "saving" | "conflict" | "error";
type Panel = "ai" | "comments" | "history" | "context" | "trust" | null;

export default function DocumentPage() {
  const { id } = useParams<{ id: string }>();
  const { ws } = useWorkspace();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    setDoc(null);
    api<Doc>(ws(`/documents/${id}`))
      .then(setDoc)
      .catch((e: ApiError) => setError(e.message));
  }, [id, ws, reloadKey]);

  if (error)
    return (
      <div className="mx-auto max-w-xl px-6 py-24">
        <EmptyState icon={<Lock size={20} />} title="Document unavailable" description={error} action={<Link href="/documents" className="inline-flex h-10 items-center gap-1.5 bg-white/[0.06] px-5 text-[14px] font-medium text-ink ring-1 ring-white/15 transition-colors hover:bg-white/[0.11]"><ArrowLeft size={14} strokeWidth={1.6} /> Back to documents</Link>} />
      </div>
    );
  if (!doc)
    return (
      <div className="flex h-full flex-col" aria-busy="true">
        <div className="flex h-[53px] items-center gap-3 border-b border-line px-5">
          <Skeleton className="h-3 w-24" />
          <Skeleton className="h-3 w-20" />
        </div>
        <div className="mx-auto w-full max-w-[44rem] space-y-4 px-6 pt-16 sm:pt-20">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="mb-12 h-14 w-2/3" />
          <Skeleton className="h-4" />
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-4/6" />
        </div>
      </div>
    );
  return <DocumentView key={`${doc.id}-${reloadKey}`} initial={doc} onReload={() => setReloadKey((k) => k + 1)} />;
}

function DocumentView({ initial, onReload }: { initial: Doc; onReload: () => void }) {
  const { ws } = useWorkspace();
  const router = useRouter();
  const canEdit = ["edit", "manage"].includes(initial.permission);
  const canComment = canEdit || initial.permission === "comment";
  const canManage = initial.permission === "manage";

  const [title, setTitle] = useState(initial.title === "Untitled" ? "" : initial.title);
  const [status, setStatus] = useState<SaveState>("saved");
  const [savedAt, setSavedAt] = useState(initial.updated_at);
  const [panel, setPanel] = useState<Panel>(null);
  const [trust, setTrust] = useState<TrustStatus | undefined>(initial.trust?.status);
  const [shareOpen, setShareOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [selectedText, setSelectedText] = useState("");
  const [projectId, setProjectId] = useState(initial.project_id);

  const version = useRef(initial.version);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflight = useRef<Promise<void> | null>(null);
  const dirty = useRef(false);
  const titleRef = useRef(title);
  titleRef.current = title;
  const editorRef = useRef<Editor | null>(null);

  const save = useCallback(async () => {
    if (inflight.current) await inflight.current;
    if (!dirty.current || !editorRef.current) return;
    dirty.current = false;
    setStatus("saving");
    const p = (async () => {
      try {
        const res = await api<{ version: number; updated_at: string }>(ws(`/documents/${initial.id}`), {
          method: "PATCH",
          body: { base_version: version.current, title: titleRef.current.trim() || "Untitled", content_json: editorRef.current!.getJSON() },
        });
        version.current = res.version;
        setSavedAt(res.updated_at);
        setStatus(dirty.current ? "unsaved" : "saved");
      } catch (e: any) {
        dirty.current = true;
        setStatus(e instanceof ApiError && e.status === 409 ? "conflict" : "error");
      }
    })();
    inflight.current = p;
    await p;
    inflight.current = null;
  }, [initial.id, ws]);

  const schedule = useCallback(() => {
    if (!canEdit) return;
    dirty.current = true;
    setStatus((s) => (s === "conflict" ? s : "unsaved"));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => save(), 900);
  }, [canEdit, save]);

  const editor = useDocEditor({ contentJson: initial.content_json, contentMd: initial.content_md, editable: canEdit, onChange: schedule });
  editorRef.current = editor;

  useEffect(() => {
    if (!editor) return;
    const onSel = () => {
      const { from, to } = editor.state.selection;
      setSelectedText(from === to ? "" : editor.state.doc.textBetween(from, to, " "));
    };
    editor.on("selectionUpdate", onSel);
    return () => {
      editor.off("selectionUpdate", onSel);
    };
  }, [editor]);

  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      if (timer.current) clearTimeout(timer.current);
      if (dirty.current) save(); // flush on navigation
    };
  }, [save]);

  const projects = useApi<Project[]>(ws("/projects"));
  const project = projects.data?.find((p) => p.id === projectId);

  const statusText: Record<SaveState, string> = {
    saved: `Saved ${timeAgo(savedAt)}`,
    unsaved: "Unsaved changes",
    saving: "Saving…",
    conflict: "Edited elsewhere",
    error: "Couldn't save — retrying on next edit",
  };

  const tabs: [Exclude<Panel, null>, string, React.ReactNode][] = [
    ["ai", "Assistant", <Sparkles key="a" size={15} />],
    ["comments", "Comments", <MessageSquare key="c" size={15} />],
    ["history", "History", <History key="h" size={15} />],
    ["context", "Related", <Network key="r" size={15} />],
    ["trust", "Trust", <BadgeCheck key="t" size={15} />],
  ];

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-[53px] items-center gap-2 border-b border-line bg-canvas/85 px-3 backdrop-blur-md sm:px-5">
          <Link
            href={project ? `/projects/${project.id}` : "/documents"}
            className="flex min-w-0 shrink items-center gap-1.5 px-2 py-1.5 font-mono text-[11px] uppercase tracking-[0.14em] text-muted transition-colors hover:bg-white/[0.04] hover:text-ink"
          >
            <ArrowLeft size={14} strokeWidth={1.6} className="shrink-0" /> <span className="truncate">{project?.name ?? "Documents"}</span>
          </Link>
          <span className="hidden h-3.5 w-px shrink-0 bg-line-strong sm:block" aria-hidden />
          <span
            className={cx(
              "hidden min-w-0 items-center gap-2 truncate font-mono text-[11px] uppercase tracking-[0.14em] sm:flex",
              status === "conflict" || status === "error" ? "text-danger" : "text-faint",
            )}
            aria-live="polite"
          >
            <span
              className={cx(
                "h-1.5 w-1.5 shrink-0 rounded-full",
                !canEdit ? "bg-line-strong" : status === "saved" ? "bg-accent/70" : status === "conflict" || status === "error" ? "bg-danger" : "animate-pulse bg-warn",
              )}
              aria-hidden
            />
            <span className="truncate">{canEdit ? statusText[status] : `View only · ${initial.permission}`}</span>
          </span>
          {initial.visibility === "private" && <Lock size={12} strokeWidth={1.6} className="hidden shrink-0 text-faint sm:block" aria-label="Private" />}
          <div className="ml-auto flex shrink-0 items-center gap-0.5 sm:gap-1">
            {tabs.map(([key, label, icon]) => (
              <button
                key={key}
                onClick={() => setPanel(panel === key ? null : key)}
                className={cx(
                  "hidden h-8 items-center gap-1.5 px-2.5 text-[13px] transition-colors md:flex lg:px-3",
                  panel === key ? "bg-white/[0.08] text-ink ring-1 ring-white/15" : "text-muted hover:bg-white/[0.04] hover:text-ink",
                )}
                aria-pressed={panel === key}
                title={label}
              >
                {icon}
                <span className={cx("hidden", panel ? "2xl:inline" : "lg:inline")}>{label}</span>
              </button>
            ))}
            <span className="mx-1.5 hidden h-4 w-px bg-line md:block" aria-hidden />
            <Button size="sm" variant="primary" onClick={() => setShareOpen(true)}>
              <Share2 size={13} strokeWidth={1.8} /> Share
            </Button>
            <div className="relative">
              <button
                onClick={() => setMenuOpen(!menuOpen)}
                className={cx("flex h-8 w-8 items-center justify-center text-muted transition-colors hover:bg-white/[0.04] hover:text-ink", menuOpen && "bg-white/[0.06] text-ink")}
                aria-label="More actions"
                aria-expanded={menuOpen}
              >
                <Ellipsis size={16} />
              </button>
              {menuOpen && (
                <div className="absolute right-0 top-full z-30 mt-2 w-52 bg-surface p-1 shadow-float ring-1 ring-line-strong" onMouseLeave={() => setMenuOpen(false)}>
                  <p className="px-3 pb-1.5 pt-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-faint">Document</p>
                  {canEdit && (
                    <MenuItem icon={<FolderInput size={14} />} onClick={() => (setMenuOpen(false), setMoveOpen(true))}>
                      Move to project
                    </MenuItem>
                  )}
                  <MenuItem
                    icon={<Copy size={14} />}
                    onClick={async () => {
                      const d = await api<Doc>(ws(`/documents/${initial.id}/duplicate`), { method: "POST" });
                      router.push(`/documents/${d.id}`);
                    }}
                  >
                    Duplicate
                  </MenuItem>
                  <MenuItem
                    icon={<Download size={14} />}
                    onClick={() => {
                      setMenuOpen(false);
                      window.location.href = `/api${ws(`/documents/${initial.id}/pdf`)}`;
                    }}
                  >
                    Download as PDF
                  </MenuItem>
                  {canManage && (
                    <MenuItem
                      danger
                      icon={<Trash2 size={14} />}
                      onClick={async () => {
                        if (!confirm("Delete this document?")) return;
                        dirty.current = false;
                        await api(ws(`/documents/${initial.id}`), { method: "DELETE" });
                        router.push("/documents");
                      }}
                    >
                      Delete
                    </MenuItem>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {status === "conflict" && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-warn/25 bg-warn-soft px-5 py-2.5 text-[13px] text-warn sm:px-6" role="alert">
            <span className="flex items-center gap-2.5">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
              Someone else changed this document. Your latest edits weren&apos;t saved.
            </span>
            <Button size="sm" onClick={onReload}>Load latest version</Button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {canEdit && editor && (
            <div className="sticky top-0 z-10 border-b border-line bg-canvas/85 px-3 py-1.5 backdrop-blur-md sm:px-6">
              <div className="mx-auto max-w-[44rem] overflow-x-auto [scrollbar-width:none]">
                <Toolbar editor={editor} />
              </div>
            </div>
          )}
          <article className="mx-auto max-w-[44rem] px-5 pb-40 pt-12 sm:px-6 sm:pt-20">
            <div className="mb-5 flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.14em] text-faint">
              <span className="truncate">{project?.name ?? "Document"}</span>
              <button onClick={() => setPanel("trust")} className="shrink-0 normal-case tracking-normal" aria-label="Trust and review">
                <TrustBadge status={trust} quiet />
              </button>
              <span className="h-px flex-1 bg-line" aria-hidden />
              <span className={cx("shrink-0 sm:hidden", (status === "conflict" || status === "error") && "text-danger")} aria-live="polite">
                {canEdit ? statusText[status] : "View only"}
              </span>
            </div>
            <textarea
              value={title}
              readOnly={!canEdit}
              onChange={(e) => {
                setTitle(e.target.value.replace(/\n/g, ""));
                schedule();
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  editor?.commands.focus("start");
                }
              }}
              rows={1}
              placeholder="Untitled"
              aria-label="Title"
              className="mb-8 w-full resize-none overflow-hidden bg-transparent pb-1 font-serif text-[2.4rem] leading-[1.08] text-ink outline-none placeholder:text-faint/50 [field-sizing:content] sm:mb-10 sm:text-[3.4rem]"
            />
            <DocEditorContent editor={editor} />
          </article>
        </div>
      </div>

      {panel && (
        <aside className="hidden w-[380px] shrink-0 flex-col border-l border-line bg-surface md:flex">
          <div className="relative overflow-hidden border-b border-line px-5 pb-4 pt-5">
            {panel === "ai" && <Aurora seed="doc-assistant" palette={3} className="!absolute inset-0 opacity-80" />}
            <div className="relative flex items-start justify-between gap-3">
              <div>
                <p className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-faint">
                  {String(tabs.findIndex((t) => t[0] === panel) + 1).padStart(2, "0")}
                </p>
                <h2 className="font-serif text-[1.65rem] leading-none">{tabs.find((t) => t[0] === panel)?.[1]}</h2>
              </div>
              <button
                onClick={() => setPanel(null)}
                className="px-2 py-1 font-mono text-[10.5px] uppercase tracking-[0.14em] text-faint transition-colors hover:bg-white/[0.06] hover:text-ink"
              >
                Close
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1">
            {panel === "ai" && <AIPanel editor={editor} docId={initial.id} canEdit={canEdit} />}
            {panel === "comments" && <CommentsPanel docId={initial.id} canComment={canComment} selectedText={selectedText} />}
            {panel === "history" && <HistoryPanel docId={initial.id} canEdit={canEdit} currentVersion={version.current} onRestored={onReload} />}
            {panel === "context" && <ContextPanel docId={initial.id} />}
            {panel === "trust" && <TrustTab docId={initial.id} canEdit={canEdit} onStatus={setTrust} />}
          </div>
        </aside>
      )}

      <ShareModal open={shareOpen} onClose={() => setShareOpen(false)} docId={initial.id} canManage={canManage} />
      <Modal open={moveOpen} onClose={() => setMoveOpen(false)} title="Move to project">
        <Select
          className="w-full"
          value={projectId ?? ""}
          onChange={async (e) => {
            const pid = e.target.value || null;
            await api(ws(`/documents/${initial.id}/move`), { method: "POST", body: { project_id: pid } });
            setProjectId(pid);
            setMoveOpen(false);
          }}
        >
          <option value="">No project</option>
          {projects.data?.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
      </Modal>
    </div>
  );
}

function MenuItem({ children, icon, onClick, danger }: { children: React.ReactNode; icon: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        "flex w-full items-center gap-2.5 px-3 py-2 text-[13px] transition-colors",
        danger ? "text-danger hover:bg-danger-soft" : "text-ink hover:bg-hover",
      )}
    >
      {icon}
      {children}
    </button>
  );
}
