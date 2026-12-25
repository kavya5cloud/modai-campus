export type InvoiceStatus = "draft" | "sent" | "paid" | "void";
export type Party = { name: string; address: string; email: string; tax_id: string };
export type InvoiceItem = { description: string; quantity: string; unit: string; unit_price: string };

export type InvoiceData = {
  seller: Party;
  customer: Party;
  currency: string;
  issue_date: string;
  due_date: string;
  items: InvoiceItem[];
  discount_percent: string;
  discount_amount: string;
  tax_label: string;
  tax_rate: string;
  notes: string;
  payment_details: string;
};

export type InvoiceRow = {
  id: string;
  number: string;
  status: InvoiceStatus;
  customer_name: string;
  currency: string;
  total: string;
  total_text: string;
  issue_date: string;
  due_date: string;
  overdue: boolean;
  updated_at: string;
};

export type InvoiceSummary = { currency: string; outstanding: string; overdue: string; paid: string; has_overdue: boolean };

export type Invoice = InvoiceRow & { data: InvoiceData; totals: Record<"subtotal" | "discount" | "tax" | "total", string>; next_status: InvoiceStatus[] };

export type BillingProfile = Party & {
  payment_details: string;
  currency: string;
  tax_label: string;
  tax_rate: string;
  terms_days: number;
  prefix: string;
  workspace_name?: string;
};

export const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "AUD", "CAD", "CHF", "JPY", "SGD"];

/** "2027-01-31" as a date, without the time zone moving it to the day before. */
export function day(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

export function isoDay(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 18.000 -> 18. Amounts stay as text, so nothing is lost to floating point. */
export const trimZeros = (v: string) => (v.includes(".") ? v.replace(/\.?0+$/, "") : v);
