"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowUpRight, Play, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Aurora } from "@/components/Aurora";
import { DocPicker } from "@/components/DocPicker";
import { RunStatus, type Run, type Workflow } from "@/components/WorkflowBits";
import { Button, ErrorNote, Input, Label, Modal, PageHeader, Skeleton, Textarea } from "@/components/ui";

const EXAMPLE = JSON.stringify(
  {
    inputs: [{ name: "topic", label: "Topic", type: "text", required: true }],
    steps: [
      { id: "find", type: "retrieve", title: "Find sources", params: { query: "{{inputs.topic}}", k: 8 } },
      { id: "write", type: "report", title: "Write report", params: { topic: "{{inputs.topic}}", from: "find" } },
      { id: "save", type: "create_document", title: "Save", params: { title: "Report: {{inputs.topic}}", content: "{{steps.write.output}}" } },
    ],
  },
  null,
  2,
);

export default function WorkflowsPage() {
  const { ws, canEdit } = useWorkspace();
  const router = useRouter();
  const wfs = useApi<{ workflows: Workflow[]; step_types: string[] }>(ws("/workflows"));
  const runs = useApi<Run[]>(ws("/workflows/runs?limit=20"), { poll: 4000 });
  const [running, setRunning] = useState<Workflow | null>(null);
  const [creating, setCreating] = useState(false);

  return (
    <div className="mx-auto max-w-6xl px-6 py-10 lg:px-10">
      <PageHeader
        title="Workflows"
        description="Reusable, multi-step AI routines that run over your workspace."
        actions={
          canEdit && (
            <Button onClick={() => setCreating(true)}>
              <Plus size={15} /> New workflow
            </Button>
          )
        }
      />
      <div className="grid gap-12 lg:grid-cols-[1fr_300px] lg:gap-16">
        <div className="grid content-start gap-x-8 gap-y-14 sm:grid-cols-2">
          {wfs.loading && !wfs.data &&
            [0, 1, 2, 3].map((k) => (
              <div key={k}>
                <Skeleton className="h-40" />
                <Skeleton className="mt-4 h-3 w-24" />
                <Skeleton className="mt-3 h-7 w-2/3" />
                <Skeleton className="mt-3 h-3.5 w-full" />
              </div>
            ))}
          {wfs.data?.workflows.map((w, idx) => (
            <article key={w.id} className="group flex flex-col">
              <button
                onClick={() => canEdit && setRunning(w)}
                className="relative block h-40 overflow-hidden rounded-[3px] bg-subtle"
                aria-label={`Run ${w.name}`}
                tabIndex={-1}
              >
                <Aurora seed={w.name} intensity={0.9} className="absolute inset-0 h-full w-full transition-opacity group-hover:opacity-90" />
              </button>
              <div className="mt-4 flex items-baseline justify-between font-mono text-[11px] uppercase tracking-[0.14em]">
                <span>
                  <span className="mr-4 text-faint">{String(idx + 1).padStart(2, "0")}</span>
                  {w.builtin ? "Built-in" : "Custom"}
                  <span className="ml-4 text-faint">{w.steps.length} {w.steps.length === 1 ? "step" : "steps"}</span>
                </span>
                {!w.builtin && canEdit && (
                  <button
                    className="text-faint hover:text-danger"
                    aria-label={`Delete ${w.name}`}
                    onClick={async () => {
                      if (!confirm(`Delete “${w.name}”?`)) return;
                      await api(ws(`/workflows/${w.id}`), { method: "DELETE" });
                      wfs.reload();
                    }}
                  >
                    <Trash2 size={13} strokeWidth={1.5} />
                  </button>
                )}
              </div>
              <h3 className="mt-2 font-serif text-[1.75rem] leading-tight">{w.name}</h3>
              <p className="mt-1.5 flex-1 text-[13.5px] leading-relaxed text-muted">{w.description || "Custom workflow"}</p>
              <ol className="mt-3 flex flex-wrap items-center gap-1.5 font-mono text-[10.5px] uppercase tracking-[0.1em] text-faint">
                {w.steps.map((s, i) => (
                  <li key={s.id} className="flex items-center gap-1.5">
                    {i > 0 && <span>→</span>}
                    <span>{s.title || s.type}</span>
                  </li>
                ))}
              </ol>
              {canEdit && (
                <Button className="mt-4 self-start" size="sm" variant="primary" onClick={() => setRunning(w)}>
                  <Play size={11} strokeWidth={1.8} /> Run
                </Button>
              )}
            </article>
          ))}
        </div>
        <aside className="lg:sticky lg:top-10 lg:self-start">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="meta text-muted">Run history</h2>
            {!!runs.data?.length && <span className="meta">{String(runs.data.length).padStart(2, "0")}</span>}
          </div>
          <ul className="border-t border-line">
            {runs.loading && !runs.data &&
              [0, 1, 2].map((k) => (
                <li key={k} className="border-b border-line py-3.5">
                  <Skeleton className="h-3.5 w-2/3" />
                  <Skeleton className="mt-2 h-2.5 w-16" />
                </li>
              ))}
            {runs.data?.length === 0 && (
              <li className="border-b border-line py-8">
                <p className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
                  <Play size={11} strokeWidth={1.8} /> No runs yet
                </p>
                <p className="mt-2 text-[13px] leading-relaxed text-faint">Runs you start appear here with their step-by-step results.</p>
              </li>
            )}
            {runs.data?.map((r) => (
              <li key={r.id}>
                <Link href={`/workflows/runs/${r.id}`} className="group flex items-center gap-3 border-b border-line py-3.5 transition-colors hover:bg-white/[0.02]">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-ink">{r.workflow_name}</span>
                    <span className="mt-0.5 block font-mono text-[10.5px] uppercase tracking-[0.12em] text-faint">{timeAgo(r.created_at)}</span>
                  </span>
                  <RunStatus status={r.status} />
                  <ArrowUpRight size={14} strokeWidth={1.4} className="shrink-0 text-faint transition-colors group-hover:text-ink" />
                </Link>
              </li>
            ))}
          </ul>
        </aside>
      </div>

      {running && (
        <RunModal
          wf={running}
          onClose={() => setRunning(null)}
          onStarted={(id) => {
            setRunning(null);
            router.push(`/workflows/runs/${id}`);
          }}
        />
      )}
      {creating && (
        <CreateModal
          stepTypes={wfs.data?.step_types ?? []}
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            wfs.reload();
          }}
        />
      )}
    </div>
  );
}

