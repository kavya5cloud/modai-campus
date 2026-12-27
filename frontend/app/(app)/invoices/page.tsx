"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowUpRight, Download, Plus, ReceiptText, Sparkles } from "lucide-react";
import { useApi } from "@/lib/hooks";
import { day, type InvoiceRow, type InvoiceSummary } from "@/lib/invoices";
import { useWorkspace } from "@/lib/workspace";
import { BusinessDetails, InvoiceStatusBadge } from "@/components/InvoiceBits";
import { Button, EmptyState, ErrorNote, PageHeader, Skeleton, cx } from "@/components/ui";

const FILTERS = ["all", "draft", "sent", "overdue", "paid", "void"] as const;

export default function InvoicesPage() {
  const { ws, canEdit, isAdmin } = useWorkspace();
  const router = useRouter();
  const invoices = useApi<InvoiceRow[]>(ws("/invoices"));
  const summary = useApi<InvoiceSummary[]>(ws("/invoices/summary"));
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const [details, setDetails] = useState(false);
  const [ask, setAsk] = useState("");

  const all = invoices.data ?? [];
  const match = (i: InvoiceRow, f: (typeof FILTERS)[number]) => (f === "all" ? true : f === "overdue" ? i.overdue : i.status === f);
  const rows = all.filter((i) => match(i, filter));

  return (
    <div className="site-wrap py-10">
      <PageHeader
        title="Invoices"
        description="Describe the work and modAI writes the invoice, adds it up and makes the PDF."
        actions={
          <>
            {!!all.length && <a href={`/api${ws("/invoices/export.csv")}`} className="inline-flex h-11 items-center gap-1.5 px-4 text-[14px] font-medium text-muted hover:text-ink"><Download size={15} /> Export</a>}
            {isAdmin && <Button onClick={() => setDetails(true)}>Business details</Button>}
            {canEdit && <Button variant="primary" onClick={() => router.push("/invoices/new")}><Plus size={15} /> New invoice</Button>}
          </>
        }
      />
      {canEdit && (
        <form
          className="mb-14 flex flex-col gap-3 sm:flex-row"
          onSubmit={(e) => {
            e.preventDefault();
            const text = ask.trim();
            if (text) router.push(`/assistant?q=${encodeURIComponent(/\b(invoice|bill)\b/i.test(text) ? text : `Create an invoice for ${text}`)}`);
          }}
        >
          <div className="flex min-w-0 flex-1 items-center gap-3 border border-line-strong/80 bg-white/[0.03] px-4 transition-colors hover:border-line-strong focus-within:border-ink/70">
            <Sparkles size={16} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden />
            <input
              value={ask}
              onChange={(e) => setAsk(e.target.value)}
              aria-label="Describe an invoice"
              placeholder="Acme Corp, 10 hours of design at ₹2,000, 18% GST, due in 15 days"
              className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
            />
          </div>
          <Button className="!h-12" disabled={!ask.trim()}>Write it for me</Button>
        </form>
      )}
      <ErrorNote>{invoices.error}</ErrorNote>
      {invoices.loading && !invoices.data && [0, 1, 2].map((k) => <Skeleton key={k} className="mb-3 h-14" />)}
      {invoices.data?.length === 0 && (
        <EmptyState icon={<ReceiptText size={20} strokeWidth={1.4} />} title="No invoices yet" description={canEdit ? "Describe one above, or fill in the form yourself." : "Invoices made in this workspace will be listed here."} />
      )}
      {!!all.length && (
        <>
          {summary.data?.map((s) => (
            <dl key={s.currency} className="mb-3 grid border sm:grid-cols-3 border-line last-of-type:mb-12" aria-label={`Totals in ${s.currency}`}>
              {([["To be paid", s.outstanding, false], ["Overdue", s.overdue, s.has_overdue], ["Paid", s.paid, false]] as const).map(([label, value, alert]) => (
                <div key={label} className="flex min-w-0 items-baseline justify-between gap-4 border-line px-4 py-3 max-sm:border-t max-sm:first:border-t-0 sm:block sm:border-l sm:p-6 sm:first:border-l-0">
                  <dt className="text-[12.5px] text-muted">{label}</dt>
                  <dd className={cx("font-serif text-[clamp(18px,2.2vw,28px)] sm:mt-2 leading-tight tabular-nums [overflow-wrap:anywhere]", alert && "text-danger")}>{value}</dd>
                </div>
              ))}
            </dl>
          ))}
          <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Filter invoices">
            {FILTERS.filter((f) => f === "all" || all.some((i) => match(i, f))).map((f) => (
              <button
                key={f}
                onClick={() => setFilter(f)}
                aria-pressed={filter === f}
                className={cx("h-8 px-3 text-[12.5px] capitalize transition-colors", filter === f ? "bg-ink text-on-ink" : "bg-white/[0.03] text-muted ring-1 ring-line-strong hover:bg-white/[0.06] hover:text-ink")}
              >
                {f} <span className="ml-1 tabular-nums opacity-60">{all.filter((i) => match(i, f)).length}</span>
              </button>
            ))}
          </div>
          <ul className="border-t border-line">
            {rows.map((i) => (
              <li key={i.id} className="border-b border-line">
                <Link href={`/invoices/${i.id}`} className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1.5 py-5 transition-colors hover:bg-white/[0.02] sm:grid-cols-[8rem_minmax(0,1fr)_5rem_9rem_9rem_1rem] sm:px-2">
                  <span className="font-mono text-[12px] tracking-[0.06em] text-muted max-sm:order-3">{i.number}</span>
                  <span className="truncate font-serif text-[1.35rem] leading-tight">{i.customer_name}</span>
                  <span className="max-sm:order-4 max-sm:justify-self-end"><InvoiceStatusBadge invoice={i} /></span>
                  <span className="text-[13px] text-muted max-sm:hidden">Due {day(i.due_date)}</span>
                  <span className="text-right text-[16px] font-medium tabular-nums">{i.total_text}</span>
                  <ArrowUpRight size={16} strokeWidth={1.4} className="text-faint transition-colors group-hover:text-ink max-sm:hidden" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <BusinessDetails open={details} onClose={() => setDetails(false)} />
    </div>
  );
}
