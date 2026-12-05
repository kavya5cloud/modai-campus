"use client";

import { useRef, useState } from "react";
import type { Editor } from "@tiptap/react";
import { ArrowUp, Check, Copy, CornerDownLeft, ListChecks, Replace, Sparkles, Wand2 } from "lucide-react";
import { api, stream, type Citation } from "@/lib/api";
import { useWorkspace } from "@/lib/workspace";
import { Markdown, SourceList } from "../Markdown";
import { Button, ErrorNote, Spinner, Textarea } from "../ui";

const SELECTION_ACTIONS: [string, string][] = [
  ["improve", "Improve writing"],
  ["shorten", "Make shorter"],
  ["expand", "Make longer"],
  ["grammar", "Fix grammar"],
  ["professional", "More professional"],
  ["simplify", "Simplify"],
  ["action_items", "Extract action items"],
];

type Result = { title: string; text: string; citations: Citation[]; kind: "write" | "doc" | "ask" };

export function AIPanel({ editor, docId, canEdit }: { editor: Editor | null; docId: string; canEdit: boolean }) {
  const { ws } = useWorkspace();
  const [result, setResult] = useState<Result | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [question, setQuestion] = useState("");
  const [instruction, setInstruction] = useState("");
  const convRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const selection = () => {
    if (!editor) return { text: "", from: 0, to: 0 };
    const { from, to } = editor.state.selection;
    return { text: editor.state.doc.textBetween(from, to, "\n\n"), from, to };
  };

  async function run(path: string, body: any, title: string, kind: Result["kind"]) {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setBusy(true);
    setError("");
    setResult({ title, text: "", citations: [], kind });
    try {
      await stream(
        path,
        body,
        (e) => {
          if (e.type === "sources") setResult((r) => r && { ...r, citations: e.citations });
          if (e.type === "delta") setResult((r) => r && { ...r, text: r.text + e.text });
          if (e.type === "error") setError(e.message);
        },
        ctrl.signal,
      );
    } catch (e: any) {
      if (e.name !== "AbortError") setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  function writeAction(action: string, label: string) {
    const sel = selection();
    const text = sel.text || (action === "continue" ? editor?.getText().slice(-3000) ?? "" : "");
    if (!text.trim()) return setError("Select some text in the document first.");
    run(ws("/assistant/actions"), { action: "write", write_action: action, text, instruction, document_ids: [docId] }, label, "write");
  }

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q) return;
    setQuestion("");
    if (!convRef.current) {
      const conv = await api<{ id: string }>(ws("/assistant/conversations"), { method: "POST", body: {} });
      convRef.current = conv.id;
    }
    run(ws(`/assistant/conversations/${convRef.current}/messages`), { content: q, scope: { document_ids: [docId] } }, q, "ask");
  }

  function apply(mode: "replace" | "insert") {
    if (!editor || !result?.text) return;
    const clean = result.text.replace(/^_No language model[^\n]*\n\n/, "");
    const { from, to } = editor.state.selection;
    if (mode === "replace" && from !== to) editor.chain().focus().insertContentAt({ from, to }, clean, { contentType: "markdown" }).run();
    else editor.chain().focus().insertContentAt(to, clean, { contentType: "markdown" }).run();
  }

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-4 overflow-y-auto p-4">
        <section>
          <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-faint">This document</p>
          <div className="flex flex-wrap gap-1.5">
            <Chip onClick={() => run(ws("/assistant/actions"), { action: "summarize", document_ids: [docId], style: "concise" }, "Summary", "doc")}>
              <Sparkles size={13} /> Summarize
            </Chip>
            <Chip onClick={() => run(ws("/assistant/actions"), { action: "gaps", document_ids: [docId] }, "What's missing", "doc")}>
              <ListChecks size={13} /> Find gaps
            </Chip>
            {canEdit && (
              <Chip onClick={() => writeAction("continue", "Continue writing")}>
                <Wand2 size={13} /> Continue writing
              </Chip>
            )}
          </div>
        </section>

        {canEdit && (
          <section>
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-faint">Selected text</p>
            <div className="flex flex-wrap gap-1.5">
              {SELECTION_ACTIONS.map(([k, label]) => (
                <Chip key={k} onClick={() => writeAction(k, label)}>
                  {label}
                </Chip>
              ))}
            </div>
            <Textarea
              rows={2}
              className="mt-2 text-xs"
              placeholder="Optional instruction, e.g. “for an executive audience”"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />
          </section>
        )}

        <ErrorNote>{error}</ErrorNote>

        {result && (
          <section className="rounded-xl border border-line bg-canvas p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <p className="truncate text-xs font-medium text-muted">{result.title}</p>
              {busy && <Spinner className="h-3.5 w-3.5" />}
            </div>
            {result.text ? <Markdown text={result.text} citations={result.citations} streaming={busy} /> : busy && <p className="text-sm text-faint">Thinking…</p>}
            <SourceList citations={result.kind === "ask" ? result.citations : []} />
            {!busy && result.text && (
              <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
                {canEdit && result.kind === "write" && (
                  <Button size="sm" variant="primary" onClick={() => apply("replace")}>
                    <Replace size={13} /> Replace selection
                  </Button>
                )}
                {canEdit && (
                  <Button size="sm" onClick={() => apply("insert")}>
                    <CornerDownLeft size={13} /> Insert
                  </Button>
                )}
                <CopyButton text={result.text} />
              </div>
            )}
          </section>
        )}
      </div>

      <form onSubmit={ask} className="mt-auto border-t border-line p-3">
        <div className="flex items-end gap-2 rounded-xl border border-line bg-surface p-2 focus-within:border-accent">
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                (e.currentTarget.form as HTMLFormElement).requestSubmit();
              }
            }}
            rows={1}
            placeholder="Ask about this document…"
            className="max-h-32 flex-1 resize-none bg-transparent px-1 text-sm outline-none placeholder:text-faint"
            aria-label="Ask about this document"
          />
          <button className="rounded-lg bg-accent p-1.5 text-white disabled:opacity-40" disabled={!question.trim() || busy} aria-label="Send">
            <ArrowUp size={14} />
          </button>
        </div>
      </form>
    </div>
  );
}

function Chip({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2 py-1 text-xs text-muted hover:border-accent hover:text-accent"
    >
      {children}
    </button>
  );
}

export function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      size="sm"
      variant="ghost"
      onClick={() => {
        navigator.clipboard.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check size={13} /> : <Copy size={13} />} {done ? "Copied" : "Copy"}
    </Button>
  );
}
