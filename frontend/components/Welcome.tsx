"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Briefcase, Building2, Code, Factory, FileText, GraduationCap, HeartHandshake, HeartPulse, Palette, Shapes, ShoppingBag, Upload, Utensils } from "lucide-react";
import { api, type Source, type Workspace } from "@/lib/api";
import { EMPTY, KINDS, SIZES, fields, suggestions, type Business, type BusinessFields } from "@/lib/business";
import { useApi } from "@/lib/hooks";
import type { BillingProfile } from "@/lib/invoices";
import { ACCEPT, uploadFiles } from "@/lib/upload";
import { useWorkspace } from "@/lib/workspace";
import { Aurora } from "./Aurora";
import { LogoPicker } from "./BusinessLogo";
import { CurrencySelect } from "./InvoiceBits";
import { BrandLogo } from "./Logo";
import { StatusBadge } from "./StatusBadge";
import { Button, ErrorNote, Input, Label, Spinner, Textarea, cx } from "./ui";

const ICONS: Record<string, typeof Palette> = {
  agency: Palette, services: Briefcase, software: Code, shop: ShoppingBag, food: Utensils, making: Factory,
  building: Building2, health: HeartPulse, education: GraduationCap, nonprofit: HeartHandshake, other: Shapes,
};

const STEPS = ["Name", "Business", "Details", "Look", "Documents", "Ask"];
const big = "!h-14 !px-4 !text-[18px]";
const text = "!px-4 !py-3 !text-[16px] leading-[1.5]";

/** People in India almost always bill in rupees; everyone else can pick. */
const localCurrency = () => (/^Asia\/(Kolkata|Calcutta)$/.test(Intl.DateTimeFormat().resolvedOptions().timeZone) ? "INR" : "");

