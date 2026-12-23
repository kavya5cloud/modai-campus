"use client";

import { useState } from "react";
import { Check, Search } from "lucide-react";
import type { DocSummary } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Input, cx } from "./ui";

/** Multi-select list of workspace documents the user can see. */
export function DocPicker({ value, onChange, max }: { value: string[]; onChange: (ids: string[]) => void; max?: number }) {
  const { ws } = useWorkspace();
  const [q, setQ] = useState("");
  const { data } = useApi<DocSummary[]>(ws(`/documents?limit=200${q ? `&q=${encodeURIComponent(q)}` : ""}`));
  const toggle = (id: string) =>
    onChange(value.includes(id) ? value.filter((v) => v !== id) : max && value.length >= max ? value : [...value, id]);
  return (
    <div className="overflow-hidden rounded-[3px] border border-line-strong/80 bg-white/[0.02]">
      <div className="relative border-b border-line">
        <Search size={13} strokeWidth={1.6} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find documents…" className="h-9 rounded-none border-0 bg-transparent pl-8 text-xs" />
      </div>
      <ul className="max-h-48 overflow-y-auto p-1">
        {!data && [0, 1, 2].map((i) => <li key={i} className="mx-2 my-2 h-4 animate-pulse rounded-[2px] bg-subtle" />)}
        {data?.length === 0 && <li className="px-2 py-4 text-center font-mono text-[10.5px] uppercase tracking-[0.14em] text-faint">No documents</li>}
        {data?.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              onClick={() => toggle(d.id)}
              className={cx(
                "flex w-full items-center gap-2.5 rounded-[2px] px-2 py-1.5 text-left text-sm transition-colors hover:bg-white/[0.04]",
                value.includes(d.id) ? "bg-accent-soft/60 text-ink" : "text-ink/85",
              )}
            >
              <span className={cx("flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[2px] border", value.includes(d.id) ? "border-accent bg-accent text-on-ink" : "border-line-strong")}>
                {value.includes(d.id) && <Check size={10} strokeWidth={2.5} />}
              </span>
              <span className="truncate">{d.title || "Untitled"}</span>
            </button>
          </li>
        ))}
      </ul>
      {value.length > 0 && <p className="border-t border-line px-3 py-2 font-mono text-[10.5px] uppercase tracking-[0.14em] text-muted">{value.length} selected</p>}
    </div>
  );
}
