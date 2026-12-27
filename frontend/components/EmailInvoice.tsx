"use client";

import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import type { Invoice } from "@/lib/invoices";
import { useWorkspace } from "@/lib/workspace";
import { Button, ErrorNote, Input, Label, Modal, Skeleton, Textarea } from "@/components/ui";

/** Writes the message for you; the PDF is attached on the server. */
export function EmailInvoice({ invoice, onClose, onSent }: { invoice: Invoice; onClose: () => void; onSent: (i: Invoice, to: string) => void }) {
  const { ws, user } = useWorkspace();
  const status = useApi<{ set_up: boolean; can_send: boolean }>("/email");
  const d = invoice.data;
  const due = new Date(`${d.due_date}T00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const from = d.seller.name || user.name;
  const [f, setF] = useState({
    to: d.customer.email,
    subject: `Invoice ${invoice.number} from ${from}`,
    message: `Hello ${d.customer.name},\n\n${invoice.status === "paid" ? `Here is a copy of invoice ${invoice.number} for ${invoice.total_text}, marked as paid.` : `Invoice ${invoice.number} for ${invoice.total_text} is attached. It is due on ${due}.`}\n\nThank you,\n${from}`,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const admin = user.admin_role === "it_admin";

  return (
    <Modal open onClose={onClose} title={`Email ${invoice.number}`} width="max-w-xl">
      {!status.data ? (
        status.error ? <ErrorNote>{status.error}</ErrorNote> : <Skeleton className="h-40" />
      ) : !status.data.can_send ? (
        <div className="space-y-6 text-[15px] leading-[1.6] text-muted">
          <p>
            {!status.data.set_up
              ? admin ? "Connect your mail server first. It takes the same details as any email app." : "Email isn't set up yet. Ask your administrator to connect a mail server."
              : "Only administrators can send email from modAI at the moment. Your administrator can change that."}
          </p>
          {admin ? <Link href="/admin?tab=email" className="site-cta">Set up email</Link> : <Button onClick={onClose}>Close</Button>}
        </div>
      ) : (
        <form
          className="space-y-5"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              onSent(await api<Invoice>(ws(`/invoices/${invoice.id}/email`), { method: "POST", body: f }), f.to);
            } catch (err: any) {
              setError(err.message);
              setBusy(false);
            }
          }}
        >
          <label className="block"><Label>To</Label><Input type="email" required value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
          <label className="block"><Label>Subject</Label><Input required maxLength={200} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></label>
          <label className="block"><Label>Message</Label><Textarea required rows={8} maxLength={5000} value={f.message} onChange={(e) => setF({ ...f, message: e.target.value })} /></label>
          <ErrorNote>{error}</ErrorNote>
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-[13.5px] text-muted">{invoice.number}.pdf is attached{invoice.status === "draft" ? ", and the draft becomes sent" : ""}.</p>
            <Button variant="primary" disabled={busy}>{busy ? "Sending…" : "Send"}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
