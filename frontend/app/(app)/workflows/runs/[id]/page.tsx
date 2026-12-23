"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ArrowUpRight, CheckCircle2, Circle, CircleSlash, FileText, Loader2, XCircle } from "lucide-react";
import type { Citation } from "@/lib/api";
import { timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Markdown, SourceList } from "@/components/Markdown";
import { CopyButton } from "@/components/editor/AIPanel";
import { RunStatus } from "@/components/WorkflowBits";
import { ErrorNote, Skeleton } from "@/components/ui";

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

  if (error) return <div className="mx-auto max-w-4xl px-6 py-10 lg:px-10"><ErrorNote>{error}</ErrorNote></div>;
  if (!run)
    return (
      <div className="mx-auto max-w-4xl px-6 py-10 lg:px-10">
        <Skeleton className="mb-10 h-3 w-24" />
        <Skeleton className="h-14 w-2/3" />
        <Skeleton className="mt-12 h-40" />
      </div>
    );

  return (
    <div className="mx-auto max-w-4xl px-6 py-10 lg:px-10">
      <Link href="/workflows" className="mb-10 inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-faint transition-colors hover:text-ink">
        <ArrowLeft size={13} strokeWidth={1.6} /> Workflows
      </Link>
      <header className="mb-10 border-b border-line pb-10">
        <p className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
          <span>Workflow run</span>
          <RunStatus status={run.status} />
          <span className="text-faint">Started {timeAgo(run.created_at)}</span>
        </p>
        <h1 className="font-serif text-[2.6rem] leading-[1.02] sm:text-[3.4rem]">{run.workflow_name}</h1>
      </header>

      {run.error && <div className="mb-8"><ErrorNote>{run.error}</ErrorNote></div>}
      {run.output_document_id && (
        <Link
          href={`/documents/${run.output_document_id}`}
          className="group mb-10 flex items-center gap-3 rounded-[3px] bg-accent-soft px-4 py-3.5 text-sm text-ink ring-1 ring-accent/20 transition-colors hover:ring-accent/40"
        >
          <FileText size={16} strokeWidth={1.5} className="text-accent" />
          <span className="flex-1">Open the document this run created</span>
          <ArrowUpRight size={15} strokeWidth={1.5} className="text-accent transition-transform group-hover:-translate-y-px group-hover:translate-x-px" />
        </Link>
      )}

      <div className="mb-3 flex items-baseline justify-between">
        <h2 className="meta text-muted">Steps</h2>
        <span className="meta">{String(run.step_results.length).padStart(2, "0")}</span>
      </div>
      <ol className="border-t border-line">
        {run.step_results.map((s, i) => (
          <li key={s.id} className="grid grid-cols-1 border-b border-line py-8 sm:grid-cols-[3rem_minmax(0,1fr)] sm:gap-x-6">
            <span className="mb-2 font-mono text-[11px] tracking-[0.14em] text-faint sm:mb-0 sm:pt-1.5">{String(i + 1).padStart(2, "0")}</span>
            <div className="min-w-0">
              <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <h3 className="min-w-0 flex-1 basis-48 font-serif text-[1.5rem] leading-tight">{s.title}</h3>
                <span className="flex shrink-0 items-center gap-2 font-mono text-[11px] uppercase tracking-[0.14em] text-faint">
                  {s.status === "skipped" ? (
                    <CircleSlash size={13} strokeWidth={1.6} className="text-warn" />
                  ) : (
                    <CheckCircle2 size={13} strokeWidth={1.6} className="text-accent" />
                  )}
                  <span className={s.status === "skipped" ? "text-warn" : undefined}>{s.status}</span>
                  <span>{(s.duration_ms / 1000).toFixed(1)}s</span>
                </span>
              </div>
              {s.note && <p className="mb-3 rounded-[3px] bg-warn-soft px-3.5 py-2.5 text-sm text-warn">{s.note}</p>}
              {s.output && (
                <div className="max-h-[480px] overflow-y-auto rounded-[3px] border border-line bg-surface px-4 py-4 sm:px-5">
                  <Markdown text={s.output} citations={s.citations ?? []} />
                </div>
              )}
              <SourceList citations={s.citations ?? []} />
              {s.output && s.type !== "create_document" && (
                <div className="mt-3">
                  <CopyButton text={s.output} />
                </div>
              )}
            </div>
          </li>
        ))}
        {active && (
          <li className="flex items-center gap-3 border-b border-line py-6 font-mono text-[11px] uppercase tracking-[0.14em] text-muted">
            <Loader2 size={14} className="animate-spin text-accent" /> {run.status === "queued" ? "Waiting to start…" : "Running next step…"}
          </li>
        )}
        {run.status === "failed" && (
          <li className="flex items-center gap-3 border-b border-line py-6 font-mono text-[11px] uppercase tracking-[0.14em] text-danger">
            <XCircle size={14} strokeWidth={1.6} /> Stopped
          </li>
        )}
        {!active && run.step_results.length === 0 && run.status !== "failed" && (
          <li className="flex items-center gap-3 border-b border-line py-6 font-mono text-[11px] uppercase tracking-[0.14em] text-faint">
            <Circle size={14} strokeWidth={1.6} /> No steps ran.
          </li>
        )}
      </ol>
    </div>
  );
}