export function Welcome() {
  const { ws, workspace, workspaces, user, business, businessError, setBusiness, isAdmin, refresh, enterWorkspace } = useWorkspace();
  const router = useRouter();
  const [step, setStepState] = useState(0);
  const [f, setF] = useState<BusinessFields>(EMPTY);
  const [bill, setBill] = useState<BillingProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const set = (patch: Partial<BusinessFields>) => setF((cur) => ({ ...cur, ...patch }));
  const kind = KINDS[f.kind] ?? KINDS.other;

  // Pick up earlier answers once per workspace; what is being typed is never replaced.
  const loaded = useRef("");
  useEffect(() => {
    if (!business || loaded.current) return;
    loaded.current = business.workspace_id;
    setF(fields(business));
  }, [business]);

  // The step is in the address, so the browser's Back button and a refresh both work.
  useEffect(() => {
    const read = () => setStepState(Math.min(STEPS.length - 1, Math.max(0, Number(new URLSearchParams(window.location.search).get("step") || 1) - 1 || 0)));
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  function setStep(n: number) {
    window.history.pushState(null, "", `/start?step=${n + 1}`);
    setStepState(n);
    setError("");
    window.scrollTo(0, 0);
  }
  // Screen readers hear the new question, unless a field has already taken the focus.
  const seen = useRef(0);
  useEffect(() => {
    if (seen.current !== step && document.activeElement === document.body) heading.current?.focus({ preventScroll: true });
    seen.current = step;
  }, [step]);

  useEffect(() => {
    if (step !== 3 || !isAdmin) return;
    api<BillingProfile>(ws("/invoices/profile"))
      .then((p) => setBill({ ...p, name: p.name || f.name, currency: !p.address && !p.tax_id && p.currency === "USD" ? localCurrency() || p.currency : p.currency }))
      .catch((e) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, ws]);

  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await work();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  }

  /** A team needs a workspace that others can join. A new account only has a private one, so make it here. */
  async function home(): Promise<string> {
    if (workspace.kind === "personal" && workspaces.length === 1 && business?.empty && f.size && f.size !== "1") {
      const made = await api<Workspace>("/workspaces", { method: "POST", body: { name: f.name.trim(), kind: "team" } });
      await refresh();
      enterWorkspace(made.id);
      return `/workspaces/${made.id}`;
    }
    if (workspace.kind === "personal" && /'s workspace$/.test(workspace.name)) {
      await api(ws(), { method: "PATCH", body: { name: f.name.trim() } });
      await refresh();
    }
    return ws();
  }

  const save = (path: string, status: "started" | "done" = "started") => api<Business>(`${path}/business`, { method: "PUT", body: { ...fields(f), status } }).then(setBusiness);

  const next = () =>
    attempt(async () => {
      if (step === 0) await save(await home());
      if (step === 1 || step === 2) await save(ws());
      if (step === 3 && bill) {
        const { workspace_name: _, ...body } = bill;
        const label = body.tax_id && body.currency === "INR" && body.tax_label === "Tax" ? "GST" : body.tax_label;
        await api(ws("/invoices/profile"), { method: "PUT", body: { ...body, tax_label: label, tax_rate: body.tax_rate || "0" } });
      }
      if (step === 4) await save(ws(), "done");
      setStep(step + 1);
    });

  const leave = () =>
    attempt(async () => {
      if (isAdmin && business?.status !== "done") setBusiness(await api<Business>(ws("/business/skip"), { method: "POST" }));
      router.push("/");
    });

  if (!isAdmin) {
    return (
      <Frame>
        <h1 className="site-h2 !text-[clamp(34px,5vw,60px)]">You&apos;re all set</h1>
        <p className="mt-5 max-w-[34em] text-[17px] leading-[1.55] text-muted">An administrator looks after the business details for {workspace.name}.</p>
        <div className="mt-9 flex flex-wrap gap-3"><Link href="/guide" className="site-cta">Read the guide</Link><Link href="/" className="inline-flex min-h-[46px] items-center px-5 text-[15px] text-muted hover:text-white">Go to modAI</Link></div>
      </Frame>
    );
  }
  if (!business) return <Frame>{businessError ? <><ErrorNote>{businessError}</ErrorNote><Link href="/" className="site-cta mt-6">Go to modAI</Link></> : <Spinner />}</Frame>;

  const title = [
    `Welcome, ${user.name.split(" ")[0]}`,
    "What kind of business is it?",
    `What does ${f.name || "your business"} do?`,
    "Make it look like yours",
    "Give modAI something to read",
    "Ask your first question",
  ][step];
  const lead = [
    "A few short questions, so modAI understands your business from the start. You can change every answer later.",
    "This sets the examples and suggestions you will see.",
    "Write it the way you would tell a new colleague. The assistant reads this before every answer.",
    "Your logo and details appear on invoices. Everything here is optional.",
    "Add the documents people ask you about most. Two or three are enough to begin.",
    "modAI looks through what you added and shows where each answer comes from.",
  ][step];
  const ready = [!!f.name.trim() && !!f.size, !!f.kind && (f.kind !== "other" || !!f.kind_other.trim()), true, !!bill, true][step];

  return (
    <Frame
      step={step}
      onStep={(n) => setStep(n)}
      aside={<button type="button" disabled={busy} onClick={leave} className="min-h-11 text-[14px] text-[#d9d8d4] hover:text-white">{business.status === "done" ? "Close" : "Skip for now"}</button>}
    >
      <form
        key={step}
        className="page-in"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready && !busy) next();
        }}
      >
        <h1 ref={heading} tabIndex={-1} className="site-h2 !text-[clamp(34px,5vw,60px)] outline-none">{title}</h1>
        <p className="mt-5 max-w-[36em] text-[17px] leading-[1.55] text-white/80">{lead}</p>

        <div className="mt-10 space-y-7">
          {step === 0 && (
            <>
              <label className="block max-w-xl"><Label>What is your business called?</Label><Input autoFocus required maxLength={200} autoComplete="organization" className={big} value={f.name} onChange={(e) => set({ name: e.target.value })} /></label>
              <fieldset>
                <legend><Label>How many people work there?</Label></legend>
                <div className="grid max-w-xl grid-cols-2 gap-2 sm:grid-cols-4">
                  {SIZES.map(([k, label]) => <Choice key={k} name="size" checked={f.size === k} onChange={() => set({ size: k })}>{label}</Choice>)}
                </div>
              </fieldset>
            </>
          )}

          {step === 1 && (
            <>
              <fieldset>
                <legend className="sr-only">Kind of business</legend>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {Object.entries(KINDS).map(([k, x]) => {
                    const Icon = ICONS[k];
                    return <Choice key={k} name="kind" tall checked={f.kind === k} onChange={() => set({ kind: k })}><Icon size={20} strokeWidth={1.5} aria-hidden /> {x.label}</Choice>;
                  })}
                </div>
              </fieldset>
              {f.kind === "other" && <label className="page-in block max-w-xl"><Label>What would you call it?</Label><Input autoFocus required maxLength={80} className={big} value={f.kind_other} onChange={(e) => set({ kind_other: e.target.value })} /></label>}
            </>
          )}

          {step === 2 && (
            <div className="max-w-2xl space-y-7">
              <label className="block"><Label>In a sentence or two</Label><Textarea autoFocus rows={3} maxLength={1500} className={text} placeholder={kind.about} value={f.about} onChange={(e) => set({ about: e.target.value })} /></label>
              <label className="block"><Label>Who are your customers?</Label><Textarea rows={2} maxLength={500} className={text} placeholder={kind.customers} value={f.customers} onChange={(e) => set({ customers: e.target.value })} /></label>
              <label className="block"><Label hint="names, short forms, jargon">Words only your team uses</Label><Textarea rows={2} maxLength={1500} className={text} placeholder="KT means the Kolkata warehouse." value={f.words} onChange={(e) => set({ words: e.target.value })} /></label>
            </div>
          )}

          {step === 3 && (
            <div className="grid gap-x-10 gap-y-8 lg:grid-cols-2">
              <div><Label>Logo</Label><LogoPicker /></div>
              {bill ? (
                <div className="space-y-5">
                  <label className="block"><Label>Address</Label><Textarea rows={3} maxLength={1000} className={text} value={bill.address} onChange={(e) => setBill({ ...bill, address: e.target.value })} /></label>
                  <div className="grid grid-cols-2 gap-4">
                    <label className="block"><Label>Currency</Label><CurrencySelect value={bill.currency} onChange={(currency) => setBill({ ...bill, currency })} /></label>
                    <label className="block"><Label hint={bill.currency === "INR" ? "GSTIN" : undefined}>Tax number</Label><Input maxLength={60} value={bill.tax_id} onChange={(e) => setBill({ ...bill, tax_id: e.target.value })} /></label>
                  </div>
                </div>
              ) : !error && <Spinner />}
            </div>
          )}

          {step === 4 && <Documents wanted={kind.files} />}
          {step === 5 && <FirstQuestion business={f} />}
        </div>

        <div className="mt-6"><ErrorNote>{error}</ErrorNote></div>
        {step < 5 ? (
          <div className="mt-8 flex items-center gap-3">
            {step > 0 && <Button type="button" variant="ghost" className="!px-3" onClick={() => setStep(step - 1)}><ArrowLeft size={16} /> Back</Button>}
            <Button variant="primary" className="min-w-36" disabled={!ready || busy}>{busy ? "Saving…" : "Continue"}</Button>
          </div>
        ) : (
          <div className="mt-10 flex flex-wrap gap-x-7 gap-y-2 text-[15px] text-muted">
            <Link href="/guide" className="py-2 hover:text-white">See what else modAI can do</Link>
            {workspace.kind !== "personal" && <Link href="/settings?tab=workspace" className="py-2 hover:text-white">Invite your team</Link>}
            <Link href="/" className="py-2 hover:text-white">Go to the home screen</Link>
          </div>
        )}
      </form>
    </Frame>
  );
}

