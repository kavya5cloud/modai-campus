"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, Copy, Download, Mail, Plus, Trash2, X } from "lucide-react";
import { api } from "@/lib/api";
import { isoDay, trimZeros, type BillingProfile, type Invoice, type InvoiceData, type InvoiceItem, type InvoiceStatus, type Party } from "@/lib/invoices";
import { useWorkspace } from "@/lib/workspace";
import { EmailInvoice } from "@/components/EmailInvoice";
import { CurrencySelect, Field, InvoiceStatusBadge } from "@/components/InvoiceBits";
import { Button, ErrorNote, Input, Spinner, Textarea, cx } from "@/components/ui";

const BLANK_ITEM: InvoiceItem = { description: "", quantity: "1", unit: "", unit_price: "" };
const ACTIONS: Record<InvoiceStatus, string> = { sent: "Mark as sent", paid: "Mark as paid", draft: "Back to draft", void: "Void" };

/** Trailing zeros go, so 18.000 is easy to edit. */
function editable(d: InvoiceData): InvoiceData {
  return {
    ...d,
    discount_percent: trimZeros(d.discount_percent),
    discount_amount: trimZeros(d.discount_amount),
    tax_rate: trimZeros(d.tax_rate),
    items: d.items.map((i) => ({ ...i, quantity: trimZeros(i.quantity) })),
  };
}