function RunModal({ wf, onClose, onStarted }: { wf: Workflow; onClose: () => void; onStarted: (id: string) => void }) {
  const { ws } = useWorkspace();
  const [inputs, setInputs] = useState<Record<string, any>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={`Run “${wf.name}”`} width="max-w-xl">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          try {
            const r = await api<{ id: string }>(ws(`/workflows/${wf.id}/runs`), { method: "POST", body: { inputs } });
            onStarted(r.id);
          } catch (err: any) {
            setError(err.message);
            setBusy(false);
          }
        }}
      >
        {wf.description && <p className="-mt-2 text-sm leading-relaxed text-muted">{wf.description}</p>}
        {wf.inputs.length === 0 && <p className="text-sm text-faint">This workflow has no inputs.</p>}
        {wf.inputs.map((spec) => (
          <div key={spec.name}>
            <Label hint={spec.required ? undefined : "optional"}>{spec.label || spec.name}</Label>
            {spec.type === "documents" ? (
              <DocPicker value={inputs[spec.name] ?? []} onChange={(ids) => setInputs({ ...inputs, [spec.name]: ids })} />
            ) : spec.type === "textarea" ? (
              <Textarea aria-label={spec.label || spec.name} rows={3} value={inputs[spec.name] ?? ""} onChange={(e) => setInputs({ ...inputs, [spec.name]: e.target.value })} />
            ) : (
              <Input aria-label={spec.label || spec.name} required={spec.required} value={inputs[spec.name] ?? ""} onChange={(e) => setInputs({ ...inputs, [spec.name]: e.target.value })} />
            )}
          </div>
        ))}
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end border-t border-line pt-5">
          <Button variant="primary" disabled={busy}>
            <Play size={13} /> Start run
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function CreateModal({ stepTypes, onClose, onCreated }: { stepTypes: string[]; onClose: () => void; onCreated: () => void }) {
  const { ws } = useWorkspace();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [spec, setSpec] = useState(EXAMPLE);
  const [error, setError] = useState("");
  return (
    <Modal open onClose={onClose} title="New workflow" width="max-w-2xl">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          let parsed;
          try {
            parsed = JSON.parse(spec);
          } catch {
            return setError("The definition isn't valid JSON.");
          }
          try {
            await api(ws("/workflows"), { method: "POST", body: { name, description, inputs: parsed.inputs ?? [], steps: parsed.steps ?? [] } });
            onCreated();
          } catch (err: any) {
            setError(err.message);
          }
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block">
            <Label>Name</Label>
            <Input required value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="block">
            <Label>Description</Label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} />
          </label>
        </div>
        <label className="block">
          <Label hint={`step types: ${stepTypes.join(", ")}`}>Definition</Label>
          <Textarea rows={14} className="text-xs leading-relaxed [font-family:var(--font-code)]" value={spec} onChange={(e) => setSpec(e.target.value)} spellCheck={false} />
          <p className="mt-2 text-xs leading-relaxed text-faint [&_code]:rounded-[2px] [&_code]:bg-subtle [&_code]:px-1 [&_code]:py-px [&_code]:text-muted [&_code]:[font-family:var(--font-code)]">
            Reference inputs with <code>{"{{inputs.name}}"}</code> and earlier results with <code>{"{{steps.id.output}}"}</code>.
          </p>
        </label>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end border-t border-line pt-5">
          <Button variant="primary">Create workflow</Button>
        </div>
      </form>
    </Modal>
  );
}
