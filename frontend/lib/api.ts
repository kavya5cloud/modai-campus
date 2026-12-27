export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

type Opts = Omit<RequestInit, "body"> & { body?: unknown; json?: boolean };

export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  try {
    return await request<T>(path, opts);
  } catch (e) {
    // The first request after an update sets the database up; the same request then works.
    if (e instanceof ApiError && e.code === "database_updated") return request<T>(path, opts);
    throw e;
  }
}

async function request<T>(path: string, opts: Opts): Promise<T> {
  const { body, json = true, headers, ...rest } = opts;
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  const res = await fetch(`/api${path}`, {
    credentials: "same-origin",
    ...rest,
    headers: {
      "x-requested-with": "modai",
      ...(body !== undefined && !isForm ? { "content-type": "application/json" } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  });
  if (!res.ok) {
    let code = "error";
    let message = res.status === 413 ? "That file is too large to upload here." : `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) ({ code, message } = data.error);
      else if (Array.isArray(data?.detail)) message = data.detail.map((d: any) => d.msg).join("; ");
    } catch {}
    if (res.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth/")) {
      window.location.href = `/login?next=${encodeURIComponent(window.location.pathname)}`;
    }
    throw new ApiError(res.status, code, message);
  }
  if (res.status === 204 || !json) return undefined as T;
  return res.json();
}

/** One thing the company brain did. A step with the same id replaces the earlier one. */
export type Step = { id: string; label: string; items?: string[]; state: "working" | "done" };

export type StreamEvent =
  | { type: "sources"; citations: Citation[]; provider?: string; agent?: string }
  | ({ type: "step" } & Step)
  | { type: "delta"; text: string }
  | { type: "document"; id: string; title: string }
  | { type: "error"; message: string }
  | { type: "done"; message_id?: string };

/** POST a JSON body and consume a Server-Sent Events response. */
export async function stream(path: string, body: unknown, onEvent: (e: StreamEvent) => void, signal?: AbortSignal) {
  const res = await fetch(`/api${path}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json", "x-requested-with": "modai" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    let message = `Request failed (${res.status})`;
    try {
      message = (await res.json())?.error?.message ?? message;
    } catch {}
    throw new ApiError(res.status, "error", message);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (const line of raw.split("\n")) {
        if (line.startsWith("data: ")) onEvent(JSON.parse(line.slice(6)));
      }
    }
  }
}

// ------------------------------------------------------------------ types

export type CampusRole = "student" | "faculty" | "researcher" | "staff";
export type AdminRole = "none" | "it_admin" | "auditor";
export type User = { id: string; email: string; name: string; campus_role?: CampusRole; admin_role?: AdminRole; auth_provider?: string };
export type WorkspaceKind = "personal" | "team" | "course" | "department" | "research";
export type Workspace = { id: string; name: string; kind: WorkspaceKind; role: Role; description?: string; org_unit_id?: string | null };
export type OrgUnit = { id: string; name: string; code: string | null; parent_id: string | null };
export type Audience = { roles: CampusRole[]; org_units: string[] };
export type Role = "viewer" | "editor" | "admin" | "owner";
export type DocSummary = {
  id: string;
  title: string;
  icon: string | null;
  project_id: string | null;
  visibility: "workspace" | "private";
  excerpt: string;
  version: number;
  created_at: string;
  updated_at: string;
  permission?: string | null;
  trust?: Trust;
};
export type TrustStatus = "verified" | "changed" | "review_due" | "unverified";
export type Trust = {
  status: TrustStatus;
  owner_id: string | null;
  verified_at: string | null;
  verified_by: string | null;
  verified_version: number | null;
  review_interval_days: number | null;
  review_due_at: string | null;
};
export type Doc = DocSummary & { content_json: any; content_md: string; permission: "view" | "comment" | "edit" | "manage" };
export type Project = { id: string; name: string; description: string; color: string; archived: boolean; document_count: number | null; updated_at: string };
export type Citation = {
  n: number;
  title: string;
  kind: "file" | "document";
  source_id: string;
  document_id: string | null;
  heading: string | null;
  page: number | null;
  snippet: string;
  similarity: number;
  hub?: boolean;
  collection_id?: string | null;
  workspace_id?: string | null;
  workspace?: string | null; // named when it is not the workspace the question was asked in
  trust?: TrustStatus | null;
};
export type Source = {
  id: string;
  title: string;
  filename: string;
  size_bytes: number;
  status: "pending" | "processing" | "ready" | "failed";
  error: string | null;
  page_count: number | null;
  char_count: number;
  summary: string | null;
  collection_id: string | null;
  created_at: string;
  visibility?: "workspace" | "private";
  created_by?: string | null;
};
export type Collection = {
  id: string;
  name: string;
  description: string;
  source_count: number;
  published?: boolean;
  audience?: Audience;
  published_at?: string | null;
  workspace?: { id: string; name: string; kind: WorkspaceKind };
};
export type Activity = { id: string; verb: string; object_type: string; object_id: string | null; summary: string; created_at: string; actor: User | null };
