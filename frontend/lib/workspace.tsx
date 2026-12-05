"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api, type User, type Workspace } from "./api";

type Ctx = {
  user: User;
  workspaces: Workspace[];
  workspace: Workspace;
  ws: (path?: string) => string; // "/workspaces/<id><path>"
  switchWorkspace: (id: string) => void;
  refresh: () => Promise<void>;
  canEdit: boolean;
  isAdmin: boolean;
};

const WorkspaceContext = createContext<Ctx | null>(null);
const KEY = "modai.workspace";

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<{ user: User; workspaces: Workspace[] } | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const me = await api<{ user: User; workspaces: Workspace[] }>("/auth/me");
      setState(me);
      const saved = localStorage.getItem(KEY);
      setCurrentId((cur) => {
        const pick = [cur, saved].find((id) => id && me.workspaces.some((w) => w.id === id));
        return pick ?? me.workspaces[0]?.id ?? null;
      });
    } catch {
      router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
    }
  }, [router]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const switchWorkspace = useCallback(
    (id: string) => {
      localStorage.setItem(KEY, id);
      setCurrentId(id);
      router.push("/");
    },
    [router],
  );

  const workspace = state?.workspaces.find((w) => w.id === currentId);
  if (!state || !workspace) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-faint">
        <span className="animate-pulse">Loading MODAI…</span>
      </div>
    );
  }
  const value: Ctx = {
    user: state.user,
    workspaces: state.workspaces,
    workspace,
    ws: (path = "") => `/workspaces/${workspace.id}${path}`,
    switchWorkspace,
    refresh,
    canEdit: workspace.role !== "viewer",
    isAdmin: workspace.role === "admin" || workspace.role === "owner",
  };
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return ctx;
}
