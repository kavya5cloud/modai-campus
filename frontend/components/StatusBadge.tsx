"use client";

import { AlertCircle, CheckCircle2 } from "lucide-react";
import type { Source } from "@/lib/api";
import { Badge, Spinner } from "./ui";

export function StatusBadge({ s }: { s: Pick<Source, "status" | "error"> }) {
  if (s.status === "ready") return <Badge tone="accent"><CheckCircle2 size={11} strokeWidth={1.8} /> Indexed</Badge>;
  if (s.status === "failed") return <span title={s.error ?? ""}><Badge tone="danger"><AlertCircle size={11} strokeWidth={1.8} /> Failed</Badge></span>;
  return <Badge tone="warn"><Spinner className="h-2.5 w-2.5 border" /> {s.status === "pending" ? "Queued" : "Indexing"}</Badge>;
}
