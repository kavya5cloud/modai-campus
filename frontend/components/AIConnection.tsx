"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { Badge, Button, Card, ErrorNote, Input, Label, Select, Skeleton } from "@/components/ui";

type Connection = {
  connected: { provider: string; base_url: string; model: string; has_key: boolean } | null;
  working: boolean;
  environment: string;
  external_allowed: boolean;
  default_model: string;
};

const SERVICES = [
  { id: "anthropic", name: "Claude", provider: "anthropic", url: "", keys: "platform.claude.com" },
  { id: "openai", name: "OpenAI", provider: "openai_compatible", url: "https://api.openai.com/v1", keys: "platform.openai.com" },
  { id: "groq", name: "Groq", provider: "openai_compatible", url: "https://api.groq.com/openai/v1", keys: "console.groq.com" },
  { id: "openrouter", name: "OpenRouter", provider: "openai_compatible", url: "https://openrouter.ai/api/v1", keys: "openrouter.ai" },
  { id: "own", name: "Your own server", provider: "openai_compatible", url: "", keys: "" },
];

const serviceOf = (c: NonNullable<Connection["connected"]>) =>
  (c.provider === "anthropic" ? SERVICES[0] : SERVICES.find((s) => s.url && s.url === c.base_url) ?? SERVICES[4]).id;

export function AIConnection() {
  const conn = useApi<Connection>("/admin/ai-connection");
  const [f, setF] = useState({ service: "anthropic", base_url: "", model: "", api_key: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const d = conn.data;

  useEffect(() => {
    if (!d) return;
    if (d.connected) setF({ service: serviceOf(d.connected), base_url: d.connected.base_url, model: d.connected.model, api_key: "" });
    else setF((x) => ({ ...x, service: d.external_allowed ? "anthropic" : "own", model: d.external_allowed ? d.default_model : "" }));
  }, [d]);

  if (!d) return conn.error ? <ErrorNote>{conn.error}</ErrorNote> : <Skeleton className="h-64" />;
  const s = SERVICES.find((x) => x.id === f.service)!;
  const own = s.id === "own";
  const keepsKey = !!d.connected?.has_key && serviceOf(d.connected) === s.id && (!own || f.base_url === d.connected.base_url);

  async function run(call: () => Promise<Connection>, ok: boolean) {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      conn.setData(await call());
      setSaved(ok);
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  }

  return (
    <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
      <Card className="p-6 sm:p-8">
        <h2 className="font-serif text-[1.35rem] leading-tight">AI model</h2>
        <p className="mt-3 flex flex-wrap items-center gap-2 text-[14px] text-muted">
          {d.connected ? (
            d.working ? <><Badge tone="accent">Connected</Badge> {SERVICES.find((x) => x.id === serviceOf(d.connected!))!.name}, {d.connected.model}</> : <><Badge tone="danger">Not working</Badge> The saved key can&apos;t be read. Enter it again.</>
          ) : d.environment !== "local" ? (
            <><Badge tone="accent">Connected</Badge> Set up on the server. A connection saved here is used instead.</>
          ) : (
            <><Badge tone="warn">Not connected</Badge> Answers quote your files word for word until you connect a model.</>
          )}
        </p>
        <form
          className="mt-8 space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => api("/admin/ai-connection", { method: "PUT", body: { provider: s.provider, base_url: own ? f.base_url : s.url, model: f.model, api_key: f.api_key } }), true);
          }}
        >
          <label className="block">
            <Label>Service</Label>
            <Select className="w-full" value={f.service} onChange={(e) => setF({ service: e.target.value, base_url: "", api_key: "", model: e.target.value === "anthropic" ? d.default_model : "" })}>
              {SERVICES.filter((x) => d.external_allowed || x.id === "own").map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </Select>
          </label>
          {own && (
            <label className="block">
              <Label hint="Ollama, vLLM or anything OpenAI-compatible">Address</Label>
              <Input required placeholder="http://10.0.0.5:11434/v1" value={f.base_url} onChange={(e) => setF({ ...f, base_url: e.target.value })} />
            </label>
          )}
          <label className="block">
            <Label hint={s.keys ? `as listed at ${s.keys}` : undefined}>Model name</Label>
            <Input required value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} />
          </label>
          <label className="block">
            <Label hint={own ? "if your server needs one" : `from ${s.keys}`}>API key</Label>
            <Input type="password" autoComplete="off" required={!own && !keepsKey} placeholder={keepsKey ? "Saved. Leave empty to keep it." : ""} value={f.api_key} onChange={(e) => setF({ ...f, api_key: e.target.value })} />
          </label>
          <ErrorNote>{error}</ErrorNote>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" disabled={busy}>{busy ? "Testing…" : "Test and save"}</Button>
            {d.connected && (
              <Button type="button" variant="ghost" disabled={busy} onClick={() => confirm("Disconnect this model? Its key is deleted.") && run(() => api("/admin/ai-connection", { method: "DELETE" }), false)}>
                Disconnect
              </Button>
            )}
            {saved && <span role="status" className="text-[13px] text-muted">The model answered. It is now in use.</span>}
          </div>
        </form>
      </Card>
      <aside className="space-y-4 text-[14px] leading-[1.6] text-muted">
        <h3 className="font-serif text-[1.05rem] text-ink">What the model sees</h3>
        <p>{own ? "Questions, and the passages used to answer them, go to the server at this address." : `Questions, and the passages used to answer them, are sent to ${s.name} over the internet. They leave your premises.`}</p>
        <p>Your files, accounts and search index stay in modAI. The key is encrypted before it is stored and is never shown again.</p>
        {!own && <p>The service bills you for what you use.</p>}
        {!d.external_allowed && <p>Outside services are turned off on this installation. Your operator can allow them with ALLOW_EXTERNAL_AI.</p>}
      </aside>
    </div>
  );
}
