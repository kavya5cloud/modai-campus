"use client";

import { useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { api, type OrgUnit } from "@/lib/api";
import { formatBytes, timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Badge, Button, Card, EmptyState, ErrorNote, Input, Label, Modal, PageHeader, Select, Skeleton, cx } from "@/components/ui";

const CAMPUS_ROLES = ["student", "faculty", "researcher", "staff"];
const ADMIN_ROLES = ["none", "it_admin", "auditor"];

type AdminUser = {
  id: string; email: string; name: string; campus_role: string; admin_role: string; auth_provider: string;
  status: string; org_unit_id: string | null; last_login_at: string | null; created_at: string; has_password: boolean;
};
type Unit = OrgUnit & { members: number; workspaces: number };

export default function AdminPage() {
  const { user } = useWorkspace();
  const isIT = user.admin_role === "it_admin";
  const tabs = isIT
    ? [["overview", "Overview"], ["users", "People"], ["units", "Departments"], ["models", "AI models"], ["audit", "Audit log"], ["settings", "Policies"]]
    : [["audit", "Audit log"]];
  const [tab, setTab] = useState(tabs[0][0]);
  if (!user.admin_role || user.admin_role === "none") {
    return <div className="p-10"><ErrorNote>This area is for IT administrators and auditors.</ErrorNote></div>;
  }
  return (
    <div className="mx-auto max-w-6xl px-6 py-10 lg:px-10">
      <PageHeader title="Administration" description="Accounts, departments, models and policies. Nothing here opens anyone's documents or conversations." />
      <div className="mb-8 flex flex-wrap gap-1 border-b border-line">
        {tabs.map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={cx("-mb-px border-b-2 px-3 py-2 text-sm", tab === k ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink")}>
            {label}
          </button>
        ))}
      </div>
      {tab === "overview" && <Overview />}
      {tab === "users" && <People />}
      {tab === "units" && <Departments />}
      {tab === "models" && <Models />}
      {tab === "audit" && <Audit />}
      {tab === "settings" && <Policies />}
    </div>
  );
}

// ------------------------------------------------------------------ overview

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="bg-surface p-5">
      <p className="meta text-[10px]">{label}</p>
      <p className="mt-2 font-serif text-[2.2rem] leading-none">{value ?? "–"}</p>
      {sub && <p className="mt-2 font-mono text-[11px] text-faint">{sub}</p>}
    </div>
  );
}

