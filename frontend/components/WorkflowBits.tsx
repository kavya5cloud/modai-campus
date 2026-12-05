"use client";

import { Badge } from "./ui";

export type InputSpec = { name: string; label?: string; type: "text" | "textarea" | "documents"; required?: boolean };
export type Step = { id: string; type: string; title?: string; params?: Record<string, any> };
export type Workflow = { id: string; name: string; description: string; inputs: InputSpec[]; steps: Step[]; builtin: boolean };
export type Run = {
  id: string;
  workflow_name: string;
  status: "queued" | "running" | "succeeded" | "failed";
  created_at: string;
  finished_at: string | null;
  error: string | null;
};

export function RunStatus({ status }: { status: Run["status"] }) {
  const tone = status === "succeeded" ? "accent" : status === "failed" ? "danger" : "warn";
  return <Badge tone={tone}>{status}</Badge>;
}
