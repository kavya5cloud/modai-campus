"use client";

import { useState } from "react";
import { Check, Copy, Link2, Mail } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Badge, Button, ErrorNote, Input, Select } from "@/components/ui";

type Invite = { id: string; role: string; uses: number; expires_at: string; token?: string };

/** Links that let people join this workspace. The full link is shown once, when it is made. */
export function InviteLinks() {
  const { ws } = useWorkspace();
  const list = useApi<Invite[]>(ws("/invites"));
  const [role, setRole] = useState("editor");
  const [link, setLink] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const mail = useApi<{ can_send: boolean }>("/email");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);

  async function run(f: () => Promise<unknown>) {
    setError("");
    try {
      await f();
      list.reload();
    } catch (e: any) {
      setError(e.message);
    }
  }
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the link is on screen to copy by hand */
    }
  };

  return (
    <div className="mb-8 border border-line bg-white/[0.02] p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-[14rem] flex-1 text-[14px]">
          Invite with a link
          <span className="mt-0.5 block text-[13px] text-muted">Anyone who has the link can join. It works for 7 days.</span>
        </p>
        <Select aria-label="Role for people who use the link" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="viewer">Viewer</option>
          <option value="editor">Editor</option>
          <option value="admin">Admin</option>
        </Select>
        <Button
          onClick={() =>
            run(async () => {
              const made = await api<Invite>(ws("/invites"), { method: "POST", body: { role } });
              const url = `${window.location.origin}/join#${made.token}`;
              setLink(url);
              await copy(url);
            })
          }
        >
          <Link2 size={14} /> Create link
        </Button>
      </div>
      {mail.data?.can_send && (
        <form
          className="mt-4 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setNote("");
            setSending(true);
            run(async () => {
              const r = await api<{ sent: string[]; failed: { email: string; reason: string }[] }>(ws("/invites/email"), { method: "POST", body: { role, emails: to.split(/[\s,;]+/).filter(Boolean) } });
              setNote(r.sent.length ? `Sent to ${r.sent.join(", ")}.` : "");
              setTo(r.failed.map((x) => x.email).join(", "));
              if (r.failed.length) throw new Error(`Not sent to ${r.failed.map((x) => x.email).join(", ")}. ${r.failed[0].reason}`);
            }).finally(() => setSending(false));
          }}
        >
          <Input required aria-label="Email addresses to invite" placeholder="Or email it: sam@example.com, noor@example.com" value={to} onChange={(e) => setTo(e.target.value)} />
          <Button className="!h-10 shrink-0" disabled={sending}><Mail size={14} /> {sending ? "Sending…" : "Send"}</Button>
        </form>
      )}
      {note && <p role="status" className="mt-3 text-[13.5px] text-muted">{note}</p>}
      {link && (
        <div className="mt-4 flex gap-2">
          <Input readOnly value={link} aria-label="Invite link" onFocus={(e) => e.target.select()} />
          <Button className="!h-10 shrink-0" onClick={() => copy(link)}>{copied ? <><Check size={14} /> Copied</> : <><Copy size={14} /> Copy</>}</Button>
        </div>
      )}
      {!!list.data?.length && (
        <ul className="mt-4 divide-y divide-line border-t border-line">
          {list.data.map((i) => (
            <li key={i.id} className="flex items-center gap-3 pt-2.5 pb-2 text-[13px] text-muted">
              <Badge>{i.role}</Badge>
              <span className="min-w-0 flex-1 truncate">Until {new Date(i.expires_at).toLocaleDateString(undefined, { day: "numeric", month: "short" })} · {i.uses} joined</span>
              <button className="py-1 hover:text-ink" onClick={() => run(async () => { await api(ws(`/invites/${i.id}`), { method: "DELETE" }); setLink(""); })}>Turn off</button>
            </li>
          ))}
        </ul>
      )}
      <ErrorNote>{error}</ErrorNote>
    </div>
  );
}