function ms(v: number | null | undefined) {
  if (v == null) return "–";
  return v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${v} ms`;
}

function Overview() {
  const o = useApi<any>("/admin/overview", { poll: 15000 });
  const series = useApi<{ hour: string; answers: number; p50_ms: number | null }[]>("/admin/inference?hours=24", { poll: 60000 });
  const ready = useApi<any>("/health");
  if (!o.data) return <Skeleton className="h-64" />;
  const d = o.data;
  // Always 24 hourly slots, so a quiet day doesn't stretch one bar across the chart.
  const byHour = new Map((series.data ?? []).map((p) => [new Date(p.hour).getTime(), p]));
  const nowHour = new Date();
  nowHour.setMinutes(0, 0, 0);
  const slots = Array.from({ length: 24 }, (_, i) => {
    const t = nowHour.getTime() - (23 - i) * 3600_000;
    return byHour.get(t) ?? { hour: new Date(t).toISOString(), answers: 0, p50_ms: null };
  });
  const max = Math.max(1, ...slots.map((p) => p.answers));
  return (
    <div className="space-y-8">
      <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="People" value={d.users.total} sub={`${d.users.active_7d} active this week · ${d.users.disabled} disabled`} />
        <Stat label="Workspaces" value={d.workspaces.total} sub={Object.entries(d.workspaces.by_kind).map(([k, v]) => `${v} ${k}`).join(" · ")} />
        <Stat label="Files indexed" value={d.knowledge.files} sub={`${formatBytes(d.knowledge.storage_bytes)} · ${d.knowledge.pending} pending · ${d.knowledge.failed} failed`} />
        <Stat label="Hub collections" value={d.knowledge.hub_collections} sub={`${d.knowledge.documents} documents · ${d.knowledge.chunks} passages`} />
        <Stat label="Answers, 24 h" value={d.ai.answers_24h} sub={`${d.ai.errors_24h} errors · ${d.ai.conversations_7d} conversations this week`} />
        <Stat label="Answer time p50" value={ms(d.ai.latency_p50_ms)} sub={`p95 ${ms(d.ai.latency_p95_ms)}`} />
        <Stat label="First words p50" value={ms(d.ai.first_token_p50_ms)} sub="time until the answer starts" />
        <Stat label="AI engine" value={ready.data?.llm_provider === "modai" ? "Local" : ready.data?.llm_provider ?? "–"} sub={`embeddings: ${ready.data?.embedding_provider ?? "–"}`} />
      </div>
      <Card className="p-6">
        <p className="meta mb-4 text-[10px]">Answers per hour, last 24 h</p>
        {!series.data?.length ? (
          <p className="text-sm text-faint">No answers yet.</p>
        ) : (
          <div className="flex h-32 items-end gap-1" role="img" aria-label="Answers per hour">
            {slots.map((p) => (
              <div key={p.hour} className="group relative flex-1">
                <div className="w-full rounded-t-[2px] bg-ink/80 group-hover:bg-ink" style={{ height: `${p.answers ? (p.answers / max) * 120 + 2 : 1}px`, opacity: p.answers ? 1 : 0.25 }} />
                <span className="pointer-events-none absolute bottom-full left-1/2 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded bg-ink px-1.5 py-0.5 font-mono text-[10px] text-on-ink group-hover:block">
                  {new Date(p.hour).getHours()}:00 · {p.answers} · {ms(p.p50_ms)}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>
      <p className="font-mono text-[11.5px] text-faint">
        Server metrics (CPU, memory, disk, database) live in Grafana at <a className="underline" href="/grafana/">/grafana/</a> when the monitoring profile is running.
      </p>
    </div>
  );
}

// ------------------------------------------------------------------ people

function People() {
  const [q, setQ] = useState("");
  const [role, setRole] = useState("");
  const params = new URLSearchParams({ limit: "200", ...(q ? { q } : {}), ...(role ? { campus_role: role } : {}) });
  const users = useApi<{ total: number; items: AdminUser[] }>(`/admin/users?${params}`);
  const units = useApi<Unit[]>("/admin/org-units");
  const unitName = Object.fromEntries((units.data ?? []).map((u) => [u.id, u.name]));
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [creating, setCreating] = useState(false);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Input placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        <Select value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          {CAMPUS_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
        </Select>
        <span className="flex-1" />
        <Button variant="primary" onClick={() => setCreating(true)}>Add person</Button>
      </div>
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-sm">
          <thead className="border-b border-line text-left font-mono text-[11px] uppercase tracking-wider text-faint">
            <tr><th className="px-4 py-2 font-normal">Person</th><th className="px-4 py-2 font-normal">Role</th><th className="px-4 py-2 font-normal">Department</th><th className="px-4 py-2 font-normal">Sign-in</th><th className="px-4 py-2 font-normal">Last seen</th><th /></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {users.data?.items.map((u) => (
              <tr key={u.id} className={cx(u.status !== "active" && "opacity-50")}>
                <td className="px-4 py-2.5"><span className="block">{u.name}</span><span className="block font-mono text-[11px] text-faint">{u.email}</span></td>
                <td className="px-4 py-2.5">
                  <span className="mr-1">{u.campus_role}</span>
                  {u.admin_role !== "none" && <Badge tone="accent">{u.admin_role === "it_admin" ? "IT admin" : "auditor"}</Badge>}
                  {u.status !== "active" && <Badge tone="danger">disabled</Badge>}
                </td>
                <td className="px-4 py-2.5 text-muted">{u.org_unit_id ? unitName[u.org_unit_id] ?? "–" : "–"}</td>
                <td className="px-4 py-2.5 text-muted">{u.auth_provider === "oidc" ? "Campus SSO" : "Password"}</td>
                <td className="px-4 py-2.5 text-muted">{u.last_login_at ? timeAgo(u.last_login_at) : "never"}</td>
                <td className="px-3 text-right"><Button size="sm" variant="ghost" onClick={() => setEditing(u)}>Edit</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="font-mono text-[11px] text-faint">{users.data?.total ?? 0} people</p>
      {editing && <EditUser u={editing} units={units.data ?? []} onClose={() => setEditing(null)} onDone={() => (setEditing(null), users.reload())} />}
      {creating && <CreateUser units={units.data ?? []} onClose={() => setCreating(false)} onDone={() => (setCreating(false), users.reload())} />}
    </div>
  );
}

function UnitSelect({ units, value, onChange }: { units: Unit[]; value: string; onChange: (v: string) => void }) {
  return (
    <Select className="w-full" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">No department</option>
      {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </Select>
  );
}

function EditUser({ u, units, onClose, onDone }: { u: AdminUser; units: Unit[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ campus_role: u.campus_role, admin_role: u.admin_role, org_unit_id: u.org_unit_id ?? "", status: u.status, new_password: "" });
  const [error, setError] = useState("");
  return (
    <Modal open onClose={onClose} title={u.name}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          try {
            await api(`/admin/users/${u.id}`, {
              method: "PATCH",
              body: {
                campus_role: f.campus_role, admin_role: f.admin_role, status: f.status,
                ...(f.org_unit_id ? { org_unit_id: f.org_unit_id } : { clear_org_unit: true }),
                ...(f.new_password ? { new_password: f.new_password } : {}),
              },
            });
            onDone();
          } catch (err: any) {
            setError(err.message);
          }
        }}
      >
        <p className="font-mono text-[12px] text-faint">{u.email}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <label><Label>Campus role</Label><Select className="w-full" value={f.campus_role} onChange={(e) => setF({ ...f, campus_role: e.target.value })}>{CAMPUS_ROLES.map((r) => <option key={r}>{r}</option>)}</Select></label>
          <label><Label>Administration</Label><Select className="w-full" value={f.admin_role} onChange={(e) => setF({ ...f, admin_role: e.target.value })}>{ADMIN_ROLES.map((r) => <option key={r} value={r}>{r === "none" ? "None" : r === "it_admin" ? "IT administrator" : "Auditor"}</option>)}</Select></label>
          <label><Label>Department</Label><UnitSelect units={units} value={f.org_unit_id} onChange={(v) => setF({ ...f, org_unit_id: v })} /></label>
          <label><Label>Account</Label><Select className="w-full" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="active">Active</option><option value="disabled">Disabled (signs out everywhere)</option></Select></label>
        </div>
        {u.has_password && (
          <label className="block"><Label hint="optional; signs them out everywhere">Reset password</Label><Input type="password" minLength={8} value={f.new_password} onChange={(e) => setF({ ...f, new_password: e.target.value })} /></label>
        )}
        {u.auth_provider === "oidc" && <p className="text-xs text-faint">Role and department are refreshed from campus sign-in each time they sign in.</p>}
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary">Save</Button></div>
      </form>
    </Modal>
  );
}

function CreateUser({ units, onClose, onDone }: { units: Unit[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: "", email: "", password: "", campus_role: "student", admin_role: "none", org_unit_id: "" });
  const [error, setError] = useState("");
  return (
    <Modal open onClose={onClose} title="Add a person">
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          try {
            await api("/admin/users", { method: "POST", body: { ...f, org_unit_id: f.org_unit_id || null } });
            onDone();
          } catch (err: any) {
            setError(err.message);
          }
        }}
      >
        <label className="block"><Label>Name</Label><Input required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="block"><Label>Email</Label><Input required type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></label>
        <label className="block"><Label hint="they can change it later">Temporary password</Label><Input required type="password" minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label><Label>Campus role</Label><Select className="w-full" value={f.campus_role} onChange={(e) => setF({ ...f, campus_role: e.target.value })}>{CAMPUS_ROLES.map((r) => <option key={r}>{r}</option>)}</Select></label>
          <label><Label>Department</Label><UnitSelect units={units} value={f.org_unit_id} onChange={(v) => setF({ ...f, org_unit_id: v })} /></label>
        </div>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary">Add</Button></div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ departments

function Departments() {
  const units = useApi<Unit[]>("/admin/org-units");
  const [f, setF] = useState({ name: "", code: "", parent_id: "" });
  const [error, setError] = useState("");
  const name = Object.fromEntries((units.data ?? []).map((u) => [u.id, u.name]));
  return (
    <div className="space-y-6">
      <Card className="p-6">
        <form
          className="grid gap-3 sm:grid-cols-[1fr_140px_1fr_auto] sm:items-end"
          onSubmit={async (e) => {
            e.preventDefault();
            setError("");
            try {
              await api("/admin/org-units", { method: "POST", body: { name: f.name, code: f.code || null, parent_id: f.parent_id || null } });
              setF({ name: "", code: "", parent_id: "" });
              units.reload();
            } catch (err: any) {
              setError(err.message);
            }
          }}
        >
          <label><Label>Name</Label><Input required placeholder="Computer Science" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label><Label hint="matches SSO">Code</Label><Input placeholder="CS" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></label>
          <label><Label>Inside</Label><UnitSelect units={units.data ?? []} value={f.parent_id} onChange={(v) => setF({ ...f, parent_id: v })} /></label>
          <Button variant="primary">Add</Button>
        </form>
        <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>
      </Card>
      {!units.data?.length ? (
        <EmptyState icon={<span className="font-serif">D</span>} title="No departments yet" description="Departments let faculty publish to a department, and let campus sign-in place people automatically." />
      ) : (
        <ul className="divide-y divide-line border-y border-line">
          {units.data.map((u) => (
            <li key={u.id} className="flex items-center gap-4 py-3 text-sm">
              <span className="flex-1">{u.name} {u.code && <span className="ml-1 font-mono text-[11px] text-faint">{u.code}</span>}</span>
              <span className="text-faint">{u.parent_id ? `in ${name[u.parent_id] ?? "?"}` : "top level"}</span>
              <span className="w-40 text-right font-mono text-[11px] text-faint">{u.members} people · {u.workspaces} spaces</span>
              <Button size="sm" variant="ghost" onClick={async () => {
                if (!confirm(`Delete ${u.name}? People and workspaces in it keep working, without a department.`)) return;
                await api(`/admin/org-units/${u.id}`, { method: "DELETE" });
                units.reload();
              }}>Delete</Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ models

type ModelsInfo = {
  reachable: boolean;
  installed: { name: string; size_bytes: number; parameters: string | null; quantization: string | null; family: string | null }[];
  loaded: string[];
  chat_model: string;
  default_chat_model: string;
  embedding: { provider: string; model: string; dim: number };
  catalogue: { name: string; purpose: string; size_gb: number; hardware: string; licence: string; note: string }[];
  pulls: { name: string; status: string; completed: number; total: number; done: boolean; failed?: boolean; error?: string }[];
};

function Models() {
  const m = useApi<ModelsInfo>("/admin/models", { poll: 4000 });
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  if (!m.data) return <Skeleton className="h-64" />;
  const d = m.data;
  const installed = new Set(d.installed.map((x) => x.name));
  const act = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      await fn();
      m.reload();
    } catch (e: any) {
      setError(e.message);
    }
  };
  const pull = (n: string) => act(() => api("/admin/models/pull", { method: "POST", body: { name: n } }));
  return (
    <div className="space-y-8">
      {!d.reachable && <ErrorNote>The model server isn't answering. Check it with: docker compose ps ollama</ErrorNote>}
      <ErrorNote>{error}</ErrorNote>
      <div className="grid gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-2">
        <Stat label="Answering with" value={<span className="text-[1.6rem]">{d.chat_model}</span>} sub={d.loaded.includes(d.chat_model) ? "loaded in memory" : "loads on first question"} />
        <Stat label="Search embeddings" value={<span className="text-[1.6rem]">{d.embedding.model || d.embedding.provider}</span>} sub={`${d.embedding.dim} dimensions · set in .env (EMBEDDING_MODEL)`} />
      </div>

      <section>
        <p className="meta mb-3 text-[10px]">Installed on this server</p>
        <ul className="divide-y divide-line border-y border-line">
          {d.installed.map((x) => (
            <li key={x.name} className="flex flex-wrap items-center gap-3 py-3 text-sm">
              <span className="min-w-40 flex-1 font-mono">{x.name}</span>
              <span className="font-mono text-[11px] text-faint">{[x.parameters, x.quantization, formatBytes(x.size_bytes)].filter(Boolean).join(" · ")}</span>
              {x.name === d.chat_model ? (
                <Badge tone="accent">answering</Badge>
              ) : x.name === d.embedding.model ? (
                <Badge>embeddings</Badge>
              ) : (
                <>
                  <Button size="sm" onClick={() => act(() => api("/admin/models/active", { method: "PUT", body: { name: x.name } }))}>Use for answers</Button>
                  <Button size="sm" variant="ghost" onClick={() => confirm(`Delete ${x.name} from this server?`) && act(() => api(`/admin/models/${encodeURIComponent(x.name)}`, { method: "DELETE" }))}>Delete</Button>
                </>
              )}
            </li>
          ))}
        </ul>
        {d.chat_model !== d.default_chat_model && (
          <button className="mt-2 font-mono text-[11.5px] text-faint hover:text-ink" onClick={() => act(() => api("/admin/models/active", { method: "PUT", body: { name: "" } }))}>
            Reset to the installation default ({d.default_chat_model})
          </button>
        )}
      </section>

      {d.pulls.filter((p) => !p.done || p.failed).length > 0 && (
        <section className="space-y-2">
          <p className="meta text-[10px]">Downloads</p>
          {d.pulls.filter((p) => !p.done || p.failed).map((p) => (
            <div key={p.name} className="rounded-lg border border-line p-3 text-sm">
              <div className="flex justify-between"><span className="font-mono">{p.name}</span><span className="text-faint">{p.failed ? p.error : p.status}</span></div>
              {!p.failed && p.total > 0 && <div className="mt-2 h-1 overflow-hidden rounded bg-subtle"><div className="h-full bg-ink" style={{ width: `${(100 * p.completed) / p.total}%` }} /></div>}
            </div>
          ))}
        </section>
      )}

      <section>
        <p className="meta mb-3 text-[10px]">Suggested models · all run locally, nothing leaves campus</p>
        <div className="grid gap-3 sm:grid-cols-2">
          {d.catalogue.map((c) => (
            <div key={c.name} className="rounded-xl border border-line p-4">
              <div className="flex items-start justify-between gap-2">
                <span className="font-mono text-sm">{c.name}</span>
                {installed.has(c.name) ? <Badge>installed</Badge> : <Button size="sm" onClick={() => pull(c.name)}><Download size={12} /> Download</Button>}
              </div>
              <p className="mt-2 text-sm text-muted">{c.note}</p>
              <p className="mt-2 font-mono text-[11px] text-faint">{c.purpose} · {c.size_gb} GB · {c.hardware} · {c.licence}</p>
            </div>
          ))}
        </div>
        <form className="mt-4 flex gap-2" onSubmit={(e) => (e.preventDefault(), name && pull(name.trim()))}>
          <Input placeholder="Any other model, e.g. llama3.2:3b" value={name} onChange={(e) => setName(e.target.value)} className="max-w-sm" />
          <Button>Download</Button>
        </form>
        <p className="mt-2 text-xs text-faint">Check each model's licence against your institution's policy before using it.</p>
      </section>
    </div>
  );
}

// ------------------------------------------------------------------ audit

type Event = { id: string; created_at: string; actor_email: string | null; action: string; target_type: string | null; target_id: string | null; ip: string | null; outcome: string; details: any };

function Audit() {
  const [f, setF] = useState({ action: "", actor: "", outcome: "" });
  const qs = new URLSearchParams(Object.fromEntries(Object.entries(f).filter(([, v]) => v)));
  const ev = useApi<{ total: number; items: Event[] }>(`/admin/audit?${qs}&limit=200`);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Input placeholder="Action, e.g. hub. or auth.login" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} className="max-w-[220px]" />
        <Input placeholder="Person (email)" value={f.actor} onChange={(e) => setF({ ...f, actor: e.target.value })} className="max-w-[220px]" />
        <Select value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}>
          <option value="">Any outcome</option><option value="success">Success</option><option value="failure">Failure</option><option value="denied">Denied</option>
        </Select>
        <Button variant="ghost" onClick={() => ev.reload()}><RefreshCw size={13} /></Button>
        <span className="flex-1" />
        <a href={`/api/admin/audit/export?${qs}`} className="inline-flex h-10 items-center gap-1.5 rounded-[3px] px-4 text-sm ring-1 ring-line-strong hover:bg-subtle"><Download size={14} /> Export CSV</a>
      </div>
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full text-[13px]">
          <thead className="border-b border-line text-left font-mono text-[11px] uppercase tracking-wider text-faint">
            <tr><th className="px-4 py-2 font-normal">When</th><th className="px-4 py-2 font-normal">Who</th><th className="px-4 py-2 font-normal">What</th><th className="px-4 py-2 font-normal">Details</th><th className="px-4 py-2 font-normal">From</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {ev.data?.items.map((e) => (
              <tr key={e.id} className="align-top">
                <td className="whitespace-nowrap px-4 py-2 text-muted" title={e.created_at}>{timeAgo(e.created_at)}</td>
                <td className="px-4 py-2">{e.actor_email ?? "system"}</td>
                <td className="px-4 py-2">
                  <span className="font-mono">{e.action}</span>
                  {e.outcome !== "success" && <span className="ml-1.5"><Badge tone={e.outcome === "denied" ? "warn" : "danger"}>{e.outcome}</Badge></span>}
                </td>
                <td className="max-w-[340px] truncate px-4 py-2 font-mono text-[11px] text-faint" title={JSON.stringify(e.details)}>
                  {e.target_type ? `${e.target_type} ` : ""}{Object.keys(e.details ?? {}).length ? JSON.stringify(e.details) : ""}
                </td>
                <td className="px-4 py-2 font-mono text-[11px] text-faint">{e.ip ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="font-mono text-[11px] text-faint">{ev.data?.total ?? 0} events · the log is append-only; only the retention policy removes old entries</p>
    </div>
  );
}

// ------------------------------------------------------------------ policies

function Policies() {
  const s = useApi<{ settings: Record<string, any>; environment: Record<string, any> }>("/admin/settings");
  const [draft, setDraft] = useState<Record<string, any>>({});
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  if (!s.data) return <Skeleton className="h-64" />;
  const v = { ...s.data.settings, ...draft };
  const set = (k: string, val: any) => setDraft({ ...draft, [k]: val });
  const days = (k: string, label: string, hint: string) => (
    <label className="block"><Label hint={hint}>{label}</Label><Input type="number" min={0} value={v[k]} onChange={(e) => set(k, Number(e.target.value))} /></label>
  );
  const env = s.data.environment;
  return (
    <div className="space-y-6">
      <Card className="space-y-4 p-6">
        <h2 className="text-sm font-semibold">Institution and sign-in</h2>
        <label className="block"><Label>Institution name</Label><Input value={v.institution_name} onChange={(e) => set("institution_name", e.target.value)} /></label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label><Label>Self sign-up</Label>
            <Select className="w-full" value={v.registration_mode} onChange={(e) => set("registration_mode", e.target.value)}>
              <option value="open">Anyone can create an account</option>
              <option value="domains">Only campus email domains</option>
              <option value="closed">Off (campus SSO or admin-created only)</option>
            </Select>
          </label>
          <label><Label>New accounts start as</Label>
            <Select className="w-full" value={v.default_campus_role} onChange={(e) => set("default_campus_role", e.target.value)}>{CAMPUS_ROLES.map((r) => <option key={r}>{r}</option>)}</Select>
          </label>
        </div>
        {v.registration_mode === "domains" && (
          <label className="block"><Label hint="comma separated; subdomains included">Campus email domains</Label>
            <Input value={(v.allowed_email_domains ?? []).join(", ")} onChange={(e) => set("allowed_email_domains", e.target.value.split(",").map((x) => x.trim()).filter(Boolean))} placeholder="campus.edu" />
          </label>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-ink" checked={v.local_login_enabled} onChange={(e) => set("local_login_enabled", e.target.checked)} />
          Allow email + password sign-in {env.sso_configured ? "(IT administrators can always use it)" : "(keep on: campus SSO isn't configured)"}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="accent-ink" checked={v.audit_ai_queries} onChange={(e) => set("audit_ai_queries", e.target.checked)} />
          Audit assistant use (records that a question was asked and which sources it used, never the question or answer)
        </label>
      </Card>
      <Card className="space-y-4 p-6">
        <h2 className="text-sm font-semibold">Retention</h2>
        <p className="text-xs text-muted">Applied hourly. 0 keeps forever.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {days("retention_conversations_days", "Assistant conversations", "days since last message")}
          {days("retention_trash_days", "Deleted documents", "days in the trash")}
          {days("retention_audit_days", "Audit log", "days")}
          {days("retention_inference_logs_days", "Model performance logs", "days")}
        </div>
      </Card>
      <div className="flex items-center gap-3">
        <Button
          variant="primary"
          disabled={!Object.keys(draft).length}
          onClick={async () => {
            setError("");
            setMsg("");
            try {
              await api("/admin/settings", { method: "PATCH", body: { changes: draft } });
              setDraft({});
              await s.reload();
              setMsg("Saved.");
            } catch (e: any) {
              setError(e.message);
            }
          }}
        >
          Save policies
        </Button>
        {msg && <span className="text-sm text-muted">{msg}</span>}
      </div>
      <ErrorNote>{error}</ErrorNote>
      <Card className="p-6">
        <h2 className="mb-3 text-sm font-semibold">Installation (read-only, set in .env)</h2>
        <dl className="grid gap-x-6 gap-y-2 font-mono text-[12px] sm:grid-cols-[200px_1fr]">
          {Object.entries(env).map(([k, val]) => (
            <div key={k} className="contents"><dt className="text-faint">{k}</dt><dd className="truncate">{String(val || "–")}</dd></div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
