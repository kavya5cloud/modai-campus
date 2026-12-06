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
        <div className="grid gap-2 sm:grid-cols-2">
          <Tile icon={<FilePlus2 size={18} strokeWidth={1.6} />} title="Blank document" description="Start from an empty page." onClick={() => create()} />
          {data?.builtin.map((t) => (
            <Tile key={t.key} icon={<span className="text-lg">{t.icon}</span>} title={t.title} description={t.description} onClick={() => create(t.key)} />
          ))}
          {data?.custom.map((t) => (
            <Tile key={t.id} icon={<span className="text-lg">{t.icon || "📄"}</span>} title={t.title} description="Workspace template" onClick={() => create(t.id)} />
          ))}
        </div>
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      </Modal>
    </>
  );
}

function Tile({ icon, title, description, onClick }: { icon: React.ReactNode; title: string; description: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className={cx("flex items-start gap-3 rounded-lg border border-line p-4 text-left transition hover:border-ink")}>
      <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center text-muted">{icon}</span>
      <span>
        <span className="block text-[13.5px] font-medium">{title}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted">{description}</span>
      </span>
    </button>
  );
}
