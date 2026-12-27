"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Badge, Button, Card, ErrorNote, Input, Label, Select, Skeleton } from "@/components/ui";

type Email = { host: string; port: number; security: "tls" | "starttls" | "none"; username: string; from_address: string; from_name: string; everyone: boolean };
type Out = { email: (Email & { has_password: boolean }) | null; tested?: string };

const PRESETS: Record<string, { name: string; host: string; port: number; security: Email["security"]; help: string }> = {
  gmail: { name: "Gmail or Google Workspace", host: "smtp.gmail.com", port: 465, security: "tls", help: "Create an app password in your Google account, under Security. Your normal password won't work." },
  outlook: { name: "Microsoft 365", host: "smtp.office365.com", port: 587, security: "starttls", help: "Your Microsoft administrator has to allow SMTP sign-in for this mailbox." },
  zoho: { name: "Zoho Mail", host: "smtp.zoho.com", port: 465, security: "tls", help: "With two-step sign-in, use an app password. Accounts in India use smtp.zoho.in." },
  own: { name: "Your own mail server", host: "", port: 587, security: "starttls", help: "A mail server on your own network keeps messages between colleagues on your premises." },
};
const presetOf = (host: string) => Object.keys(PRESETS).find((k) => PRESETS[k].host === host) ?? "own";
const BLANK = { ...PRESETS.gmail, username: "", password: "", from_address: "", from_name: "", everyone: false };

export function EmailConnection() {
  const conn = useApi<Out>("/admin/email");
  const [preset, setPreset] = useState("gmail");
  const [f, setF] = useState({ host: BLANK.host, port: BLANK.port, security: BLANK.security, username: "", password: "", from_address: "", from_name: "", everyone: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tested, setTested] = useState("");
  const saved = conn.data?.email;

  useEffect(() => {
    if (!saved) return;
    const { has_password: _, ...rest } = saved;
    setF({ ...rest, password: "" });
    setPreset(presetOf(saved.host));
  }, [saved]);

  if (!conn.data) return conn.error ? <ErrorNote>{conn.error}</ErrorNote> : <Skeleton className="h-64" />;
  const keeps = !!saved?.has_password && saved.host === f.host && saved.port === f.port && saved.security === f.security && saved.username === f.username;

  async function run(call: () => Promise<Out>) {
    setBusy(true);
    setError("");
    setTested("");
    try {
      const out = await call();
      conn.setData(out);
      setTested(out.tested ?? "");
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  }

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <Card className="p-6 sm:p-8">
        <h2 className="font-serif text-[1.35rem] leading-tight">Email</h2>
        <p className="mt-3 flex flex-wrap items-center gap-2 text-[14px] text-muted">
          {saved ? <><Badge tone="accent">Connected</Badge> Sending from {saved.from_address}</> : <><Badge tone="warn">Not connected</Badge> Invoices and invitations can&apos;t be emailed yet.</>}
        </p>
        <form className="mt-8 space-y-5" onSubmit={(e) => { e.preventDefault(); run(() => api("/admin/email", { method: "PUT", body: { ...f, port: Number(f.port), from_name: f.from_name || "modAI" } })); }}>
          <label className="block">
            <Label>Service</Label>
            <Select className="w-full" value={preset} onChange={(e) => { const p = PRESETS[e.target.value]; setPreset(e.target.value); setF({ ...f, host: p.host, port: p.port, security: p.security, password: "" }); }}>
              {Object.entries(PRESETS).map(([k, p]) => <option key={k} value={k}>{p.name}</option>)}
            </Select>
          </label>
          <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_6rem_9rem]">
            <label className="block"><Label>Server</Label><Input required value={f.host} placeholder="mail.example.com" onChange={(e) => setF({ ...f, host: e.target.value.trim() })} /></label>
            <label className="block"><Label>Port</Label><Input required inputMode="numeric" pattern="[0-9]+" value={f.port} onChange={(e) => setF({ ...f, port: e.target.value as unknown as number })} /></label>
            <label className="block">
              <Label>Security</Label>
              <Select className="w-full" value={f.security} onChange={(e) => setF({ ...f, security: e.target.value as Email["security"] })}>
                <option value="tls">TLS</option>
                <option value="starttls">STARTTLS</option>
                <option value="none">None</option>
              </Select>
            </label>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="block"><Label>Username</Label><Input autoComplete="off" value={f.username} placeholder="you@example.com" onChange={(e) => setF({ ...f, username: e.target.value })} /></label>
            <label className="block"><Label>Password</Label><Input type="password" autoComplete="new-password" required={!!f.username && !keeps} placeholder={keeps ? "Saved. Leave empty to keep it." : ""} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
            <label className="block"><Label>Send from</Label><Input type="email" required value={f.from_address} placeholder="billing@example.com" onChange={(e) => setF({ ...f, from_address: e.target.value })} /></label>
            <label className="block"><Label>Sender name</Label><Input value={f.from_name} placeholder="Your company" onChange={(e) => setF({ ...f, from_name: e.target.value })} /></label>
          </div>
          <label className="flex cursor-pointer items-start gap-3 text-[14.5px] text-muted hover:text-ink">
            <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--color-marker)]" checked={f.everyone} onChange={(e) => setF({ ...f, everyone: e.target.checked })} />
            <span>Let everyone with an account send<span className="mt-0.5 block text-[13px] text-faint">Leave this off if strangers can sign up. Only administrators can then send from your address.</span></span>
          </label>
          <ErrorNote>{error}</ErrorNote>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" disabled={busy}>{busy ? "Sending a test…" : "Test and save"}</Button>
            {saved && <Button type="button" variant="ghost" disabled={busy} onClick={() => confirm("Disconnect email? The saved password is deleted.") && run(() => api("/admin/email", { method: "DELETE" }))}>Disconnect</Button>}
            {tested && <span role="status" className="text-[13.5px] text-muted">Saved. A test message is on its way to {tested}.</span>}
          </div>
        </form>
      </Card>
      <aside className="space-y-4 text-[14px] leading-[1.6] text-muted">
        <h3 className="font-serif text-[1.05rem] text-ink">Good to know</h3>
        <p>{PRESETS[preset].help}</p>
        <p>The password is encrypted before it is stored and is never shown again.</p>
        <p>modAI only sends when someone presses Send. Each person can send 100 emails a day, and every one is in the audit log.</p>
      </aside>
    </div>
  );
}
