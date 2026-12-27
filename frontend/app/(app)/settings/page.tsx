"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Check, Copy, Cpu, KeyRound, Trash2, UserPlus } from "lucide-react";
import { api, type Role, type User } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { BusinessLogo } from "@/components/BusinessLogo";
import { kindName } from "@/lib/business";
import { InviteLinks } from "@/components/InviteLinks";
import { Badge, Button, Card, ErrorNote, Input, Label, PageHeader, Select, Skeleton, Textarea, cx } from "@/components/ui";

type Member = { id: string; role: Role; user: User };

export default function SettingsPage() {
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const params = useSearchParams();
  const [tab, setTab] = useState(params.get("tab") ?? "profile");
  const tabs = [
    ["profile", "Profile"],
    ["workspace", "Workspace & members"],
    ["workspaces", "Workspaces"],
    ["ai", "AI & indexing"],
    ["agents", "Agents & API"],
  ];
  return (
    <div className="mx-auto max-w-4xl px-6 py-10 lg:px-10">
      <PageHeader title="Settings" />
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
      {tab === "profile" && <Profile />}
      {tab === "workspace" && <WorkspaceSettings />}
      {tab === "workspaces" && <Workspaces />}
      {tab === "ai" && <AISettings />}
      {tab === "agents" && <AgentAccess />}
    </div>
  );
}

function Profile() {
  const { user, refresh } = useWorkspace();
  const [name, setName] = useState(user.name);
  const [pw, setPw] = useState({ current_password: "", new_password: "" });
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  return (
    <div className="space-y-6">
      <Card className="space-y-5 p-6 sm:p-8">
        <SectionHead className="!mb-7" title="Profile" />
        <label className="block">
          <Label>Email</Label>
          <Input value={user.email} disabled />
        </label>
        <label className="block">
          <Label>Name</Label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <Button
          variant="primary"
          className="mt-1"
          onClick={async () => {
            await api("/auth/me", { method: "PATCH", body: { name } });
            await refresh();
            setMsg("Profile updated.");
          }}
        >
          Save
        </Button>
      </Card>
      <Card className="space-y-5 p-6 sm:p-8">
        <SectionHead className="!mb-7" title="Change password" description="Changing your password signs you out on other devices." />
        <Input type="password" placeholder="Current password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />
        <Input type="password" placeholder="New password (8+ characters)" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />
        <ErrorNote>{error}</ErrorNote>
        <Button
          className="mt-1"
          onClick={async () => {
            setError("");
            try {
              await api("/auth/me", { method: "PATCH", body: pw });
              setPw({ current_password: "", new_password: "" });
              setMsg("Password changed.");
            } catch (e: any) {
              setError(e.message);
            }
          }}
        >
          Update password
        </Button>
      </Card>
      {msg && <p className="flex items-center gap-2 text-[13px] text-muted"><span className="h-1.5 w-1.5 rounded-full bg-accent" />{msg}</p>}
    </div>
  );
}