function Frame({ children, step, onStep, aside }: { children: React.ReactNode; step?: number; onStep?: (n: number) => void; aside?: React.ReactNode }) {
  return (
    <div className="relative isolate min-h-svh overflow-clip bg-[radial-gradient(ellipse_at_50%_0,#1e1e1e,#161616_60%)] text-white">
      <div aria-hidden className="app-light -z-10"><Aurora seed="dusk2" palette={0} freq={2.1} direct className="absolute inset-0" /></div>
      <header className="mx-auto flex h-[76px] w-[calc(100%-var(--gutter)*2)] items-center justify-between"><span className="flex"><BrandLogo height={24} /></span>{aside}</header>
      <main className="mx-auto w-[calc(100%-var(--gutter)*2)] max-w-[860px] pb-24 pt-[clamp(20px,6svh,64px)]">
        {step !== undefined && (
          <nav aria-label="Set-up steps" className="mb-10 max-w-xl">
            <p className="mb-3 text-[13px] text-white/75" aria-live="polite">Step {step + 1} of {STEPS.length}</p>
            <ol className="flex gap-1.5">
              {STEPS.map((label, i) => (
                <li key={label} className="flex-1">
                  <button type="button" disabled={i >= step} onClick={() => onStep?.(i)} aria-current={i === step ? "step" : undefined} aria-label={i < step ? `Back to step ${i + 1}, ${label}` : `Step ${i + 1}, ${label}`} className="group block w-full py-2">
                    <span className={cx("block h-[3px] transition-colors duration-500", i <= step ? "bg-white" : "bg-white/20", i < step && "group-hover:bg-white/70")} />
                  </button>
                </li>
              ))}
            </ol>
          </nav>
        )}
        {children}
      </main>
    </div>
  );
}

