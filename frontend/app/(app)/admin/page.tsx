"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Download, RefreshCw } from "lucide-react";
import { api, type OrgUnit } from "@/lib/api";
import { formatBytes, timeAgo, useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { AIConnection } from "@/components/AIConnection";
import { EmailConnection } from "@/components/EmailConnection";
import { Badge, Button, Card, EmptyState, ErrorNote, Input, Label, Modal, PageHeader, Select, Skeleton, cx } from "@/components/ui";

const CAMPUS_ROLES = ["student", "faculty", "researcher", "staff"];
const ADMIN_ROLES = ["none", "it_admin", "auditor"];

type AdminUser = {
  id: string; email: string; name: string; campus_role: string; admin_role: string; auth_provider: string;
  status: string; org_unit_id: string | null; last_login_at: string | null; created_at: string; has_password: boolean;
};
type Unit = OrgUnit & { members: number; workspaces: number };

export default function AdminPage() {
  return (
    <Suspense>
      <Admin />
    </Suspense>
  );
}

function Admin() {
  const { user } = useWorkspace();
  const isIT = user.admin_role === "it_admin";
  const tabs = isIT
    ? [["overview", "Overview"], ["users", "People"], ["units", "Departments"], ["ai", "AI connection"], ["email", "Email"], ["models", "Local models"], ["audit", "Audit log"], ["settings", "Policies"]]
    : [["audit", "Audit log"]];
  const asked = useSearchParams().get("tab");
  const [tab, setTab] = useState(tabs.some(([k]) => k === asked) ? asked! : tabs[0][0]);
  if (!user.admin_role || user.admin_role === "none") {
    return <div className="p-10"><ErrorNote>This area is for IT administrators and auditors.</ErrorNote></div>;
  }
  return (
    <div className="site-wrap py-10">
      <PageHeader title="Administration" description="Accounts, departments, models and policies. Nothing here opens anyone's documents or conversations." />
      <div className="-mx-[var(--gutter)] mb-10 overflow-x-auto px-[var(--gutter)] lg:mx-0 lg:px-0" role="tablist">
        <div className="flex min-w-max gap-6 border-b border-line">
          {tabs.map(([k, label], i) => (
            <button
              key={k}
              role="tab"
              aria-selected={tab === k}
              onClick={() => setTab(k)}
              className={cx(
                "-mb-px flex items-baseline gap-2 border-b py-3 text-[13.5px] tracking-[-0.005em] transition-colors",
                tab === k ? "border-ink text-ink" : "border-transparent text-muted hover:text-ink",
              )}
            >
              <span className={cx("font-mono text-[10px] tracking-[0.1em]", tab === k ? "text-muted" : "text-faint")}>{String(i + 1).padStart(2, "0")}</span>
              {label}
            </button>
          ))}
        </div>
      </div>
      {tab === "overview" && <Overview />}
      {tab === "users" && <People />}
      {tab === "units" && <Departments />}
      {tab === "ai" && <AIConnection />}
      {tab === "email" && <EmailConnection />}
      {tab === "models" && <Models />}
      {tab === "audit" && <Audit />}
      {tab === "settings" && <Policies />}
    </div>
  );
}

// ------------------------------------------------------------------ shared bits

const THEAD = "border-b border-line bg-white/[0.02] text-left";
const TH = "whitespace-nowrap px-4 py-2.5 font-mono text-[10px] font-normal uppercase tracking-[0.14em] text-faint";

function SectionHead({ n, title, aside, description, className }: { n?: string; title: string; aside?: React.ReactNode; description?: string; className?: string }) {
  return (
    <div className={cx("mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1", className)}>
      {n && <span className="font-mono text-[10px] tracking-[0.14em] text-faint">{n}</span>}
      <h2 className="font-serif text-[1.35rem] leading-tight tracking-[-0.03em]">{title}</h2>
      {aside && <span className="ml-auto">{aside}</span>}
      {description && <p className="mt-0.5 basis-full text-[13px] text-muted">{description}</p>}
    </div>
  );
}

function LoadingRows({ cols }: { cols: number }) {
  return (
    <>
      {[0, 1, 2, 3].map((i) => (
        <tr key={i}>
          <td colSpan={cols} className="px-4 py-3.5">
            <Skeleton className="h-3.5 " />
          </td>
        </tr>
      ))}
    </>
  );
}

function EmptyRow({ cols, children }: { cols: number; children: React.ReactNode }) {
  return (
    <tr>
      <td colSpan={cols} className="px-4 py-12 text-center text-sm text-faint">
        {children}
      </td>
    </tr>
  );
}

// ------------------------------------------------------------------ overview

function Stat({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) {
  return (
    <div className="flex min-w-0 flex-col bg-canvas p-5 transition-colors hover:bg-surface sm:p-6">
      <p className="meta text-[10px]">{label}</p>
      <p className="mt-4 truncate font-serif text-[2.4rem] leading-none">{value ?? "–"}</p>
      {sub && <p className="mt-3 text-[12px] leading-snug text-muted">{sub}</p>}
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
  if (!o.data)
    return (
      <div className="space-y-10">
        <Skeleton className="h-[296px] " />
        <Skeleton className="h-52 " />
      </div>
    );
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
    <div className="space-y-12">
      <div className="grid gap-px overflow-hidden border border-line bg-line sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="People" value={d.users.total} sub={`${d.users.active_7d} active this week · ${d.users.disabled} disabled`} />
        <Stat label="Workspaces" value={d.workspaces.total} sub={Object.entries(d.workspaces.by_kind).map(([k, v]) => `${v} ${k}`).join(" · ")} />
        <Stat label="Files indexed" value={d.knowledge.files} sub={`${formatBytes(d.knowledge.storage_bytes)} · ${d.knowledge.pending} pending · ${d.knowledge.failed} failed`} />
        <Stat label="Hub collections" value={d.knowledge.hub_collections} sub={`${d.knowledge.documents} documents · ${d.knowledge.chunks} passages`} />
        <Stat label="Answers, 24 h" value={d.ai.answers_24h} sub={`${d.ai.errors_24h} errors · ${d.ai.conversations_7d} conversations this week`} />
        <Stat label="Answer time p50" value={ms(d.ai.latency_p50_ms)} sub={`p95 ${ms(d.ai.latency_p95_ms)}`} />
        <Stat label="First words p50" value={ms(d.ai.first_token_p50_ms)} sub="time until the answer starts" />
        <Stat label="AI engine" value={ready.data?.llm_provider === "modai" ? "Local" : ready.data?.llm_provider ?? "–"} sub={`embeddings: ${ready.data?.embedding_provider ?? "–"}`} />
      </div>
      <section>
        <SectionHead n="01" title="Answers per hour" aside={<span className="meta text-[10px]">Last 24 h{series.data?.length ? ` · peak ${max}` : ""}</span>} />
        <Card className="px-5 pb-4 pt-6 sm:px-6">
          {!series.data?.length ? (
            <div className="flex h-36 flex-col items-center justify-center gap-2 text-center">
              <p className="text-sm text-muted">No answers yet.</p>
              <p className="meta text-[10px]">The chart fills in as people use the assistant</p>
            </div>
          ) : (
            <>
              <div className="relative h-36">
                {/* quiet gridlines at 50% and 100% of the peak */}
                <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-dashed border-line" />
                <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-line" />
                <div className="relative flex h-full items-end gap-[3px] border-b border-line-strong" role="img" aria-label="Answers per hour">
                  {slots.map((p) => (
                    <div key={p.hour} className="group relative flex h-full flex-1 items-end">
                      <div
                        className={cx("w-full rounded-t-[1px] transition-colors", p.answers ? "bg-ink/65 group-hover:bg-ink" : "bg-white/[0.12] group-hover:bg-white/25")}
                        style={{ height: p.answers ? `${Math.max(4, (p.answers / max) * 100)}%` : "2px" }}
                      />
                      <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1.5 hidden -translate-x-1/2 whitespace-nowrap bg-ink px-1.5 py-0.5 font-mono text-[10px] text-on-ink group-hover:block">
                        {new Date(p.hour).getHours()}:00 · {p.answers} · {ms(p.p50_ms)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="mt-2 flex justify-between font-mono text-[10px] tracking-[0.08em] text-faint">
                <span>{new Date(slots[0].hour).getHours()}:00</span>
                <span>{new Date(slots[12].hour).getHours()}:00</span>
                <span>Now</span>
              </div>
            </>
          )}
        </Card>
      </section>
      <p className="border-t border-line pt-5 text-[12px] leading-relaxed text-faint">
        Server metrics (CPU, memory, disk, database) live in Grafana at{" "}
        <a className="text-muted underline decoration-line-strong underline-offset-2 hover:text-ink" href="/grafana/">/grafana/</a> when the monitoring profile is running.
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
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <Input placeholder="Search name or email" value={q} onChange={(e) => setQ(e.target.value)} className="sm:max-w-xs" />
        <Select value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="">All roles</option>
          {CAMPUS_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
        </Select>
        <span className="flex-1" />
        <Button variant="primary" onClick={() => setCreating(true)}>Add person</Button>
      </div>
      <div className="overflow-x-auto border border-line">
        <table className="w-full min-w-[720px] text-sm">
          <thead className={THEAD}>
            <tr><th className={TH}>Person</th><th className={TH}>Role</th><th className={TH}>Department</th><th className={TH}>Sign-in</th><th className={TH}>Last seen</th><th /></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {!users.data && <LoadingRows cols={6} />}
            {users.data && !users.data.items.length && <EmptyRow cols={6}>No one matches these filters.</EmptyRow>}
            {users.data?.items.map((u) => (
              <tr key={u.id} className={cx("transition-colors hover:bg-white/[0.02]", u.status !== "active" && "opacity-50")}>
                <td className="px-4 py-3"><span className="block text-ink">{u.name}</span><span className="mt-0.5 block text-[12px] text-faint">{u.email}</span></td>
                <td className="px-4 py-3">
                  <span className="mr-1.5 capitalize">{u.campus_role}</span>
                  {u.admin_role !== "none" && <Badge tone="accent">{u.admin_role === "it_admin" ? "IT admin" : "auditor"}</Badge>}
                  {u.status !== "active" && <Badge tone="danger">disabled</Badge>}
                </td>
                <td className="px-4 py-3 text-muted">{u.org_unit_id ? unitName[u.org_unit_id] ?? "–" : "–"}</td>
                <td className="px-4 py-3 text-muted">{u.auth_provider === "oidc" ? "Campus SSO" : "Password"}</td>
                <td className="px-4 py-3 text-muted">{u.last_login_at ? timeAgo(u.last_login_at) : "never"}</td>
                <td className="px-3 text-right"><Button size="sm" variant="ghost" onClick={() => setEditing(u)}>Edit</Button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="meta text-[10px]">{users.data?.total ?? 0} people</p>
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
        <p className="-mt-2 text-[13px] text-faint">{u.email}</p>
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
        <SectionHead n="01" title="Add a department" className="mb-5" />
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
        {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
      </Card>
      {!units.data ? (
        <Skeleton className="h-40 " />
      ) : !units.data.length ? (
        <EmptyState icon={<span className="font-serif">D</span>} title="No departments yet" description="Departments let faculty publish to a department, and let campus sign-in place people automatically." />
      ) : (
        <section>
        <SectionHead n="02" title="Departments" aside={<span className="meta text-[10px]">{units.data.length} total</span>} />
        <ul className="divide-y divide-line border-y border-line">
          {units.data.map((u) => (
            <li key={u.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-1 py-3.5 text-sm transition-colors hover:bg-white/[0.02]">
              <span className="min-w-0 flex-1">{u.name} {u.code && <span className="ml-1.5 px-1 py-px font-mono text-[10px] tracking-[0.1em] text-muted ring-1 ring-line">{u.code}</span>}</span>
              <span className="text-[13px] text-faint">{u.parent_id ? `in ${name[u.parent_id] ?? "?"}` : "top level"}</span>
              <span className="text-right text-[12px] text-faint sm:w-40">{u.members} people · {u.workspaces} spaces</span>
              <Button size="sm" variant="ghost" onClick={async () => {
                if (!confirm(`Delete ${u.name}? People and workspaces in it keep working, without a department.`)) return;
                await api(`/admin/org-units/${u.id}`, { method: "DELETE" });
                units.reload();
              }}>Delete</Button>
            </li>
          ))}
        </ul>
        </section>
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
  if (!m.data)
    return (
      <div className="space-y-10">
        <Skeleton className="h-36 " />
        <Skeleton className="h-48 " />
      </div>
    );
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
    <div className="space-y-12">
      {!d.reachable && <ErrorNote>The model server isn't answering. Check it with: docker compose ps ollama</ErrorNote>}
      <ErrorNote>{error}</ErrorNote>
      <div className="grid gap-px overflow-hidden border border-line bg-line sm:grid-cols-2">
        <Stat label="Answering with" value={<span className="text-[1.6rem]">{d.chat_model}</span>} sub={d.loaded.includes(d.chat_model) ? "loaded in memory" : "loads on first question"} />
        <Stat label="Search embeddings" value={<span className="text-[1.6rem]">{d.embedding.model || d.embedding.provider}</span>} sub={`${d.embedding.dim} dimensions · set in .env (EMBEDDING_MODEL)`} />
      </div>

      <section>
        <SectionHead n="01" title="Installed on this server" aside={<span className="meta text-[10px]">{d.installed.length} models</span>} />
        <ul className="divide-y divide-line border-y border-line">
          {!d.installed.length && <li className="py-6 text-center text-sm text-faint">No models installed yet. Download one below.</li>}
          {d.installed.map((x) => (
            <li key={x.name} className="flex flex-wrap items-center gap-3 px-1 py-3.5 text-sm transition-colors hover:bg-white/[0.02]">
              <span className="min-w-40 flex-1 text-[13px] text-ink [font-family:var(--font-code)]">{x.name}</span>
              <span className="text-[12px] text-faint">{[x.parameters, x.quantization, formatBytes(x.size_bytes)].filter(Boolean).join(" · ")}</span>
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
          <button className="mt-3 font-mono text-[11px] uppercase tracking-[0.12em] text-faint transition-colors hover:text-ink" onClick={() => act(() => api("/admin/models/active", { method: "PUT", body: { name: "" } }))}>
            Reset to the installation default ({d.default_chat_model})
          </button>
        )}
      </section>

      {d.pulls.filter((p) => !p.done || p.failed).length > 0 && (
        <section className="space-y-2">
          <SectionHead title="Downloads" />
          {d.pulls.filter((p) => !p.done || p.failed).map((p) => (
            <div key={p.name} className="border border-line p-4 text-sm">
              <div className="flex flex-wrap justify-between gap-2"><span className="text-[13px] [font-family:var(--font-code)]">{p.name}</span><span className={cx("text-[12px]", p.failed ? "text-danger" : "text-muted")}>{p.failed ? p.error : p.status}</span></div>
              {!p.failed && p.total > 0 && <div className="mt-3 h-[3px] overflow-hidden bg-white/[0.08]"><div className="h-full bg-ink transition-[width]" style={{ width: `${(100 * p.completed) / p.total}%` }} /></div>}
            </div>
          ))}
        </section>
      )}

      <section>
        <SectionHead n="02" title="Suggested models" aside={<span className="meta text-[10px]">All run locally, nothing leaves campus</span>} />
        <div className="grid gap-px overflow-hidden border border-line bg-line sm:grid-cols-2 sm:[&>*:last-child:nth-child(odd)]:col-span-2">
          {d.catalogue.map((c) => (
            <div key={c.name} className="flex flex-col bg-canvas p-5 transition-colors hover:bg-surface">
              <div className="flex items-start justify-between gap-2">
                <span className="pt-1 text-[13px] text-ink [font-family:var(--font-code)]">{c.name}</span>
                {installed.has(c.name) ? <Badge>installed</Badge> : <Button size="sm" onClick={() => pull(c.name)}><Download size={12} /> Download</Button>}
              </div>
              <p className="mt-3 flex-1 text-[13px] leading-relaxed text-muted">{c.note}</p>
              <p className="mt-4 font-mono text-[10px] uppercase tracking-[0.1em] text-faint">{c.purpose} · {c.size_gb} GB · {c.hardware} · {c.licence}</p>
            </div>
          ))}
        </div>
        <form className="mt-6 flex flex-wrap gap-2 sm:flex-nowrap" onSubmit={(e) => (e.preventDefault(), name && pull(name.trim()))}>
          <Input placeholder="Any other model, e.g. llama3.2:3b" value={name} onChange={(e) => setName(e.target.value)} className="max-w-sm" />
          <Button>Download</Button>
        </form>
        <p className="mt-3 text-[12px] text-faint">Check each model's licence against your institution's policy before using it.</p>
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
    <div className="space-y-5">
      <div className="flex flex-wrap gap-2">
        <Input placeholder="Action, e.g. hub. or auth.login" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} className="max-w-[220px]" />
        <Input placeholder="Person (email)" value={f.actor} onChange={(e) => setF({ ...f, actor: e.target.value })} className="max-w-[220px]" />
        <Select value={f.outcome} onChange={(e) => setF({ ...f, outcome: e.target.value })}>
          <option value="">Any outcome</option><option value="success">Success</option><option value="failure">Failure</option><option value="denied">Denied</option>
        </Select>
        <Button variant="ghost" onClick={() => ev.reload()} aria-label="Refresh"><RefreshCw size={13} /></Button>
        <span className="flex-1" />
        <a href={`/api/admin/audit/export?${qs}`} className="inline-flex h-10 items-center gap-1.5 bg-white/[0.06] px-5 text-[14px] font-medium text-ink ring-1 ring-white/15 transition-colors hover:bg-white/[0.11]"><Download size={14} /> Export CSV</a>
      </div>
      <div className="overflow-x-auto border border-line">
        <table className="w-full min-w-[760px] text-[13px]">
          <thead className={THEAD}>
            <tr><th className={TH}>When</th><th className={TH}>Who</th><th className={TH}>What</th><th className={TH}>Details</th><th className={TH}>From</th></tr>
          </thead>
          <tbody className="divide-y divide-line">
            {!ev.data && <LoadingRows cols={5} />}
            {ev.data && !ev.data.items.length && <EmptyRow cols={5}>No events match these filters.</EmptyRow>}
            {ev.data?.items.map((e) => (
              <tr key={e.id} className="align-top transition-colors hover:bg-white/[0.02]">
                <td className="whitespace-nowrap px-4 py-2.5 text-muted" title={e.created_at}>{timeAgo(e.created_at)}</td>
                <td className="px-4 py-2.5">{e.actor_email ?? <span className="text-faint">system</span>}</td>
                <td className="whitespace-nowrap px-4 py-2.5">
                  <span className="text-[12px] text-ink [font-family:var(--font-code)]">{e.action}</span>
                  {e.outcome !== "success" && <span className="ml-1.5"><Badge tone={e.outcome === "denied" ? "warn" : "danger"}>{e.outcome}</Badge></span>}
                </td>
                <td className="max-w-[340px] truncate px-4 py-2.5 text-[11.5px] text-faint [font-family:var(--font-code)]" title={JSON.stringify(e.details)}>
                  {e.target_type ? `${e.target_type} ` : ""}{Object.keys(e.details ?? {}).length ? JSON.stringify(e.details) : ""}
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-[11.5px] text-faint [font-family:var(--font-code)]">{e.ip ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="meta text-[10px] leading-relaxed">{ev.data?.total ?? 0} events · the log is append-only; only the retention policy removes old entries</p>
    </div>
  );
}

// ------------------------------------------------------------------ policies

function Policies() {
  const s = useApi<{ settings: Record<string, any>; environment: Record<string, any> }>("/admin/settings");
  const [draft, setDraft] = useState<Record<string, any>>({});
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  if (!s.data)
    return (
      <div className="space-y-6">
        <Skeleton className="h-72 " />
        <Skeleton className="h-48 " />
      </div>
    );
  const v = { ...s.data.settings, ...draft };
  const set = (k: string, val: any) => setDraft({ ...draft, [k]: val });
  const days = (k: string, label: string, hint: string) => (
    <label className="block"><Label hint={hint}>{label}</Label><Input type="number" min={0} value={v[k]} onChange={(e) => set(k, Number(e.target.value))} /></label>
  );
  const env = s.data.environment;
  return (
    <div className="space-y-6">
      <Card className="space-y-5 p-6 sm:p-8">
        <SectionHead n="01" title="Institution and sign-in" className="!mb-7" />
        <label className="block"><Label>Institution name</Label><Input value={v.institution_name} onChange={(e) => set("institution_name", e.target.value)} /></label>
        <label className="block"><Label hint="email, +phone or https link; anyone can see it">Talk to an engineer</Label><Input value={v.engineer_contact ?? ""} onChange={(e) => set("engineer_contact", e.target.value)} placeholder="help@example.com" /></label>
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
        <label className="flex cursor-pointer items-start gap-3 border-t border-line pt-5 text-sm text-muted hover:text-ink">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-ink" checked={v.local_login_enabled} onChange={(e) => set("local_login_enabled", e.target.checked)} />
          Allow email + password sign-in {env.sso_configured ? "(IT administrators can always use it)" : "(keep on: campus SSO isn't configured)"}
        </label>
        <label className="flex cursor-pointer items-start gap-3 text-sm text-muted hover:text-ink">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-ink" checked={v.audit_ai_queries} onChange={(e) => set("audit_ai_queries", e.target.checked)} />
          Audit assistant use (records that a question was asked and which sources it used, never the question or answer)
        </label>
      </Card>
      <Card className="space-y-5 p-6 sm:p-8">
        <SectionHead n="02" title="Retention" description="Applied hourly. 0 keeps forever." className="!mb-7" />
        <div className="grid gap-4 sm:grid-cols-2">
          {days("retention_conversations_days", "Assistant conversations", "days since last message")}
          {days("retention_trash_days", "Deleted documents", "days in the trash")}
          {days("retention_audit_days", "Audit log", "days")}
          {days("retention_inference_logs_days", "Model performance logs", "days")}
        </div>
      </Card>
      <div className="flex items-center gap-4">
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
        {Object.keys(draft).length > 0 && !msg && <span className="meta text-[10px]">Unsaved changes</span>}
        {msg && <span className="flex items-center gap-2 text-[13px] text-muted"><span className="h-1.5 w-1.5 rounded-full bg-accent" />{msg}</span>}
      </div>
      <ErrorNote>{error}</ErrorNote>
      <Card className="p-6 sm:p-8">
        <SectionHead n="03" title="Installation" aside={<span className="meta text-[10px]">Read-only · set in .env</span>} />
        <dl className="grid border-t border-line text-[12px] [font-family:var(--font-code)] sm:grid-cols-[220px_1fr]">
          {Object.entries(env).map(([k, val]) => (
            <div key={k} className="contents">
              <dt className="truncate border-b border-line pb-0.5 pt-2.5 text-faint sm:py-2.5">{k}</dt>
              <dd className="truncate border-b border-line pb-2.5 text-ink/90 sm:pt-2.5">{String(val || "–")}</dd>
            </div>
          ))}
        </dl>
      </Card>
    </div>
  );
}
