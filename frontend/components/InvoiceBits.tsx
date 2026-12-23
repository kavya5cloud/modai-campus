"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { CURRENCIES, trimZeros, type BillingProfile, type InvoiceRow } from "@/lib/invoices";
import { useWorkspace } from "@/lib/workspace";
import { Badge, Button, ErrorNote, Input, Label, Modal, Select, Spinner, Textarea } from "@/components/ui";

export function InvoiceStatusBadge({ invoice }: { invoice: Pick<InvoiceRow, "status" | "overdue"> }) {
  if (invoice.overdue) return <Badge tone="danger">Overdue</Badge>;
  return <Badge tone={invoice.status === "paid" ? "accent" : invoice.status === "sent" ? "warn" : "neutral"}>{invoice.status}</Badge>;
}

export function Field({ label, hint, className, children }: { label: string; hint?: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={className ?? "block"}>
      <Label hint={hint}>{label}</Label>
      {children}
    </label>
  );
}

export function CurrencySelect({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const list = CURRENCIES.includes(value) ? CURRENCIES : [value, ...CURRENCIES];
  return (
    <Select className="w-full" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      {list.map((c) => (
        <option key={c}>{c}</option>
      ))}
    </Select>
  );
}

/** Who the invoices come from, and the defaults for new ones. */
export function BusinessDetails({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { ws } = useWorkspace();
  const [p, setP] = useState<BillingProfile | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError("");
    api<BillingProfile>(ws("/invoices/profile"))
      .then((d) => setP({ ...d, tax_rate: trimZeros(d.tax_rate) }))
      .catch((e) => setError(e.message));
  }, [open, ws]);

  const set = (patch: Partial<BillingProfile>) => setP((cur) => cur && { ...cur, ...patch });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!p) return;
    setSaving(true);
    setError("");
    const { workspace_name: _, ...body } = p;
    try {
      await api(ws("/invoices/profile"), { method: "PUT", body: { ...body, tax_rate: body.tax_rate || "0", terms_days: Number(body.terms_days) || 0 } });
      onClose();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Business details" width="max-w-2xl">
      {!p ? (
        error ? <ErrorNote>{error}</ErrorNote> : <Spinner />
      ) : (
        <form onSubmit={save} className="max-h-[68vh] space-y-5 overflow-y-auto pr-1">
          <p className="text-sm leading-relaxed text-muted">These appear on every new invoice, including the ones the assistant makes.</p>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Business name"><Input value={p.name} placeholder={p.workspace_name} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Field label="Email"><Input type="email" value={p.email} onChange={(e) => set({ email: e.target.value })} /></Field>
            <Field label="Address"><Textarea rows={3} value={p.address} onChange={(e) => set({ address: e.target.value })} /></Field>
            <Field label="Payment details" hint="bank or UPI"><Textarea rows={3} value={p.payment_details} onChange={(e) => set({ payment_details: e.target.value })} /></Field>
            <Field label="Tax number" hint="such as a GSTIN"><Input value={p.tax_id} onChange={(e) => set({ tax_id: e.target.value })} /></Field>
            <Field label="Currency"><CurrencySelect value={p.currency} onChange={(currency) => set({ currency })} /></Field>
          </div>
          <div className="grid grid-cols-2 gap-5 sm:grid-cols-4">
            <Field label="Tax name"><Input value={p.tax_label} onChange={(e) => set({ tax_label: e.target.value })} /></Field>
            <Field label="Tax %"><Input inputMode="decimal" value={p.tax_rate} onChange={(e) => set({ tax_rate: e.target.value })} /></Field>
            <Field label="Days to pay"><Input type="number" min={0} max={365} value={p.terms_days} onChange={(e) => set({ terms_days: Number(e.target.value) })} /></Field>
            <Field label="Prefix"><Input value={p.prefix} onChange={(e) => set({ prefix: e.target.value })} /></Field>
          </div>
          <ErrorNote>{error}</ErrorNote>
          <div className="flex justify-end">
            <Button variant="primary" disabled={saving}>{saving ? "Saving…" : "Save details"}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
