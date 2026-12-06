"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, CheckCircle2, Circle, CircleSlash, FileText, Loader2, XCircle } from "lucide-react";
import type { Citation } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Markdown, SourceList } from "@/components/Markdown";
import { CopyButton } from "@/components/editor/AIPanel";
import { RunStatus } from "@/components/WorkflowBits";
import { Card, ErrorNote, Skeleton } from "@/components/ui";

type StepResult = {
  id: string;
  type: string;
  title: string;
  status: "completed" | "skipped";
  output: string;
  note?: string | null;
  citations?: Citation[] | null;
  document_id?: string | null;
  duration_ms: number;
};
type RunDetail = {
  id: string;
  workflow_name: string;
  status: "queued" | "running" | "succeeded" | "failed";
  inputs: Record<string, any>;
  step_results: StepResult[];
  output: string | null;
  output_document_id: string | null;
  error: string | null;
  created_at: string;
};

export default function RunPage() {
  const { id } = useParams<{ id: string }>();
  const { ws } = useWorkspace();
  const { data: run, error } = useApi<RunDetail>(ws(`/workflows/runs/${id}`), { poll: 1500 });
  const active = run && (run.status === "queued" || run.status === "running");

  if (error) return <div className="p-10"><ErrorNote>{error}</ErrorNote></div>;
  if (!run) return <div className="mx-auto max-w-4xl p-10"><Skeleton className="h-40" /></div>;

  return (
    <div className="mx-auto max-w-4xl px-6 py-10 lg:px-10">
      <Link href="/workflows" className="mb-6 inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft size={15} /> Workflows
      </Link>
      <div className="mb-8 flex items-center gap-3">
        <h1 className="font-serif text-[2.6rem] leading-[1.05]">{run.workflow_name}</h1>
        <RunStatus status={run.status} />
        <span className="text-sm text-faint">started {timeAgo(run.created_at)}</span>
      </div>

      {run.error && <div className="mb-6"><ErrorNote>{run.error}</ErrorNote></div>}
      {run.output_document_id && (
        <Link href={`/documents/${run.output_document_id}`} className="mb-6 flex items-center gap-2 rounded-xl bg-accent-soft px-4 py-3 text-sm text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink">
          <FileText size={16} /> Open the document this run created
        </Link>
      )}

      <ol className="space-y-4">
        {run.step_results.map((s, i) => (
          <li key={s.id}>
            <Card className="p-5">
              <div className="mb-3 flex items-center gap-2">
                {s.status === "skipped" ? <CircleSlash size={16} className="text-warn" /> : <CheckCircle2 size={16} className="text-accent" />}
                <h2 className="text-sm font-semibold">
                  {i + 1}. {s.title}
                </h2>
                <span className="ml-auto text-xs text-faint">{(s.duration_ms / 1000).toFixed(1)}s</span>
              </div>
              {s.note && <p className="text-sm text-warn">{s.note}</p>}
              {s.output && (
                <div className="max-h-[480px] overflow-y-auto">
                  <Markdown text={s.output} citations={s.citations ?? []} />
                </div>
              )}
              <SourceList citations={s.citations ?? []} />
              {s.output && s.type !== "create_document" && (
                <div className="mt-2">
                  <CopyButton text={s.output} />
                </div>
              )}
            </Card>
          </li>
        ))}
        {active && (
          <li className="flex items-center gap-2 px-2 text-sm text-muted">
            <Loader2 size={16} className="animate-spin text-accent" /> {run.status === "queued" ? "Waiting to start…" : "Running next step…"}
          </li>
        )}
        {run.status === "failed" && (
          <li className="flex items-center gap-2 px-2 text-sm text-danger">
            <XCircle size={16} /> Stopped
          </li>
        )}
        {!active && run.step_results.length === 0 && run.status !== "failed" && (
          <li className="flex items-center gap-2 px-2 text-sm text-faint">
            <Circle size={16} /> No steps ran.
          </li>
        )}
      </ol>
    </div>
  );
}
