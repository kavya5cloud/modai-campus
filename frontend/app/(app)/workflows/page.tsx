"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ChevronRight, Play, Plus, Trash2, Workflow as WorkflowIcon } from "lucide-react";
import { api } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { DocPicker } from "@/components/DocPicker";
import { RunStatus, type Run, type Workflow } from "@/components/WorkflowBits";
import { Button, Card, EmptyState, ErrorNote, Input, Label, Modal, PageHeader, Textarea } from "@/components/ui";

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
      <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
        <div className="grid content-start gap-3 sm:grid-cols-2">
          {wfs.data?.workflows.map((w) => (
            <Card key={w.id} className="flex flex-col p-5">
              <div className="mb-3 flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent">
                  <WorkflowIcon size={16} />
                </span>
                <h3 className="flex-1 font-medium">{w.name}</h3>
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
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
              <p className="flex-1 text-sm text-muted">{w.description || "Custom workflow"}</p>
              <ol className="mt-4 flex flex-wrap items-center gap-1 text-[11px] text-faint">
                {w.steps.map((s, i) => (
                  <li key={s.id} className="flex items-center gap-1">
                    {i > 0 && <ChevronRight size={11} />}
                    <span className="rounded bg-subtle px-1.5 py-0.5">{s.title || s.type}</span>
                  </li>
                ))}
              </ol>
              {canEdit && (
                <Button className="mt-4 self-start" size="sm" variant="primary" onClick={() => setRunning(w)}>
                  <Play size={12} /> Run
                </Button>
              )}
            </Card>
          ))}
        </div>
        <aside>
          <h2 className="mb-3 text-sm font-semibold">Run history</h2>
          {runs.data?.length === 0 && <EmptyState icon={<Play size={18} />} title="No runs yet" description="Runs you start appear here with their step-by-step results." />}
          <ul className="space-y-1.5">
            {runs.data?.map((r) => (
              <li key={r.id}>
                <Link href={`/workflows/runs/${r.id}`} className="flex items-center gap-3 rounded-2xl border border-line/80 bg-surface px-3 py-2.5 hover:border-line-strong">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{r.workflow_name}</span>
                    <span className="block text-[11px] text-faint">{timeAgo(r.created_at)}</span>
                  </span>
                  <RunStatus status={r.status} />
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
        {wf.inputs.length === 0 && <p className="text-sm text-muted">This workflow has no inputs.</p>}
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
        <div className="flex justify-end">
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
          <Textarea rows={14} className="font-mono text-xs" value={spec} onChange={(e) => setSpec(e.target.value)} spellCheck={false} />
          <p className="mt-1.5 text-xs text-faint">
            Reference inputs with <code>{"{{inputs.name}}"}</code> and earlier results with <code>{"{{steps.id.output}}"}</code>.
          </p>
        </label>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end">
          <Button variant="primary">Create workflow</Button>
        </div>
      </form>
    </Modal>
  );
}