function WorkspaceSettings() {
  const { ws, workspace, isAdmin, user, refresh, business } = useWorkspace();
  const members = useApi<Member[]>(ws("/members"));
  const [name, setName] = useState(workspace.name);
  const [invite, setInvite] = useState({ email: "", role: "editor" });
  const [error, setError] = useState("");

  return (
    <div className="space-y-6">
      <Card className="space-y-5 p-6 sm:p-8">
        <SectionHead className="!mb-7" title="Workspace" />
        <div className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} disabled={!isAdmin} />
          {isAdmin && (
            <Button
              onClick={async () => {
                await api(ws(), { method: "PATCH", body: { name } });
                refresh();
              }}
            >
              Rename
            </Button>
          )}
        </div>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted">
          Your role <Badge>{workspace.role}</Badge> <span className="text-faint">·</span> {workspace.kind === "personal" ? "Personal workspace (private to you)" : `${workspace.kind[0].toUpperCase()}${workspace.kind.slice(1)} workspace`}
        </p>
      </Card>

      {business && (
        <Card className="flex flex-wrap items-center gap-5 p-6 sm:p-8">
          {business.logo && <BusinessLogo src={business.logo} className="h-14 max-w-32" />}
          <div className="min-w-0 flex-1 basis-60">
            <h2 className="font-serif text-[1.35rem] leading-tight">{business.name || "Your business"}</h2>
            <p className="mt-2 text-[14px] leading-[1.55] text-muted">{[kindName(business), business.about].filter(Boolean).join(". ") || "The assistant doesn't know what your business does yet."}</p>
          </div>
          {isAdmin && <Link href="/start" className="site-cta">{business.status === "done" ? "Change" : "Tell modAI about it"}</Link>}
        </Card>
      )}

      <Card className="p-6 sm:p-8">
        <SectionHead className="mb-6" title="Members" description="Viewers can read; editors can create and edit; admins manage members; owners can do everything." />
        {isAdmin && workspace.kind !== "personal" && <InviteLinks />}
        {isAdmin && workspace.kind !== "personal" && <BulkAdd onDone={() => members.reload()} />}
        {isAdmin && workspace.kind !== "personal" && (
          <form
            className="mb-5 flex flex-wrap gap-2 sm:flex-nowrap"
            onSubmit={async (e) => {
              e.preventDefault();
              setError("");
              try {
                await api(ws("/members"), { method: "POST", body: invite });
                setInvite({ email: "", role: "editor" });
                members.reload();
              } catch (err: any) {
                setError(err.message);
              }
            }}
          >
            <Input type="email" required placeholder="colleague@company.com" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
            <Select value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}>
              <option value="viewer">Viewer</option>
              <option value="editor">Editor</option>
              <option value="admin">Admin</option>
              {workspace.role === "owner" && <option value="owner">Owner</option>}
            </Select>
            <Button variant="primary">
              <UserPlus size={14} /> Add
            </Button>
          </form>
        )}
        {workspace.kind === "personal" && <p className="mb-5 border border-line bg-white/[0.02] px-3.5 py-2.5 text-[13px] text-muted">To collaborate, create a team workspace under “Workspaces”.</p>}
        <ErrorNote>{error}</ErrorNote>
        <ul className="divide-y divide-line border-t border-line">
          {!members.data &&
            [0, 1, 2].map((i) => (
              <li key={i} className="flex items-center gap-3 py-3">
                <Skeleton className="h-8 w-8 rounded-full" />
                <Skeleton className="h-3 w-40" />
              </li>
            ))}
          {members.data?.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-xs font-medium uppercase text-ink ring-1 ring-line-strong">{m.user.name[0]}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">
                  {m.user.name} {m.user.id === user.id && <span className="text-faint">(you)</span>}
                </span>
                <span className="block truncate text-xs text-faint">{m.user.email}</span>
              </span>
              {isAdmin && m.user.id !== user.id ? (
                <Select
                  value={m.role}
                  onChange={async (e) => {
                    setError("");
                    try {
                      await api(ws(`/members/${m.id}`), { method: "PATCH", body: { role: e.target.value } });
                    } catch (err: any) {
                      setError(err.message);
                    }
                    members.reload();
                  }}
                >
                  {["viewer", "editor", "admin", "owner"].map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </Select>
              ) : (
                <Badge>{m.role}</Badge>
              )}
              {isAdmin && m.user.id !== user.id && (
                <button
                  className="p-1.5 text-faint transition-colors hover:bg-danger-soft hover:text-danger"
                  aria-label={`Remove ${m.user.name}`}
                  onClick={async () => {
                    if (!confirm(`Remove ${m.user.name} from the workspace?`)) return;
                    await api(ws(`/members/${m.id}`), { method: "DELETE" });
                    members.reload();
                  }}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function Workspaces() {
  const { workspaces, switchWorkspace } = useWorkspace();
  return (
    <div className="space-y-6">
      <Card className="p-6 sm:p-8">
        <SectionHead className="mb-5" title="Your workspaces" />
        <ul className="divide-y divide-line border-t border-line">
          {workspaces.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-3">
              <span className="min-w-0 flex-1 truncate text-sm">{w.name}</span>
              <Badge>{w.kind}</Badge>
              <Badge tone="accent">{w.role}</Badge>
              <Button size="sm" variant="ghost" onClick={() => switchWorkspace(w.id)}>Open</Button>
            </li>
          ))}
        </ul>
      </Card>
      <CreateWorkspace />
    </div>
  );
}

const KINDS = [
  { key: "team", label: "Team", hint: "Committees, clubs, project groups.", who: null },
  { key: "course", label: "Course", hint: "A class: materials, enrolled students, a tutor assistant.", who: ["faculty", "staff"] },
  { key: "research", label: "Research", hint: "A lab or thesis. Files are private to their uploader by default; the assistant never mixes in outside material.", who: null },
  { key: "department", label: "Department", hint: "Department-wide policies and records.", who: ["staff"] },
] as const;

function CreateWorkspace() {
  const { user, refresh, switchWorkspace } = useWorkspace();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<string>("team");
  const [error, setError] = useState("");
  const allowed = KINDS.filter((k) => !k.who || user.admin_role === "it_admin" || (k.who as readonly string[]).includes(user.campus_role ?? ""));
  return (
    <Card className="p-6 sm:p-8">
      <SectionHead className="mb-6" title="Create a workspace" description="Each workspace has its own documents, knowledge, assistant history, workflows and members." />
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          try {
            const w = await api<{ id: string }>("/workspaces", { method: "POST", body: { name, kind } });
            await refresh();
            switchWorkspace(w.id);
          } catch (err: any) {
            setError(err.message);
          }
        }}
      >
        <div className="grid gap-px overflow-hidden border border-line bg-line sm:grid-cols-2">
          {allowed.map((k) => (
            <button
              type="button"
              key={k.key}
              onClick={() => setKind(k.key)}
              aria-pressed={kind === k.key}
              className={cx(
                "relative px-4 py-4 text-left transition-colors",
                kind === k.key ? "bg-hover" : "bg-surface hover:bg-subtle",
              )}
            >
              <span className="flex items-center gap-2 text-sm text-ink">
                <span className={cx("h-1.5 w-1.5 rounded-full", kind === k.key ? "bg-ink" : "bg-line-strong")} />
                {k.label}
              </span>
              <span className="mt-1.5 block text-xs leading-relaxed text-muted">{k.hint}</span>
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2 sm:flex-nowrap">
          <Input required placeholder={kind === "course" ? "e.g. CS101 Introduction to Programming" : "e.g. Robotics lab"} value={name} onChange={(e) => setName(e.target.value)} />
          <Button variant="primary">Create</Button>
        </div>
        <ErrorNote>{error}</ErrorNote>
      </form>
    </Card>
  );
}

function BulkAdd({ onDone }: { onDone: () => void }) {
  const { ws } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [role, setRole] = useState("viewer");
  const [result, setResult] = useState<{ added: string[]; already_members: string[]; unknown: string[] } | null>(null);
  if (!open)
    return (
      <button onClick={() => setOpen(true)} className="mb-4 font-mono text-[11px] uppercase tracking-[0.12em] text-faint transition-colors hover:text-ink">
        + Add many (paste a class list)
      </button>
    );
  return (
    <div className="mb-5 space-y-3 border border-line bg-white/[0.02] p-4">
      <Textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={4}
        placeholder="One email per line, or separated by commas"
        className="text-[13px] [font-family:var(--font-code)]"
      />
      <div className="flex items-center gap-2">
        <Select value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="viewer">as Viewers</option>
          <option value="editor">as Editors</option>
        </Select>
        <Button
          size="sm"
          variant="primary"
          onClick={async () => {
            const emails = text.split(/[\s,;]+/).filter((x) => x.includes("@"));
            if (!emails.length) return;
            setResult(await api(ws("/members/bulk"), { method: "POST", body: { emails, role } }));
            onDone();
          }}
        >
          Add
        </Button>
        <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Close</Button>
      </div>
      {result && (
        <p className="text-xs text-muted">
          Added {result.added.length}. {result.already_members.length ? `${result.already_members.length} already members. ` : ""}
          {result.unknown.length ? `No account yet for: ${result.unknown.join(", ")}.` : ""}
        </p>
      )}
    </div>
  );
}

function AISettings() {
  const { ws, isAdmin, user } = useWorkspace();
  const health = useApi<{ llm_provider: string; embedding_provider: string }>("/health");
  const [queued, setQueued] = useState(false);
  const provider = health.data?.llm_provider;
  const label: Record<string, string> = {
    anthropic: "Claude (Anthropic API)",
    modai: "Connected model server",
    local: "None — extractive answers only",
  };
  return (
    <div className="space-y-6">
      <Card className="p-6 sm:p-8">
        <SectionHead className="mb-5" title="Language model" icon={<Cpu size={15} strokeWidth={1.5} />} />
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          Active provider <Badge tone={provider === "local" ? "warn" : "accent"}>{provider ? label[provider] ?? provider : "…"}</Badge>
        </p>
        {provider === "local" && (
          <p className="mt-3 text-sm text-muted">
            No model is connected, so the assistant returns cited passages instead of written answers, and writing tools are unavailable.{" "}
            {user.admin_role === "it_admin" ? <Link href="/admin?tab=ai" className="text-ink underline underline-offset-4">Connect one</Link> : "An IT administrator can connect one under Administration."}
          </p>
        )}
        <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-muted">
          Embeddings <Badge>{health.data?.embedding_provider ?? "…"}</Badge>
        </p>
      </Card>
      {isAdmin && (
        <Card className="p-6 sm:p-8">
          <SectionHead className="mb-6" title="Rebuild search index" description="Re-extracts and re-embeds every file and document. Use after changing the embedding provider." />
          <Button
            onClick={async () => {
              await api(ws("/knowledge/reindex"), { method: "POST" });
              setQueued(true);
            }}
            disabled={queued}
          >
            {queued ? "Reindex queued" : "Reindex workspace"}
          </Button>
        </Card>
      )}
    </div>
  );
}

type ApiToken = {
  id: string;
  name: string;
  prefix: string;
  scope: "read" | "write";
  workspace_id: string | null;
  created_at: string;
  expires_at: string;
  last_used_at: string | null;
  status: "active" | "expired" | "revoked";
  token?: string;
};

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-muted">{label}</span>
        <button
          type="button"
          onClick={async () => {
            await navigator.clipboard?.writeText(text).catch(() => {});
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="inline-flex items-center gap-1.5 px-2 py-1 text-[12px] text-muted hover:bg-hover hover:text-ink"
        >
          {copied ? <Check size={13} /> : <Copy size={13} />} {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto border border-line bg-[#0e0e0e] px-4 py-3 text-[12.5px] leading-relaxed text-ink/90 [font-family:var(--font-code)]">{text}</pre>
    </div>
  );
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never");

function AgentAccess() {
  const { workspaces } = useWorkspace();
  const tokens = useApi<ApiToken[]>("/tokens");
  const [form, setForm] = useState({ name: "", scope: "read", workspace_id: "", expires_in_days: "90" });
  const [created, setCreated] = useState<ApiToken | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const endpoint = typeof window === "undefined" ? "/api/mcp" : `${window.location.origin}/api/mcp`;
  const wsName = (id: string | null) => (id ? workspaces.find((w) => w.id === id)?.name ?? "One workspace" : "All my workspaces");

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const t = await api<ApiToken>("/tokens", {
        method: "POST",
        body: { name: form.name, scope: form.scope, workspace_id: form.workspace_id || null, expires_in_days: Number(form.expires_in_days) },
      });
      setCreated(t);
      setForm({ ...form, name: "" });
      tokens.reload();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    await api(`/tokens/${id}`, { method: "DELETE" });
    if (created?.id === id) setCreated(null);
    tokens.reload();
  }

  const secret = created?.token ?? "modai_YOUR_TOKEN";
  return (
    <div className="space-y-6">
      <Card className="p-6 sm:p-8">
        <SectionHead
          title="Connect AI agents"
          icon={<KeyRound size={15} strokeWidth={1.5} />}
          description="Let Claude Code, Codex, IDE assistants or your own scripts search, ask, read and write this knowledge through MCP. Everything stays on your servers. An agent gets exactly your access and never more, narrowed by the token's scope and workspace, and every call is written to the audit log."
        />
        <form onSubmit={create} className="mt-7 grid gap-4 sm:grid-cols-2">
          <label className="block sm:col-span-2">
            <Label>Name</Label>
            <Input required maxLength={100} placeholder="e.g. Claude Code on my laptop" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
          <label className="block">
            <Label>Access</Label>
            <Select className="w-full" value={form.scope} onChange={(e) => setForm({ ...form, scope: e.target.value })}>
              <option value="read">Read only: search, ask, read</option>
              <option value="write">Read and write: also create and edit documents</option>
            </Select>
          </label>
          <label className="block">
            <Label>Workspaces</Label>
            <Select className="w-full" value={form.workspace_id} onChange={(e) => setForm({ ...form, workspace_id: e.target.value })}>
              <option value="">All my workspaces</option>
              {workspaces.map((w) => (
                <option key={w.id} value={w.id}>Only {w.name}</option>
              ))}
            </Select>
          </label>
          <label className="block">
            <Label>Expires after</Label>
            <Select className="w-full" value={form.expires_in_days} onChange={(e) => setForm({ ...form, expires_in_days: e.target.value })}>
              {[["30", "30 days"], ["90", "90 days"], ["180", "180 days"], ["365", "1 year"]].map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
            </Select>
          </label>
          <div className="flex items-end">
            <Button variant="primary" className="w-full" disabled={busy || !form.name.trim()}>
              {busy ? "Creating…" : "Create token"}
            </Button>
          </div>
          <div className="sm:col-span-2"><ErrorNote>{error}</ErrorNote></div>
        </form>
      </Card>

      {created?.token && (
        <Card className="border-accent/40 p-6 sm:p-8">
          <SectionHead title="Copy your token now" description="It's shown only once. Store it like a password; if it leaks, revoke it below." />
          <div className="mt-6 space-y-5">
            <CopyBlock label="Token" text={created.token} />
            <CopyBlock label="Claude Code" text={`claude mcp add --transport http modai ${endpoint} \\\n  --header "Authorization: Bearer ${secret}"`} />
            <CopyBlock
              label="Any MCP client (JSON)"
              text={JSON.stringify({ mcpServers: { modai: { type: "http", url: endpoint, headers: { Authorization: `Bearer ${secret}` } } } }, null, 2)}
            />
          </div>
        </Card>
      )}

      <Card className="p-6 sm:p-8">
        <SectionHead title="Your tokens" description={`Server address for agents: ${endpoint}`} />
        <div className="mt-6 divide-y divide-line border-y border-line">
          {tokens.loading && <Skeleton className="my-3 h-10" />}
          {!tokens.loading && !tokens.data?.length && <p className="py-6 text-sm text-muted">No tokens yet.</p>}
          {tokens.data?.map((t) => (
            <div key={t.id} className="flex flex-wrap items-center gap-x-6 gap-y-1.5 py-4">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[14px] text-ink">{t.name}</p>
                <p className="mt-1 text-[12.5px] text-muted">
                  <span className="[font-family:var(--font-code)]">{t.prefix}…</span> · {t.scope === "write" ? "Read and write" : "Read only"} · {wsName(t.workspace_id)}
                </p>
                <p className="mt-0.5 text-[12px] text-faint">
                  Created {day(t.created_at)} · last used {day(t.last_used_at)} · {t.status === "active" ? `expires ${day(t.expires_at)}` : t.status}
                </p>
              </div>
              {t.status === "active" ? (
                <Button size="sm" variant="danger" onClick={() => revoke(t.id)}>
                  <Trash2 size={13} /> Revoke
                </Button>
              ) : (
                <Badge tone={t.status === "revoked" ? "danger" : "warn"}>{t.status}</Badge>
              )}
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

function SectionHead({ title, description, icon, className }: { title: string; description?: string; icon?: React.ReactNode; className?: string }) {
  return (
    <div className={className}>
      <h2 className="flex items-center gap-2 font-serif text-[1.35rem] leading-tight tracking-[-0.03em]">
        {icon && <span className="text-faint">{icon}</span>}
        {title}
      </h2>
      {description && <p className="mt-1.5 max-w-xl text-[13px] leading-relaxed text-muted">{description}</p>}
    </div>
  );
}