export default function InvoicePage() {
  const { id } = useParams<{ id: string }>();
  const { ws, canEdit } = useWorkspace();
  const router = useRouter();
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [form, setForm] = useState<InvoiceData | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [emailing, setEmailing] = useState(false);
  const [sentTo, setSentTo] = useState("");
  const isNew = id === "new";

  const show = useCallback((inv: Invoice) => {
    setInvoice(inv);
    setForm(editable(inv.data));
    setDirty(false);
  }, []);

  useEffect(() => {
    if (!isNew) {
      api<Invoice>(ws(`/invoices/${id}`)).then(show).catch((e) => setError(e.message));
      return;
    }
    api<BillingProfile>(ws("/invoices/profile"))
      .then((p) => {
        const due = new Date();
        due.setDate(due.getDate() + p.terms_days);
        setForm({
          seller: { name: p.name || p.workspace_name || "", address: p.address, email: p.email, tax_id: p.tax_id },
          customer: { name: "", address: "", email: "", tax_id: "" },
          currency: p.currency, issue_date: isoDay(new Date()), due_date: isoDay(due), items: [BLANK_ITEM],
          discount_percent: "0", discount_amount: "0", tax_label: p.tax_label, tax_rate: trimZeros(p.tax_rate), notes: "", payment_details: p.payment_details,
        });
      })
      .catch((e) => setError(e.message));
  }, [id, isNew, show, ws]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const editing = canEdit && (isNew || invoice?.status === "draft");
  const set = (patch: Partial<InvoiceData>) => {
    setForm((f) => f && { ...f, ...patch });
    setDirty(true);
  };
  const party = (key: "seller" | "customer", patch: Partial<Party>) => form && set({ [key]: { ...form[key], ...patch } });
  const item = (n: number, patch: Partial<InvoiceItem>) => form && set({ items: form.items.map((i, k) => (k === n ? { ...i, ...patch } : i)) });

  async function run(f: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await f();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function save(): Promise<Invoice> {
    const num = (v: string) => v.replace(/[,\s]/g, "") || "0";
    const f = form!;
    const items = f.items.filter((i) => i.description.trim() || i.unit_price.trim());
    if (!f.customer.name.trim()) throw new Error("Add the customer's name.");
    if (!items.length) throw new Error("Add at least one item.");
    if (items.some((i) => !i.description.trim() || !i.unit_price.trim())) throw new Error("Each item needs a description and a price.");
    const body = {
      ...f, tax_rate: num(f.tax_rate), discount_percent: num(f.discount_percent), discount_amount: num(f.discount_amount),
      items: items.map((i) => ({ ...i, quantity: num(i.quantity), unit_price: num(i.unit_price) })),
    };
    const inv = await api<Invoice>(ws(isNew ? "/invoices" : `/invoices/${id}`), { method: isNew ? "POST" : "PUT", body });
    show(inv);
    if (isNew) router.replace(`/invoices/${inv.id}`);
    return inv;
  }

  if (!form) return <div className="site-wrap py-16">{error ? <ErrorNote>{error}</ErrorNote> : <Spinner />}</div>;
  const pdf = invoice && `/api${ws(`/invoices/${invoice.id}/pdf`)}`;

  return (
    <div className="site-wrap py-10">
      <Link href="/invoices" className="inline-flex items-center gap-2 text-[13px] text-muted hover:text-ink"><ArrowLeft size={14} /> Invoices</Link>
      <div className="mb-10 mt-6 flex flex-wrap items-end justify-between gap-6 border-b border-white/20 pb-8">
        <div>
          <h1 className="font-serif text-[clamp(38px,5vw,64px)] leading-none !tracking-[-0.05em]">{invoice?.number ?? "New invoice"}</h1>
          {invoice && (
            <p className="mt-4 flex flex-wrap items-center gap-3 text-[15px] text-white/80">
              <InvoiceStatusBadge invoice={invoice} /> {invoice.customer_name} · {invoice.total_text}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canEdit && invoice?.next_status.map((s) => (
            <Button
              key={s}
              variant={s === "void" ? "ghost" : "secondary"}
              disabled={busy}
              onClick={() => {
                if (s === "void" && !confirm(`Void ${invoice.number}? This can't be undone.`)) return;
                run(async () => {
                  if (dirty) await save();
                  show(await api<Invoice>(ws(`/invoices/${invoice.id}/status`), { method: "POST", body: { status: s } }));
                });
              }}
            >
              {ACTIONS[s]}
            </Button>
          ))}
          {canEdit && invoice && (
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => run(async () => {
                if (dirty) await save();
                const copy = await api<Invoice>(ws(`/invoices/${invoice.id}/duplicate`), { method: "POST" });
                router.push(`/invoices/${copy.id}`);
              })}
            >
              <Copy size={14} /> Duplicate
            </Button>
          )}
          {canEdit && invoice && invoice.status !== "void" && (
            <Button disabled={busy} onClick={() => run(async () => { if (dirty) await save(); setSentTo(""); setEmailing(true); })}>
              <Mail size={15} /> Email
            </Button>
          )}
          {pdf && (
            <Button variant="primary" disabled={busy} onClick={() => run(async () => { if (dirty) await save(); window.location.href = pdf; })}>
              <Download size={15} /> Download PDF
            </Button>
          )}
        </div>
      </div>
      {error && <div className="mb-6"><ErrorNote>{error}</ErrorNote></div>}
      {sentTo && <p role="status" className="pop-in mb-6 rounded-[3px] bg-accent-soft px-4 py-3 text-[14.5px] text-accent-strong">{invoice?.number} is on its way to {sentTo}.</p>}
      {emailing && invoice && <EmailInvoice invoice={invoice} onClose={() => setEmailing(false)} onSent={(i, to) => { show(i); setSentTo(to); setEmailing(false); }} />}

      <div className={cx("grid items-start gap-12", invoice && editing && "xl:grid-cols-[minmax(0,1fr)_minmax(0,34rem)]", invoice && !editing && "mx-auto max-w-3xl")}>
        {editing && (
          <form className="space-y-10" onSubmit={(e) => { e.preventDefault(); run(async () => void (await save())); }}>
            <section className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
              <Field label="Customer"><Input value={form.customer.name} onChange={(e) => party("customer", { name: e.target.value })} /></Field>
              <Field label="Customer email"><Input type="email" value={form.customer.email} onChange={(e) => party("customer", { email: e.target.value })} /></Field>
              <Field label="Customer address"><Textarea rows={3} value={form.customer.address} onChange={(e) => party("customer", { address: e.target.value })} /></Field>
              <Field label="Customer tax number"><Input value={form.customer.tax_id} onChange={(e) => party("customer", { tax_id: e.target.value })} /></Field>
            </section>
            <section className="grid grid-cols-2 gap-5 sm:grid-cols-3">
              <Field label="Invoice date"><Input type="date" value={form.issue_date} onChange={(e) => set({ issue_date: e.target.value })} /></Field>
              <Field label="Due"><Input type="date" value={form.due_date} onChange={(e) => set({ due_date: e.target.value })} /></Field>
              <Field label="Currency"><CurrencySelect value={form.currency} onChange={(currency) => set({ currency })} /></Field>
            </section>
            <section>
              <h2 className="meta mb-4 text-muted">Items</h2>
              <ul className="space-y-5">
                {form.items.map((i, n) => (
                  <li key={n} className="grid grid-cols-[1fr_1fr_1.4fr_2rem] gap-2 sm:grid-cols-[minmax(0,1fr)_5rem_6rem_8rem_2rem]">
                    <Input className="max-sm:col-span-4" aria-label={`Item ${n + 1} description`} placeholder="Description" value={i.description} onChange={(e) => item(n, { description: e.target.value })} />
                    <Input inputMode="decimal" aria-label={`Item ${n + 1} quantity`} placeholder="Qty" value={i.quantity} onChange={(e) => item(n, { quantity: e.target.value })} />
                    <Input aria-label={`Item ${n + 1} unit`} placeholder="Unit" value={i.unit} onChange={(e) => item(n, { unit: e.target.value })} />
                    <Input inputMode="decimal" className="text-right tabular-nums" aria-label={`Item ${n + 1} price`} placeholder="Price" value={i.unit_price} onChange={(e) => item(n, { unit_price: e.target.value })} />
                    <button type="button" disabled={form.items.length === 1} onClick={() => set({ items: form.items.filter((_, k) => k !== n) })} className="flex h-10 items-center justify-center text-faint hover:text-ink disabled:opacity-30" aria-label={`Remove item ${n + 1}`}>
                      <X size={15} />
                    </button>
                  </li>
                ))}
              </ul>
              <Button type="button" size="sm" variant="ghost" className="mt-3" onClick={() => set({ items: [...form.items, BLANK_ITEM] })}><Plus size={13} /> Add item</Button>
            </section>
            <section className="grid grid-cols-2 gap-5 sm:grid-cols-4">
              <Field label="Tax name"><Input value={form.tax_label} onChange={(e) => set({ tax_label: e.target.value })} /></Field>
              <Field label="Tax %"><Input inputMode="decimal" value={form.tax_rate} onChange={(e) => set({ tax_rate: e.target.value })} /></Field>
              <Field label="Discount %"><Input inputMode="decimal" value={form.discount_percent} onChange={(e) => set({ discount_percent: e.target.value })} /></Field>
              <Field label="Discount"><Input inputMode="decimal" value={form.discount_amount} onChange={(e) => set({ discount_amount: e.target.value })} /></Field>
            </section>
            <section className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
              <Field label="From"><Input value={form.seller.name} onChange={(e) => party("seller", { name: e.target.value })} /></Field>
              <Field label="Your tax number"><Input value={form.seller.tax_id} onChange={(e) => party("seller", { tax_id: e.target.value })} /></Field>
              <Field label="Your address"><Textarea rows={3} value={form.seller.address} onChange={(e) => party("seller", { address: e.target.value })} /></Field>
              <Field label="Payment details"><Textarea rows={3} value={form.payment_details} onChange={(e) => set({ payment_details: e.target.value })} /></Field>
              <Field label="Notes" className="block sm:col-span-2"><Textarea rows={2} value={form.notes} onChange={(e) => set({ notes: e.target.value })} /></Field>
            </section>
            <div className="flex items-center gap-3">
              <Button variant="primary" disabled={busy || (!dirty && !isNew)}>{busy ? "Saving…" : isNew ? "Create invoice" : dirty ? "Save changes" : "Saved"}</Button>
              {invoice && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    if (!confirm(`Delete draft ${invoice.number}?`)) return;
                    run(async () => {
                      await api(ws(`/invoices/${invoice.id}`), { method: "DELETE" });
                      router.push("/invoices");
                    });
                  }}
                >
                  <Trash2 size={14} /> Delete draft
                </Button>
              )}
            </div>
          </form>
        )}
        {invoice && (
          <figure className={cx(editing && "xl:sticky xl:top-6")}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/api${ws(`/invoices/${invoice.id}/preview.png`)}?v=${encodeURIComponent(invoice.updated_at + invoice.status)}`} alt={`${invoice.number} as it prints`} className={cx("aspect-[210/297] w-full bg-white transition-opacity", dirty && "opacity-50")} />
            <figcaption className="mt-3 text-[13px] text-muted">{dirty ? "Save your changes to update the preview." : "Exactly as it prints."}</figcaption>
          </figure>
        )}
      </div>
    </div>
  );
}
