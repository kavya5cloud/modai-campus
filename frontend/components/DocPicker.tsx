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
    <div className="rounded-lg border border-line">
      <div className="relative border-b border-line">
        <Search size={13} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" />
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find documents…" className="h-8 rounded-none border-0 pl-7 text-xs" />
      </div>
      <ul className="max-h-48 overflow-y-auto p-1">
        {data?.length === 0 && <li className="px-2 py-3 text-center text-xs text-faint">No documents</li>}
        {data?.map((d) => (
          <li key={d.id}>
            <button
              type="button"
              onClick={() => toggle(d.id)}
              className={cx("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-subtle", value.includes(d.id) && "bg-accent-soft/60")}
            >
              <span className={cx("flex h-4 w-4 items-center justify-center rounded border", value.includes(d.id) ? "border-accent bg-accent text-on-ink" : "border-line-strong")}>
                {value.includes(d.id) && <Check size={11} />}
              </span>
              <span className="truncate">{d.title}</span>
            </button>
          </li>
        ))}
      </ul>
      {value.length > 0 && <p className="border-t border-line px-2.5 py-1.5 text-[11px] text-muted">{value.length} selected</p>}
    </div>
  );
}
