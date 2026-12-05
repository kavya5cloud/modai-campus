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
      <div className="flex-1 space-y-3 overflow-y-auto p-4">
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={showResolved} onChange={(e) => setShowResolved(e.target.checked)} /> Show resolved
        </label>
        {data && roots.length === 0 && <p className="py-8 text-center text-sm text-faint">No comments yet. Select text and leave a comment to discuss it.</p>}
        {roots.map((c) => (
          <div key={c.id} className={cx("rounded-xl border border-line bg-surface p-3", c.resolved && "opacity-60")}>
            {c.anchor_text && <p className="mb-2 border-l-2 border-accent pl-2 text-xs italic text-muted line-clamp-2">{c.anchor_text}</p>}
            {[c, ...replies(c.id)].map((m) => (
              <div key={m.id} className="mb-2">
                <p className="text-xs">
                  <span className="font-medium">{m.author?.name ?? "Deleted user"}</span> <span className="text-faint">{timeAgo(m.created_at)}</span>
                  {m.author?.id === user.id && (
                    <button
                      className="float-right text-faint hover:text-danger"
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
                <p className="mt-0.5 whitespace-pre-wrap text-sm">{m.body}</p>
              </div>
            ))}
            {canComment && (
              <div className="mt-2 flex gap-1.5">
                <Input
                  className="h-7 text-xs"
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
        <form onSubmit={add} className="border-t border-line p-3">
          {selectedText && <p className="mb-1.5 truncate text-[11px] text-muted">On: “{selectedText.slice(0, 80)}”</p>}
          <Textarea rows={2} placeholder="Add a comment…" value={body} onChange={(e) => setBody(e.target.value)} />
          <Button size="sm" variant="primary" className="mt-2" disabled={!body.trim()}>Comment</Button>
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
    <div className="space-y-3 overflow-y-auto p-4">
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
          <Input className="h-8 text-xs" placeholder="Name the current version…" value={label} onChange={(e) => setLabel(e.target.value)} />
          <Button size="sm">Save</Button>
        </form>
      )}
      {!data && <Skeleton className="h-24" />}
      <ol className="space-y-1">
        {data?.map((v) => (
          <li key={v.id}>
            <button
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-subtle"
              onClick={async () => setPreview(await api<Version>(ws(`/documents/${docId}/versions/${v.id}`)))}
            >
              <History size={14} className="text-faint" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{v.label || `Version ${v.version}`}</span>
                <span className="block text-xs text-faint">{timeAgo(v.created_at)}</span>
              </span>
              {v.version === currentVersion && <Badge tone="accent">Current</Badge>}
            </button>
          </li>
        ))}
      </ol>
      <Modal open={!!preview} onClose={() => setPreview(null)} title={preview ? preview.label || `Version ${preview.version}` : ""} width="max-w-3xl">
        {preview && (
          <>
            <pre className="max-h-[55vh] overflow-auto whitespace-pre-wrap rounded-lg bg-subtle p-4 font-sans text-sm">{preview.content_md || "(empty)"}</pre>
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
    <div className="space-y-6 overflow-y-auto p-4">
      <section>
        <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-faint">Related knowledge</p>
        {related.data?.length === 0 && <p className="text-sm text-faint">Nothing closely related yet.</p>}
        <ul className="space-y-1">
          {related.data?.map((r) => (
            <li key={r.source_id}>
              <Link
                href={r.document_id ? `/documents/${r.document_id}` : `/knowledge/${r.source_id}`}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-subtle"
              >
                {r.kind === "file" ? <BookOpen size={14} className="text-faint" /> : <FileText size={14} className="text-faint" />}
                <span className="flex-1 truncate">{r.title}</span>
                <span className="text-[11px] tabular-nums text-faint">{Math.round(r.similarity * 100)}%</span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
      <section>
        <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-faint">Missing information</p>
        {gaps.data?.gaps.length === 0 && <p className="text-sm text-faint">No structural gaps found.</p>}
        <ul className="space-y-1.5">
          {gaps.data?.gaps.map((g) => (
            <li key={g} className="flex gap-2 text-sm text-muted">
              <span className="mt-2 h-1 w-1 shrink-0 rounded-full bg-warn" />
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
      {data && (
        <div className="space-y-5">
          <div>
            <p className="mb-1.5 text-xs font-medium text-muted">General access</p>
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
              className="flex gap-2"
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
              <Input type="email" required placeholder="Member email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <Select value={perm} onChange={(e) => setPerm(e.target.value)}>
                <option value="view">Can view</option>
                <option value="comment">Can comment</option>
                <option value="edit">Can edit</option>
              </Select>
              <Button variant="primary">Add</Button>
            </form>
          )}
          <ErrorNote>{error}</ErrorNote>
          <ul className="divide-y divide-line">
            {data.shares.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-2">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-subtle text-xs font-semibold">{s.user.name[0]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{s.user.name}</span>
                  <span className="block truncate text-xs text-faint">{s.user.email}</span>
                </span>
                <Badge>{s.permission}</Badge>
                {canManage && (
                  <button
                    className="text-faint hover:text-danger"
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
