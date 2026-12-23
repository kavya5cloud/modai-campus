"use client";

import { useState } from "react";
import { ArrowUpRight, Headset } from "lucide-react";
import { api } from "@/lib/api";
import { Button, ErrorNote, Input, Label, Modal, Spinner, cx } from "./ui";

type Info = { contact: string; canSet: boolean };

/** Email, phone number or https link, as the address a click should open. */
function hrefFor(contact: string) {
  if (/^https:\/\//i.test(contact)) return contact;
  return contact.startsWith("+") ? `tel:${contact.replace(/[^+\d]/g, "")}` : `mailto:${contact}?subject=${encodeURIComponent("Talk to an engineer about modAI")}`;
}

/** Opens the contact an administrator chose. Until there is one, administrators can add it right here. */
export function TalkToEngineer({ className, icon = true, compact }: { className?: string; icon?: boolean; /** Icon only on narrower screens. */ compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<Info | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");

  async function show() {
    setOpen(true);
    setError("");
    try {
      const { engineer_contact: contact } = await api<{ engineer_contact: string }>("/auth/providers");
      const me = contact ? null : await api<{ user: { admin_role?: string } }>("/auth/me").catch(() => null);
      setInfo({ contact, canSet: me?.user.admin_role === "it_admin" });
    } catch (e: any) {
      setError(e.message);
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    try {
      const r = await api<{ settings: { engineer_contact: string } }>("/admin/settings", { method: "PATCH", body: { changes: { engineer_contact: draft } } });
      setInfo({ contact: r.settings.engineer_contact, canSet: true });
    } catch (err: any) {
      setError(err.message);
    }
  }

  const web = info?.contact.startsWith("https://");
  return (
    <>
      <button type="button" onClick={show} className={className} aria-label="Talk to an engineer" title={compact ? "Talk to an engineer" : undefined}>
        {icon && <Headset size={16} strokeWidth={1.6} aria-hidden />}
        <span className={cx("whitespace-nowrap", compact && "hidden min-[1400px]:inline")}>Talk to an engineer</span>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Talk to an engineer" width="max-w-md">
        <div className="space-y-5 text-left font-sans text-[15px] leading-relaxed text-muted">
          {!info && !error && <Spinner />}
          {info?.contact && (
            <>
              <p>Get help with setup, models, invoices or anything that isn&apos;t working.</p>
              <a href={hrefFor(info.contact)} target={web ? "_blank" : undefined} rel="noreferrer noopener" className="flex min-h-12 items-center justify-between gap-3 bg-white px-5 font-medium text-on-ink hover:bg-[#d9d8d4]">
                <span className="truncate">{web ? /^https:\/\/(www\.)?(calendly|cal)\.com\//i.test(info.contact) ? "Book a time" : "Open the contact page" : info.contact}</span>
                <ArrowUpRight size={16} strokeWidth={1.6} className="shrink-0" aria-hidden />
              </a>
            </>
          )}
          {info && !info.contact && info.canSet && (
            <form onSubmit={save} className="space-y-5">
              <p>Choose where this button leads. Everyone who opens modAI, signed in or not, will be able to see it.</p>
              <label className="block">
                <Label hint="or +phone, or https link">Email</Label>
                <Input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="help@example.com" />
              </label>
              <Button variant="primary" disabled={!draft.trim()}>Save contact</Button>
            </form>
          )}
          {info && !info.contact && !info.canSet && <p>No contact has been added yet. An administrator can add one by signing in and pressing this button.</p>}
          <ErrorNote>{error}</ErrorNote>
        </div>
      </Modal>
    </>
  );
}
