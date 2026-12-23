"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { FilePlus2, Plus } from "lucide-react";
import { api, type Doc, type DocSummary } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Button, ErrorNote, Modal, cx } from "./ui";

type Templates = { builtin: { key: string; title: string; icon: string; description: string }[]; custom: DocSummary[] };

export function NewDocumentButton({ projectId, label = "New document", trigger }: { projectId?: string; label?: string; trigger?: (open: () => void) => React.ReactNode }) {
  const { ws, canEdit } = useWorkspace();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const { data } = useApi<Templates>(open ? ws("/templates") : null);

  async function create(template?: string) {
    setError("");
    try {
      const doc = await api<Doc>(ws("/documents"), { method: "POST", body: { template, project_id: projectId ?? null } });
      router.push(`/documents/${doc.id}`);
    } catch (e: any) {
      setError(e.message);
    }
  }

  if (!canEdit) return null;
  return (
    <>
      {trigger ? (
        trigger(() => setOpen(true))
      ) : (
        <Button variant="primary" onClick={() => setOpen(true)}>
          <Plus size={15} strokeWidth={1.6} /> {label}
        </Button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="New document" width="max-w-2xl">
        <p className="mb-3 eyebrow">Start from</p>
        <div className="grid gap-px overflow-hidden rounded-[3px] border border-line bg-line sm:grid-cols-2">
          <Tile index={1} icon={<FilePlus2 size={17} strokeWidth={1.5} />} title="Blank document" description="Start from an empty page." onClick={() => create()} />
          {data?.builtin.map((t, i) => (
            <Tile key={t.key} index={i + 2} icon={<span className="text-base grayscale-[0.35]">{t.icon}</span>} title={t.title} description={t.description} onClick={() => create(t.key)} />
          ))}
          {data?.custom.map((t, i) => (
            <Tile
              key={t.id}
              index={(data?.builtin.length ?? 0) + i + 2}
              icon={<span className="text-base grayscale-[0.35]">{t.icon || "📄"}</span>}
              title={t.title}
              description="Workspace template"
              onClick={() => create(t.id)}
            />
          ))}
          {!data && [0, 1, 2].map((i) => <div key={i} className="h-[92px] animate-pulse bg-surface" />)}
          {data && (data.builtin.length + data.custom.length) % 2 === 0 && <div className="hidden bg-surface sm:block" aria-hidden />}
        </div>
        {error && (
          <div className="mt-4">
            <ErrorNote>{error}</ErrorNote>
          </div>
        )}
      </Modal>
    </>
  );
}

function Tile({ icon, title, description, onClick, index }: { icon: React.ReactNode; title: string; description: string; onClick: () => void; index: number }) {
  return (
    <button onClick={onClick} className={cx("group flex items-start gap-3.5 bg-surface p-4 text-left transition-colors hover:bg-hover sm:p-5")}>
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[3px] text-muted ring-1 ring-line-strong/80 transition-colors group-hover:text-ink group-hover:ring-white/20">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-3">
          <span className="block text-[13.5px] font-medium text-ink">{title}</span>
          <span className="font-mono text-[10.5px] tabular-nums tracking-[0.1em] text-faint">{String(index).padStart(2, "0")}</span>
        </span>
        <span className="mt-1 block text-xs leading-relaxed text-muted">{description}</span>
      </span>
    </button>
  );
}
