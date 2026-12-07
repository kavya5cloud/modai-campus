"use client";

import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Cpu, Trash2, UserPlus } from "lucide-react";
import { api, type Role, type User } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Badge, Button, Card, ErrorNote, Input, Label, PageHeader, Select, cx } from "@/components/ui";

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
  ];
  return (
    <div className="mx-auto max-w-4xl px-6 py-10 lg:px-10">
      <PageHeader title="Settings" />
      <div className="mb-8 flex gap-1 border-b border-line">
        {tabs.map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={cx("-mb-px border-b-2 px-3 py-2 text-sm", tab === k ? "border-accent font-medium text-ink" : "border-transparent text-muted hover:text-ink")}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "profile" && <Profile />}
      {tab === "workspace" && <WorkspaceSettings />}
      {tab === "workspaces" && <Workspaces />}
      {tab === "ai" && <AISettings />}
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
      <Card className="space-y-4 p-6">
        <h2 className="text-sm font-semibold">Profile</h2>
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
          onClick={async () => {
            await api("/auth/me", { method: "PATCH", body: { name } });
            await refresh();
            setMsg("Profile updated.");
          }}
        >
          Save
        </Button>
      </Card>
      <Card className="space-y-4 p-6">
        <h2 className="text-sm font-semibold">Change password</h2>
        <p className="text-xs text-muted">Changing your password signs you out on other devices.</p>
        <Input type="password" placeholder="Current password" autoComplete="current-password" value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} />
        <Input type="password" placeholder="New password (8+ characters)" autoComplete="new-password" value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} />
        <ErrorNote>{error}</ErrorNote>
        <Button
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
      {msg && <p className="text-sm text-accent">{msg}</p>}
    </div>
  );
}

function WorkspaceSettings() {
  const { ws, workspace, isAdmin, user, refresh } = useWorkspace();
  const members = useApi<Member[]>(ws("/members"));
  const [name, setName] = useState(workspace.name);
  const [invite, setInvite] = useState({ email: "", role: "editor" });
  const [error, setError] = useState("");

  return (
    <div className="space-y-6">
      <Card className="space-y-4 p-6">
        <h2 className="text-sm font-semibold">Workspace</h2>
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
        <p className="text-xs text-muted">
          Your role: <Badge>{workspace.role}</Badge> · {workspace.kind === "personal" ? "Personal workspace (private to you)" : "Team workspace"}
        </p>
      </Card>

      <Card className="p-6">
        <h2 className="mb-1 text-sm font-semibold">Members</h2>
        <p className="mb-4 text-xs text-muted">Viewers can read; editors can create and edit; admins manage members; owners can do everything.</p>
        {isAdmin && workspace.kind === "team" && (
          <form
            className="mb-4 flex gap-2"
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
        {workspace.kind === "personal" && <p className="mb-4 rounded-lg bg-subtle px-3 py-2 text-xs text-muted">To collaborate, create a team workspace under “Workspaces”.</p>}
        <ErrorNote>{error}</ErrorNote>
        <ul className="divide-y divide-line">
          {members.data?.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-subtle text-xs font-semibold">{m.user.name[0]}</span>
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
                  className="text-faint hover:text-danger"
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
  const { workspaces, switchWorkspace, refresh } = useWorkspace();
  const [name, setName] = useState("");
  return (
    <div className="space-y-6">
      <Card className="p-6">
        <h2 className="mb-3 text-sm font-semibold">Your workspaces</h2>
        <ul className="divide-y divide-line">
          {workspaces.map((w) => (
            <li key={w.id} className="flex items-center gap-3 py-2.5">
              <span className="flex-1 text-sm">{w.name}</span>
              <Badge>{w.kind}</Badge>
              <Badge tone="accent">{w.role}</Badge>
              <Button size="sm" variant="ghost" onClick={() => switchWorkspace(w.id)}>Open</Button>
            </li>
          ))}
        </ul>
      </Card>
      <Card className="p-6">
        <h2 className="mb-1 text-sm font-semibold">Create a team workspace</h2>
        <p className="mb-4 text-xs text-muted">Team workspaces are shared spaces with their own documents, knowledge, workflows and members.</p>
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const w = await api<{ id: string }>("/workspaces", { method: "POST", body: { name } });
            await refresh();
            switchWorkspace(w.id);
          }}
        >
          <Input required placeholder="e.g. Product team" value={name} onChange={(e) => setName(e.target.value)} />
          <Button variant="primary">Create</Button>
        </form>
      </Card>
    </div>
  );
}

function AISettings() {
  const { ws, isAdmin } = useWorkspace();
  const health = useApi<{ llm_provider: string; embedding_provider: string }>("/health");
  const [queued, setQueued] = useState(false);
  const provider = health.data?.llm_provider;
  const label: Record<string, string> = {
    anthropic: "Claude (Anthropic API)",
    modai: "modAI runtime",
    local: "None — extractive answers only",
  };
  return (
    <div className="space-y-6">
      <Card className="p-6">
        <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold">
          <Cpu size={15} /> Language model
        </h2>
        <p className="text-sm">
          Active provider: <Badge tone={provider === "local" ? "warn" : "accent"}>{provider ? label[provider] ?? provider : "…"}</Badge>
        </p>
        {provider === "local" && (
          <p className="mt-3 text-sm text-muted">
            No model is configured on the server, so the assistant returns cited passages instead of written answers, and writing tools are unavailable. Set
            <code className="mx-1 rounded bg-subtle px-1">ANTHROPIC_API_KEY</code> or point <code className="mx-1 rounded bg-subtle px-1">MODAI_BASE_URL</code> at your modAI runtime.
          </p>
        )}
        <p className="mt-3 text-sm text-muted">
          Embeddings: <Badge>{health.data?.embedding_provider ?? "…"}</Badge>
        </p>
      </Card>
      {isAdmin && (
        <Card className="p-6">
          <h2 className="mb-1 text-sm font-semibold">Rebuild search index</h2>
          <p className="mb-4 text-xs text-muted">Re-extracts and re-embeds every file and document. Use after changing the embedding provider.</p>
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
