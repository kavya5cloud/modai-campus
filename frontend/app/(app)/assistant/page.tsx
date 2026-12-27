"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, ArrowUpRight, Download, FilePlus2, FileSearch, GitCompareArrows, MessageSquarePlus, PenLine, ReceiptText, ScrollText, Sparkles, Table2, Trash2, X } from "lucide-react";
import { api, stream, type Citation, type Collection, type Step } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Markdown, SourceList } from "@/components/Markdown";
import { CopyButton } from "@/components/editor/AIPanel";
import { BrainSteps, whereText, type Where } from "@/components/BrainSteps";
import { DocPicker } from "@/components/DocPicker";
import { Badge, Button, ErrorNote, Input, Label, Modal, Select, Skeleton, Spinner, Textarea, cx } from "@/components/ui";

type Msg = { id?: string; role: "user" | "assistant"; content: string; citations: Citation[]; streaming?: boolean; steps?: Step[]; provider?: string | null };
type Conv = { id: string; title: string; updated_at: string };
type Agent = { key: string; name: string; description: string; scope: string; default: boolean };

export default function AssistantPage() {
  return (
    <Suspense>
      <Assistant />
    </Suspense>
  );
}

const SUGGESTIONS = [
  "What changed this week, and what needs a decision?",
  "Who owes us money, and what did we agree with them?",
  "Where do our documents disagree with each other?",
  "Write a PDF report on our recent work",
  "Create an invoice for Acme Corp: 10 hours of design at $50 an hour, due in 15 days",
];