function Choice({ name, checked, onChange, tall, children }: { name: string; checked: boolean; onChange: () => void; tall?: boolean; children: React.ReactNode }) {
  return (
    <label className={cx("flex cursor-pointer border text-[15px] transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent", tall ? "min-h-[92px] flex-col justify-between gap-4 p-4" : "h-12 items-center justify-center px-3", checked ? "border-white bg-white text-on-ink" : "border-white/25 bg-[#121212]/40 hover:border-white/60")}>
      <input type="radio" name={name} className="sr-only" checked={checked} onChange={onChange} />
      {children}
    </label>
  );
}

function Documents({ wanted }: { wanted: string[] }) {
  const { ws } = useWorkspace();
  const sources = useApi<Source[]>(ws("/knowledge/sources"), { poll: 2500 });
  const limit = useApi<{ max_upload_mb: number }>("/auth/providers");
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [examples, setExamples] = useState(false);
  const [error, setError] = useState("");

  async function add(list: FileList | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    setBusy(true);
    setError(await uploadFiles(ws("/knowledge/sources"), files, { visibility: "workspace" }, sources.reload));
    setBusy(false);
  }

  return (
    <div className="max-w-2xl">
      <p className="mb-4 text-[15px] text-muted">Good ones to start with: <span className="text-white">{wanted.join(", ")}</span>.</p>
      <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" aria-label="Documents" onChange={(e) => (add(e.target.files), (e.target.value = ""))} />
      <button
        type="button"
        onClick={() => input.current?.click()}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => (e.preventDefault(), setOver(false), add(e.dataTransfer.files))}
        className={cx("flex w-full flex-col items-center gap-2 border border-dashed px-5 py-10 transition-colors", over ? "border-white bg-white/[0.08]" : "border-white/30 bg-[#121212]/30 hover:border-white/60")}
      >
        {busy ? <Spinner /> : <Upload size={20} strokeWidth={1.5} aria-hidden />}
        <span className="text-[16px]">{busy ? "Uploading…" : "Drop files here, or click to choose"}</span>
        <span className="text-[13.5px] text-muted">PDF, Word, text, CSV or web pages, up to {limit.data?.max_upload_mb ?? 4} MB each</span>
      </button>
      <ErrorNote>{error}</ErrorNote>
      {!!sources.data?.length && (
        <ul className="mt-5 border-t border-white/15">
          {sources.data.map((s) => (
            <li key={s.id} className="flex items-center gap-3 border-b border-white/15 py-3 text-[15px]"><FileText size={16} strokeWidth={1.5} className="shrink-0 text-muted" aria-hidden /><span className="min-w-0 flex-1 truncate">{s.filename ?? s.title}</span><StatusBadge s={s} /></li>
          ))}
        </ul>
      )}
      {!sources.data?.length && (
        <p className="mt-5 text-[15px] text-muted">
          {examples ? "Three example pages are ready. You can delete them later." : <>Nothing to hand? <button type="button" className="text-white underline underline-offset-4" onClick={() => api(ws("/examples"), { method: "POST" }).then(() => setExamples(true)).catch((e) => setError(e.message))}>Use three example pages</button> to try it out.</>}
        </p>
      )}
    </div>
  );
}

function FirstQuestion({ business }: { business: BusinessFields }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const ask = (text: string) => text.trim() && router.push(`/assistant?q=${encodeURIComponent(text)}`);
  return (
    <div className="max-w-2xl">
      <div className="flex border border-white/25 bg-[#121212]/55 focus-within:border-white/70">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), ask(q))} aria-label="Your question" placeholder={`Ask anything about ${business.name || "your business"}`} className="min-w-0 flex-1 bg-transparent px-5 text-[16px] outline-none placeholder:text-white/65" />
        <button type="button" onClick={() => ask(q)} className="site-cta m-1.5">Ask</button>
      </div>
      <ul className="mt-7 border-t border-white/15">
        {[...(business.about ? [`What does ${business.name} do, and who are our customers?`] : []), ...suggestions(business).slice(0, 3)].map((s) => (
          <li key={s}><button type="button" onClick={() => ask(s)} className="group flex w-full items-center justify-between gap-4 border-b border-white/15 py-4 text-left text-[16px] text-muted hover:text-white">{s}<ArrowUpRight size={16} strokeWidth={1.4} className="shrink-0" aria-hidden /></button></li>
        ))}
      </ul>
    </div>
  );
}
