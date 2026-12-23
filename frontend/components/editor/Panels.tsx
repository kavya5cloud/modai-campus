"use client";

import Link from "next/link";
import { useState } from "react";
import { BookOpen, Check, FileText, History, RotateCcw, Trash2 } from "lucide-react";
import { api, type User } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Badge, Button, ErrorNote, Input, Modal, Select, Skeleton, Textarea, cx } from "../ui";

// ------------------------------------------------------------------ comments

type Comment = { id: string; parent_id: string | null; body: string; anchor_text: string | null; resolved: boolean; created_at: string; author: User | null };

export function CommentsPanel({ docId, canComment, selectedText }: { docId: string; canComment: boolean; selectedText: string }) {
  const { ws, user } = useWorkspace();
  const { data, reload } = useApi<Comment[]>(ws(`/documents/${docId}/comments`));
  const [body, setBody] = useState("");
  const [showResolved, setShowResolved] = useState(false);
  const [reply, setReply] = useState<Record<string, string>>({});
  const base = ws(`/documents/${docId}/comments`);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!body.trim()) return;
    await api(base, { method: "POST", body: { body, anchor_text: selectedText || null } });
    setBody("");
    reload();
  }

  const roots = (data ?? []).filter((c) => !c.parent_id && (showResolved || !c.resolved));
  const replies = (id: string) => (data ?? []).filter((c) => c.parent_id === id);

  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-5">
        <label className="flex w-fit cursor-pointer select-none items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted hover:text-ink">
          <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--color-accent)]" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved
        </label>
        {!data && <Skeleton className="h-24" />}
        {data && roots.length === 0 && (
          <div className="mt-4 border-t border-line pt-10 text-center">
            <p className="font-serif text-[1.2rem] text-ink">No comments yet</p>
            <p className="mx-auto mt-2 max-w-[16rem] text-[13px] leading-relaxed text-faint">Select text and leave a comment to discuss it.</p>
          </div>
        )}
        {roots.map((c) => (
          <div key={c.id} className={cx("rounded-[3px] border border-line bg-canvas/60 p-4", c.resolved && "opacity-55")}>
            {c.anchor_text && <p className="mb-3 border-l border-accent/70 pl-2.5 text-xs leading-relaxed text-muted line-clamp-2">{c.anchor_text}</p>}
            {[c, ...replies(c.id)].map((m, i) => (
              <div key={m.id} className={cx("group/c", i > 0 ? "mt-3 border-t border-line pt-3" : "mb-1")}>
                <p className="flex items-baseline gap-2 text-xs">
                  <span className="font-medium text-ink">{m.author?.name ?? "Deleted user"}</span>
                  <span className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-faint">{timeAgo(m.created_at)}</span>
                  {m.author?.id === user.id && (
                    <button
                      className="ml-auto self-center text-faint opacity-60 transition hover:text-danger group-hover/c:opacity-100"
                      aria-label="Delete comment"
                      onClick={async () => {
                        await api(`${base}/${m.id}`, { method: "DELETE" });
                        reload();
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  )}
                </p>
                <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink/90">{m.body}</p>
              </div>
            ))}
            {canComment && (
              <div className="mt-3 flex gap-1.5 border-t border-line pt-3">
                <Input
                  className="h-7 px-2.5 text-xs"
                  placeholder="Reply…"
                  value={reply[c.id] ?? ""}
                  onChange={(e) => setReply({ ...reply, [c.id]: e.target.value })}
                  onKeyDown={async (e) => {
                    if (e.key === "Enter" && reply[c.id]?.trim()) {
                      await api(base, { method: "POST", body: { body: reply[c.id], parent_id: c.id } });
                      setReply({ ...reply, [c.id]: "" });
                      reload();
                    }
                  }}
                />
                <Button
                  size="sm"
                  variant="ghost"
                  title={c.resolved ? "Reopen" : "Resolve"}
                  onClick={async () => {
                    await api(`${base}/${c.id}`, { method: "PATCH", body: { resolved: !c.resolved } });
                    reload();
                  }}
                >
                  <Check size={13} /> {c.resolved ? "Reopen" : "Resolve"}
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>
      {canComment && (
        <form onSubmit={add} className="border-t border-line p-4">
          {selectedText && <p className="mb-2 truncate border-l border-accent/70 pl-2.5 text-[11.5px] text-muted">On: “{selectedText.slice(0, 80)}”</p>}
          <Textarea rows={2} className="resize-none" placeholder="Add a comment…" value={body} onChange={(e) => setBody(e.target.value)} />
          <div className="mt-2.5 flex justify-end">
            <Button size="sm" variant="primary" disabled={!body.trim()}>Comment</Button>
          </div>
        </form>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ history

type Version = { id: string; version: number; title: string; label: string | null; created_at: string; content_md?: string };

export function HistoryPanel({ docId, canEdit, currentVersion, onRestored }: { docId: string; canEdit: boolean; currentVersion: number; onRestored: () => void }) {
  const { ws } = useWorkspace();
  const { data, reload } = useApi<Version[]>(ws(`/documents/${docId}/versions`));
  const [preview, setPreview] = useState<Version | null>(null);
  const [label, setLabel] = useState("");

  return (
    <div className="h-full space-y-5 overflow-y-auto px-5 py-5">
      {canEdit && (
        <form
          className="flex gap-1.5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!label.trim()) return;
            await api(ws(`/documents/${docId}/versions`), { method: "POST", body: { label } });
            setLabel("");
            reload();
          }}
        >
          <Input className="h-8 px-3 text-xs" placeholder="Name the current version…" value={label} onChange={(e) => setLabel(e.target.value)} />
          <Button size="sm" className="h-8 shrink-0">Save</Button>
        </form>
      )}
      {!data && <Skeleton className="h-24" />}
      <ol className="border-t border-line">
        {data?.map((v) => (
          <li key={v.id} className="border-b border-line">
            <button
              className="group flex w-full items-center gap-3 px-1 py-3 text-left transition-colors hover:bg-white/[0.03]"
              onClick={async () => setPreview(await api<Version>(ws(`/documents/${docId}/versions/${v.id}`)))}
            >
              <span className="w-7 shrink-0 font-mono text-[10.5px] tabular-nums tracking-[0.1em] text-faint">v{v.version}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-ink">{v.label || `Version ${v.version}`}</span>
                <span className="mt-0.5 block font-mono text-[10.5px] uppercase tracking-[0.12em] text-faint">{timeAgo(v.created_at)}</span>
              </span>
              <History size={13} strokeWidth={1.6} className="shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
              {v.version === currentVersion && <Badge tone="accent">Current</Badge>}
            </button>
          </li>
        ))}
      </ol>
      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview ? preview.label || `Version ${preview.version}` : ""} width="max-w-3xl">
        {preview && (
          <>
            <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap rounded-[3px] border border-line bg-canvas p-5 font-sans text-sm leading-relaxed text-ink/90">{preview.content_md || "(empty)"}</pre>
            {canEdit && preview.version !== currentVersion && (
              <div className="mt-4 flex justify-end">
                <Button
                  variant="primary"
                  onClick={async () => {
                    await api(ws(`/documents/${docId}/versions/${preview.id}/restore`), { method: "POST" });
                    setPreview(null);
                    onRestored();
                  }}
                >
                  <RotateCcw size={14} /> Restore this version
                </Button>
              </div>
            )}
          </>
        )}
      </Modal>
    </div>
  );
}

// ------------------------------------------------------------------ related knowledge

type Related = { source_id: string; document_id: string | null; kind: string; title: string; similarity: number };

export function ContextPanel({ docId }: { docId: string }) {
  const { ws } = useWorkspace();
  const related = useApi<Related[]>(ws(`/documents/${docId}/related`));
  const gaps = useApi<{ gaps: string[] }>(ws(`/documents/${docId}/gaps`));
  return (
    <div className="h-full space-y-8 overflow-y-auto px-5 py-5">
      <section>
        <p className="mb-3 eyebrow">Related knowledge</p>
        {!related.data && <Skeleton className="h-16" />}
        {related.data?.length === 0 && <p className="border-t border-line pt-3 text-sm text-faint">Nothing closely related yet.</p>}
        <ul className="border-t border-line empty:hidden">
          {related.data?.map((r) => (
            <li key={r.source_id}>
              <Link
                href={r.document_id ? `/documents/${r.document_id}` : `/knowledge/${r.source_id}`}
                className="group flex items-center gap-2.5 border-b border-line px-1 py-2.5 text-sm transition-colors hover:bg-white/[0.03]"
              >
                {r.kind === "file" ? <BookOpen size={14} strokeWidth={1.6} className="shrink-0 text-faint" /> : <FileText size={14} strokeWidth={1.6} className="shrink-0 text-faint" />}
                <span className="flex-1 truncate text-ink/90 group-hover:text-ink">{r.title}</span>
                <span className="font-mono text-[10.5px] tabular-nums tracking-[0.08em] text-faint">{Math.round(r.similarity * 100)}%</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <p className="mb-3 eyebrow">Missing information</p>
        {!gaps.data && <Skeleton className="h-12" />}
        {gaps.data?.gaps.length === 0 && <p className="border-t border-line pt-3 text-sm text-faint">No structural gaps found.</p>}
        <ul className="border-t border-line empty:hidden">
          {gaps.data?.gaps.map((g) => (
            <li key={g} className="flex gap-3 border-b border-line px-1 py-3 text-sm leading-relaxed text-muted">
              <span className="mt-[0.6rem] h-1 w-1 shrink-0 rounded-full bg-warn" />
              {g}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ sharing

type Shares = { visibility: "workspace" | "private"; shares: { id: string; permission: string; user: User }[] };

export function ShareModal({ open, onClose, docId, canManage }: { open: boolean; onClose: () => void; docId: string; canManage: boolean }) {
  const { ws, workspace } = useWorkspace();
  const { data, reload } = useApi<Shares>(open ? ws(`/documents/${docId}/shares`) : null);
  const [email, setEmail] = useState("");
  const [perm, setPerm] = useState("edit");
  const [error, setError] = useState("");

  return (
    <Modal open={open} onClose={onClose} title="Share document">
      {!data && <Skeleton className="h-24" />}
      {data && (
        <div className="space-y-5">
          <div>
            <p className="mb-2 eyebrow">General access</p>
            <Select
              disabled={!canManage}
              value={data.visibility}
              onChange={async (e) => {
                await api(ws(`/documents/${docId}/visibility`), { method: "PUT", body: { visibility: e.target.value } });
                reload();
              }}
              className="w-full"
            >
              <option value="workspace">Everyone in {workspace.name}</option>
              <option value="private">Only you and people added below</option>
            </Select>
          </div>
          {canManage && (
            <form
              className="flex flex-wrap gap-2 sm:flex-nowrap"
              onSubmit={async (e) => {
                e.preventDefault();
                setError("");
                try {
                  await api(ws(`/documents/${docId}/shares`), { method: "POST", body: { email, permission: perm } });
                  setEmail("");
                  reload();
                } catch (err: any) {
                  setError(err.message);
                }
              }}
            >
              <Input type="email" required placeholder="Member email" className="min-w-0 basis-full sm:basis-auto" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Select value={perm} onChange={(e) => setPerm(e.target.value)} className="min-w-0 flex-1 sm:flex-none">
                <option value="view">Can view</option>
                <option value="comment">Can comment</option>
                <option value="edit">Can edit</option>
              </Select>
              <Button variant="primary">Add</Button>
            </form>
          )}
          <ErrorNote>{error}</ErrorNote>
          <ul className="divide-y divide-line border-t border-line empty:hidden">
            {data.shares.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-xs font-semibold text-ink ring-1 ring-white/10">{s.user.name[0]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{s.user.name}</span>
                  <span className="block truncate text-xs text-faint">{s.user.email}</span>
                </span>
                <Badge>{s.permission}</Badge>
                {canManage && (
                  <button
                    className="rounded-[3px] p-1 text-faint transition-colors hover:bg-danger-soft hover:text-danger"
                    aria-label={`Remove ${s.user.name}`}
                    onClick={async () => {
                      await api(ws(`/documents/${docId}/shares/${s.id}`), { method: "DELETE" });
                      reload();
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