function Assistant() {
  const { ws, canEdit } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const convs = useApi<Conv[]>(ws("/assistant/conversations"));
  const collections = useApi<Collection[]>(ws("/knowledge/collections"));
  const agents = useApi<Agent[]>(ws("/assistant/agents"));
  const where = useApi<Where>(ws("/assistant/where"));
  const [agentKey, setAgentKey] = useState<string>("");
  const agent = agents.data?.find((a) => a.key === agentKey) ?? agents.data?.find((a) => a.default) ?? agents.data?.[0];
  const [convId, setConvId] = useState<string | null>(params.get("c"));
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [scopeDocs, setScopeDocs] = useState<string[]>([]);
  const [scopeCol, setScopeCol] = useState("");
  const [scopeSource] = useState(params.get("source"));
  const [scopeOpen, setScopeOpen] = useState(false);
  const [tool, setTool] = useState<null | "report" | "draft" | "compare" | "extract">(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const autoSent = useRef(false);

  useEffect(() => {
    if (!convId) return setMessages([]);
    if (busy) return;
    api<{ messages: Msg[] }>(ws(`/assistant/conversations/${convId}`))
      .then((c) => setMessages(c.messages))
      .catch(() => setConvId(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [convId, ws]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages]);

  const send = useCallback(
    async (text: string) => {
      const content = text.trim();
      if (!content || busy) return;
      setInput("");
      setError("");
      setBusy(true);
      let id = convId;
      try {
        if (!id) {
          const c = await api<Conv>(ws("/assistant/conversations"), { method: "POST", body: {} });
          id = c.id;
          setConvId(id);
          router.replace(`/assistant?c=${id}`);
        }
        setMessages((m) => [...m, { role: "user", content, citations: [] }, { role: "assistant", content: "", citations: [], streaming: true }]);
        const patchLast = (f: (m: Msg) => Msg) => setMessages((ms) => [...ms.slice(0, -1), f(ms[ms.length - 1])]);
        await stream(
          ws(`/assistant/conversations/${id}/messages`),
          {
            content,
            agent: agent?.key,
            scope: { document_ids: scopeDocs, collection_ids: scopeCol ? [scopeCol] : [], source_ids: scopeSource ? [scopeSource] : [] },
          },
          (e) => {
            if (e.type === "sources") patchLast((m) => ({ ...m, citations: e.citations, provider: e.provider }));
            if (e.type === "step") patchLast((m) => ({ ...m, steps: m.steps?.some((s) => s.id === e.id) ? m.steps.map((s) => (s.id === e.id ? e : s)) : [...(m.steps ?? []), e] }));
            if (e.type === "delta") patchLast((m) => ({ ...m, content: m.content + e.text }));
            if (e.type === "done") patchLast((m) => ({ ...m, id: e.message_id, streaming: false }));
          },
        );
        convs.reload();
      } catch (e: any) {
        setError(e.message);
        setMessages((ms) => ms.map((m) => ({ ...m, streaming: false })));
      } finally {
        setBusy(false);
      }
    },
    [agent?.key, busy, convId, convs, router, scopeCol, scopeDocs, scopeSource, ws],
  );

  useEffect(() => {
    const q = params.get("q");
    // Wait until we know which assistants there are, so the question goes to the right one.
    if (q && !autoSent.current && (agents.data || agents.error)) {
      autoSent.current = true;
      send(q);
    }
  }, [params, send, agents.data, agents.error]);

  const newChat = () => {
    setConvId(null);
    setMessages([]);
    router.replace("/assistant");
  };

  const scopeCount = scopeDocs.length + (scopeCol ? 1 : 0) + (scopeSource ? 1 : 0);

  return (
    <div className="flex h-full">
      <aside className="bg-canvas/45 hidden w-64 shrink-0 flex-col border-r border-line lg:flex">
        <div className="border-b border-line p-4">
          <Button className="w-full" onClick={newChat}>
            <MessageSquarePlus size={15} strokeWidth={1.6} /> New conversation
          </Button>
        </div>
        <p className="meta px-5 pb-2 pt-6">Conversations</p>
        <ul className="flex-1 overflow-y-auto px-2 pb-4">
          {convs.loading && !convs.data &&
            [0, 1, 2].map((k) => (
              <li key={k} className="px-3 py-2.5">
                <Skeleton className="h-3.5 w-4/5" />
                <Skeleton className="mt-2 h-2.5 w-12" />
              </li>
            ))}
          {convs.data?.length === 0 && <li className="px-3 py-2 text-[13px] leading-relaxed text-faint">Your conversations will be listed here.</li>}
          {convs.data?.map((c) => (
            <li key={c.id} className="group relative">
              <button
                onClick={() => {
                  setConvId(c.id);
                  router.replace(`/assistant?c=${c.id}`);
                }}
                className={cx(
                  "relative w-full px-3 py-2.5 text-left transition-colors",
                  convId === c.id ? "bg-white/[0.05] text-ink" : "text-muted hover:bg-white/[0.03] hover:text-ink",
                )}
              >
                {convId === c.id && <span aria-hidden className="absolute inset-y-2.5 left-0 w-[2px] bg-ink" />}
                <span className="block truncate pr-5 text-[13.5px]">{c.title}</span>
                <span className="mt-0.5 block font-mono text-[10.5px] uppercase tracking-[0.12em] text-faint">{timeAgo(c.updated_at)}</span>
              </button>
              <button
                aria-label="Delete conversation"
                className="absolute right-2.5 top-3 hidden text-faint hover:text-danger focus-visible:block group-hover:block"
                onClick={async () => {
                  await api(ws(`/assistant/conversations/${c.id}`), { method: "DELETE" });
                  if (convId === c.id) newChat();
                  convs.reload();
                }}
              >
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-6 py-10">
            {messages.length === 0 ? (
              <div className="pt-[3vh]">
                <h1 className="site-enter text-balance text-center font-serif text-[clamp(38px,5vw,72px)] leading-[0.98] !tracking-[-0.055em]">{!agent || agent.key === "brain" ? "Ask your whole company" : agent.key === "workspace" ? "What can I help you find?" : agent.name}</h1>
                <p className="site-lede text-center">
                  {agent?.description ?? "I answer from your workspace's documents and files, and cite where each answer comes from."}
                </p>
                {!!agents.data && agents.data.length > 1 && (
                  <div className="mt-9 flex flex-wrap justify-center gap-1.5" role="group" aria-label="Choose an assistant">
                    {agents.data.map((a) => (
                      <button
                        key={a.key}
                        onClick={() => setAgentKey(a.key)}
                        title={a.description}
                        aria-pressed={agent?.key === a.key}
                        className={cx(
                          "h-8 px-3 text-[12.5px] transition-colors",
                          agent?.key === a.key ? "bg-ink text-on-ink" : "bg-white/[0.03] text-muted ring-1 ring-line-strong hover:bg-white/[0.06] hover:text-ink",
                        )}
                      >
                        {a.name}
                      </button>
                    ))}
                  </div>
                )}
                <p className="meta mb-3 mt-12">Try asking</p>
                <ul className="border-t border-line">
                  {SUGGESTIONS.map((s, idx) => (
                    <li key={s}>
                      <button
                        onClick={() => send(s)}
                        className="group grid w-full grid-cols-[2.25rem_minmax(0,1fr)_auto] items-baseline gap-x-3 border-b border-line py-4 text-left transition-colors hover:bg-white/[0.02]"
                      >
                        <span className="font-mono text-[11px] tracking-[0.14em] text-faint">{String(idx + 1).padStart(2, "0")}</span>
                        <span className="text-[15px] text-muted transition-colors group-hover:text-ink">{s}</span>
                        <ArrowUpRight size={15} strokeWidth={1.4} className="self-center text-faint transition-colors group-hover:text-ink" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="space-y-10">
                {messages.map((m, i) => (
                  <div key={m.id ?? i}>
                    {m.role === "user" ? (
                      <div className="flex flex-col items-end">
                        <span className="meta !text-white/75 mb-2">You</span>
                        <p className="max-w-[85%] whitespace-pre-wrap bg-white/[0.05] px-4 py-3 text-[15px] leading-relaxed ring-1 ring-line">{m.content}</p>
                      </div>
                    ) : (
                      <div className="flex gap-4">
                        <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center bg-accent-soft text-accent ring-1 ring-accent/20">
                          <Sparkles size={13} strokeWidth={1.6} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <span className="meta !text-white/75 mb-2 block">modAI</span>
                          <BrainSteps steps={m.steps ?? []} working={m.streaming} />
                          {m.content ? (
                            <Markdown text={m.content} citations={m.citations} streaming={m.streaming} />
                          ) : m.steps?.some((s) => s.state === "working") ? null : (
                            <p className="flex items-center gap-2.5 py-1 text-sm text-faint">
                              <Spinner className="h-3.5 w-3.5" /> {m.steps?.length ? "Writing the answer…" : "Working on it…"}
                            </p>
                          )}
                          <SourceList citations={m.citations} />
                          {!m.streaming && m.content && (
                            <div className="mt-3 flex gap-1 border-t border-line pt-3">
                              <CopyButton text={m.content} />
                              {m.id && !/\]\(\/api\/[^)]+\/pdf\)/.test(m.content) && (
                                <a href={`/api${ws(`/assistant/messages/${m.id}/pdf`)}`} download className="inline-flex h-7 items-center gap-1.5 px-3 text-xs font-medium text-muted transition-colors hover:bg-hover hover:text-ink">
                                  <Download size={13} /> PDF
                                </a>
                              )}
                              {canEdit && m.id && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={async () => {
                                    const d = await api<{ id: string }>(ws(`/assistant/messages/${m.id}/save`), { method: "POST" });
                                    router.push(`/documents/${d.id}`);
                                  }}
                                >
                                  <FilePlus2 size={13} /> Save as document
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
                <div ref={bottomRef} />
              </div>
            )}
          </div>
        </div>

        <div className="border-t border-line bg-canvas pb-4 pt-3">
          <div className="mx-auto max-w-3xl px-6">
            {error && <div className="mb-3"><ErrorNote>{error}</ErrorNote></div>}
            <div className="-mx-6 mb-3 flex items-center gap-1.5 overflow-x-auto px-6 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0 [&::-webkit-scrollbar]:hidden">
              <ToolChip icon={<ScrollText size={13} />} onClick={() => setTool("report")}>Report</ToolChip>
              {canEdit && <ToolChip icon={<PenLine size={13} />} onClick={() => setTool("draft")}>Draft document</ToolChip>}
              {canEdit && (
                <ToolChip
                  icon={<ReceiptText size={13} />}
                  onClick={() => {
                    setInput("Create an invoice for ");
                    inputRef.current?.focus();
                  }}
                >
                  Invoice
                </ToolChip>
              )}
              <ToolChip icon={<GitCompareArrows size={13} />} onClick={() => setTool("compare")}>Compare</ToolChip>
              <ToolChip icon={<Table2 size={13} />} onClick={() => setTool("extract")}>Extract</ToolChip>
              <span aria-hidden className="mx-1 h-4 w-px bg-line-strong" />
              <ToolChip icon={<FileSearch size={13} />} onClick={() => setScopeOpen(true)} active={scopeCount > 0}>
                {scopeCount ? `Scoped to ${scopeCount} source${scopeCount > 1 ? "s" : ""}` : "All knowledge"}
              </ToolChip>
              {scopeCount > 0 && (
                <button onClick={() => (setScopeDocs([]), setScopeCol(""), router.replace("/assistant"))} className="shrink-0 p-1 text-faint hover:text-ink" aria-label="Clear scope">
                  <X size={13} />
                </button>
              )}
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
              className="flex items-end gap-2 border border-line-strong/80 bg-white/[0.03] p-2 transition-colors hover:border-line-strong focus-within:border-ink/70"
            >
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send(input);
                  }
                }}
                rows={1}
                placeholder="Ask a question, or ask for an invoice or a PDF…"
                className="max-h-40 min-h-[36px] flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] leading-relaxed outline-none placeholder:text-faint [field-sizing:content]"
                aria-label="Message"
              />
              <button
                className="flex h-9 w-9 shrink-0 items-center justify-center bg-ink text-on-ink transition-colors hover:bg-ink/85 disabled:bg-white/[0.08] disabled:text-faint"
                disabled={!input.trim() || busy}
                aria-label="Send"
              >
                {busy ? <Spinner className="h-4 w-4 border-faint/40 border-t-ink" /> : <ArrowUp size={16} strokeWidth={1.8} />}
              </button>
            </form>
            {!!agents.data && agents.data.length > 1 && (
              <div className="mt-2.5 flex min-w-0 items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.12em] text-faint">
                <span className="shrink-0">Assistant</span>
                <select value={agent?.key ?? ""} onChange={(e) => setAgentKey(e.target.value)} className="min-w-0 shrink bg-transparent uppercase tracking-[0.12em] text-muted outline-none hover:text-ink" aria-label="Assistant">
                  {agents.data.map((a) => (
                    <option key={a.key} value={a.key}>{a.name}</option>
                  ))}
                </select>
                <span className="hidden truncate sm:inline">· {agent?.scope === "company" ? "everything you can open" : agent?.scope === "hub" ? "Knowledge Hub only" : agent?.scope === "workspace" ? "this workspace only" : agent?.scope === "none" ? "platform health" : "workspace + Knowledge Hub"}</span>
              </div>
            )}
            {where.data && <p className="mt-1 text-[12.5px] text-faint">{whereText(where.data)}</p>}
          </div>
        </div>
      </div>

      <Modal open={scopeOpen} onClose={() => setScopeOpen(false)} title="Limit answers to">
        <div className="space-y-4">
          <label className="block">
            <Label>Collection</Label>
            <Select className="w-full" value={scopeCol} onChange={(e) => setScopeCol(e.target.value)}>
              <option value="">Any collection</option>
              {collections.data?.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </Select>
          </label>
          <div>
            <Label>Documents</Label>
            <DocPicker value={scopeDocs} onChange={setScopeDocs} />
          </div>
          <div className="flex justify-end">
            <Button variant="primary" onClick={() => setScopeOpen(false)}>Done</Button>
          </div>
        </div>
      </Modal>

      {tool && <ToolModal tool={tool} onClose={() => setTool(null)} />}
    </div>
  );
}

function ToolChip({ children, icon, onClick, active }: { children: React.ReactNode; icon: React.ReactNode; onClick: () => void; active?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "inline-flex h-7 shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-[12px] transition-colors [&_svg]:opacity-80",
        active ? "bg-accent-soft text-accent ring-1 ring-accent/30" : "bg-white/[0.03] text-muted ring-1 ring-line hover:bg-white/[0.06] hover:text-ink hover:ring-line-strong",
      )}
    >
      {icon}
      {children}
    </button>
  );
}

const TOOL_META = {
  report: { title: "Generate a report", button: "Generate report" },
  draft: { title: "Draft a document", button: "Write draft" },
  compare: { title: "Compare documents", button: "Compare" },
  extract: { title: "Extract structured information", button: "Extract" },
};

function ToolModal({ tool, onClose }: { tool: keyof typeof TOOL_META; onClose: () => void }) {
  const { ws, canEdit } = useWorkspace();
  const router = useRouter();
  const [docs, setDocs] = useState<string[]>([]);
  const [instruction, setInstruction] = useState("");
  const [fields, setFields] = useState("");
  const [save, setSave] = useState(tool === "draft");
  const [out, setOut] = useState("");
  const [cites, setCites] = useState<Citation[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ id: string; title: string } | null>(null);

  async function run(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setOut("");
    setError("");
    setCreated(null);
    try {
      await stream(
        ws("/assistant/actions"),
        {
          action: tool,
          document_ids: docs,
          instruction,
          fields: fields.split(",").map((f) => f.trim()).filter(Boolean),
          save_as_document: save && canEdit,
        },
        (ev) => {
          if (ev.type === "sources") setCites(ev.citations);
          if (ev.type === "delta") setOut((t) => t + ev.text);
          if (ev.type === "error") setError(ev.message);
          if (ev.type === "document") setCreated({ id: ev.id, title: ev.title });
        },
      );
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const needsDocs = tool === "compare" || tool === "extract";
  return (
    <Modal open onClose={onClose} title={TOOL_META[tool].title} width="max-w-2xl">
      <form onSubmit={run} className="space-y-4">
        {(tool === "report" || tool === "draft") && (
          <label className="block">
            <Label>{tool === "report" ? "Topic" : "What should the document say?"}</Label>
            <Textarea
              required
              rows={3}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              placeholder={tool === "report" ? "e.g. Customer feedback themes this quarter" : "e.g. A one-page proposal to adopt usage-based pricing, citing our research"}
            />
          </label>
        )}
        {tool === "compare" && (
          <label className="block">
            <Label hint="optional">Focus</Label>
            <Input value={instruction} onChange={(e) => setInstruction(e.target.value)} placeholder="e.g. pricing and timelines" />
          </label>
        )}
        {tool === "extract" && (
          <label className="block">
            <Label hint="comma-separated">Fields</Label>
            <Input required value={fields} onChange={(e) => setFields(e.target.value)} placeholder="e.g. parties, contract value, renewal date, termination terms" />
          </label>
        )}
        <div>
          <Label hint={needsDocs ? (tool === "compare" ? "choose 2 or more" : "choose 1 or more") : "optional, limits the sources used"}>Documents</Label>
          <DocPicker value={docs} onChange={setDocs} />
        </div>
        {canEdit && (
          <label className="flex cursor-pointer items-center gap-2.5 text-sm text-muted hover:text-ink">
            <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--color-ink)]" checked={save} onChange={(e) => setSave(e.target.checked)} /> Save the result as a new document
          </label>
        )}
        <div className="flex justify-end border-t border-line pt-5">
          <Button variant="primary" disabled={busy || (tool === "compare" && docs.length < 2) || (tool === "extract" && !docs.length)}>
            {busy && <Spinner className="h-3.5 w-3.5 border-on-ink/30 border-t-on-ink" />} {TOOL_META[tool].button}
          </Button>
        </div>
      </form>
      <ErrorNote>{error}</ErrorNote>
      {(out || busy) && (
        <div className="mt-5 max-h-[45vh] overflow-y-auto border border-line bg-canvas px-5 py-4">
          <Markdown text={out} citations={cites} streaming={busy} />
          <SourceList citations={cites} />
        </div>
      )}
      {created && (
        <div className="mt-3 flex items-center justify-between gap-3 bg-accent-soft px-4 py-2.5 text-sm text-accent ring-1 ring-accent/20">
          Saved as “{created.title}”
          <Button size="sm" onClick={() => router.push(`/documents/${created.id}`)}>Open</Button>
        </div>
      )}
      {!busy && out && !created && (
        <div className="mt-3 flex items-center gap-2">
          <CopyButton text={out} />
          <Badge>Not saved</Badge>
        </div>
      )}
    </Modal>
  );
}
