"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { ArrowLeft, Copy, Ellipsis, FolderInput, History, Lock, MessageSquare, Network, Share2, Sparkles, Trash2 } from "lucide-react";
import { api, ApiError, type Doc, type Project } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { DocEditorContent, Toolbar, useDocEditor } from "@/components/editor/Editor";
import { AIPanel } from "@/components/editor/AIPanel";
import { CommentsPanel, ContextPanel, HistoryPanel, ShareModal } from "@/components/editor/Panels";
import { Button, EmptyState, Modal, Select, Skeleton, cx } from "@/components/ui";

type SaveState = "saved" | "unsaved" | "saving" | "conflict" | "error";
type Panel = "ai" | "comments" | "history" | "context" | null;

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
      <div className="mx-auto max-w-xl px-6 py-20">
        <EmptyState icon={<Lock size={20} />} title="Document unavailable" description={error} action={<Link href="/documents" className="text-sm text-accent">Back to documents</Link>} />
      </div>
    );
  if (!doc)
    return (
      <div className="mx-auto max-w-3xl space-y-4 px-6 py-16">
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-4" />
        <Skeleton className="h-4 w-5/6" />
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
  ];

  return (
    <div className="flex h-full">
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-line bg-canvas/85 px-5 py-2.5 backdrop-blur-md">
          <Link href={project ? `/projects/${project.id}` : "/documents"} className="flex items-center gap-1 rounded-md px-2.5 py-1 font-mono text-[11.5px] uppercase tracking-[0.12em] text-muted transition hover:text-ink">
            <ArrowLeft size={15} /> {project?.name ?? "Documents"}
          </Link>
          <span className={cx("ml-2 font-mono text-[11px] uppercase tracking-[0.12em]", status === "conflict" || status === "error" ? "text-danger" : "text-faint")} aria-live="polite">
            {canEdit ? statusText[status] : `View only · ${initial.permission}`}
          </span>
          {initial.visibility === "private" && <Lock size={13} className="text-faint" aria-label="Private" />}
          <div className="ml-auto flex items-center gap-1">
            {tabs.map(([key, label, icon]) => (
              <button
                key={key}
                onClick={() => setPanel(panel === key ? null : key)}
                className={cx("flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] transition", panel === key ? "bg-ink text-on-ink" : "text-muted hover:bg-hover hover:text-ink")}
                aria-pressed={panel === key}
              >
                {icon}
                <span className="hidden lg:inline">{label}</span>
              </button>
            ))}
            <Button size="sm" className="ml-1" onClick={() => setShareOpen(true)}>
              <Share2 size={13} /> Share
            </Button>
            <div className="relative">
              <button onClick={() => setMenuOpen(!menuOpen)} className="rounded-md p-1.5 text-muted hover:bg-hover" aria-label="More actions">
                <Ellipsis size={16} />
              </button>
              {menuOpen && (
                <div className="absolute right-0 top-full z-30 mt-1.5 w-48 rounded-xl bg-surface p-1.5 shadow-float ring-1 ring-black/10" onMouseLeave={() => setMenuOpen(false)}>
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
          <div className="flex items-center justify-between gap-3 border-b border-warn/30 bg-warn-soft px-6 py-2 text-sm text-warn">
            Someone else changed this document. Your latest edits weren't saved.
            <Button size="sm" onClick={onReload}>Load latest version</Button>
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {canEdit && editor && (
            <div className="sticky top-0 z-10 border-b border-line bg-canvas/85 px-6 py-1.5 backdrop-blur-md">
              <div className="mx-auto max-w-3xl">
                <Toolbar editor={editor} />
              </div>
            </div>
          )}
          <article className="mx-auto max-w-[44rem] px-6 pb-40 pt-16">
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
              className="mb-10 w-full resize-none overflow-hidden bg-transparent font-serif text-[3.4rem] leading-[1.12] pb-1 outline-none placeholder:text-line-strong [field-sizing:content]"
            />
            <DocEditorContent editor={editor} />
          </article>
        </div>
      </div>

      {panel && (
        <aside className="hidden w-[380px] shrink-0 flex-col border-l border-line bg-surface md:flex">
          <div className="flex items-center justify-between px-5 pb-2 pt-4">
            <h2 className="font-serif text-[1.55rem] leading-none">{tabs.find((t) => t[0] === panel)?.[1]}</h2>
            <button onClick={() => setPanel(null)} className="text-xs text-faint hover:text-ink">Close</button>
          </div>
          <div className="min-h-0 flex-1">
            {panel === "ai" && <AIPanel editor={editor} docId={initial.id} canEdit={canEdit} />}
            {panel === "comments" && <CommentsPanel docId={initial.id} canComment={canComment} selectedText={selectedText} />}
            {panel === "history" && <HistoryPanel docId={initial.id} canEdit={canEdit} currentVersion={version.current} onRestored={onReload} />}
            {panel === "context" && <ContextPanel docId={initial.id} />}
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
    <button onClick={onClick} className={cx("flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[13px] hover:bg-subtle", danger ? "text-danger" : "text-ink")}>
      {icon}
      {children}
    </button>
  );
}
