"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Business } from "./business";
import { useApi } from "./hooks";
import { api, type User, type Workspace } from "./api";

type Ctx = {
  user: User;
  workspaces: Workspace[];
  workspace: Workspace;
  ws: (path?: string) => string; // "/workspaces/<id><path>"
  switchWorkspace: (id: string) => void;
  /** Change workspace without leaving for its home page: for links into another workspace. */
  enterWorkspace: (id: string) => void;
  refresh: () => Promise<void>;
  canEdit: boolean;
  isAdmin: boolean;
  /** What the business said about itself. Undefined until it has loaded for this workspace. */
  business?: Business;
  businessError: string | null;
  setBusiness: (b: Business) => void;
};

const WorkspaceContext = createContext<Ctx | null>(null);
export const WORKSPACE_KEY = "modai.workspace";
const KEY = WORKSPACE_KEY;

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
        const linked = new URLSearchParams(window.location.search).get("ws");
        const pick = [cur, linked, saved].find((id) => id && me.workspaces.some((w) => w.id === id));
        return pick ?? me.workspaces[0]?.id ?? null;
      });
    } catch {
      // Signed-out visitors to the root see the public home page; deep links go to sign-in and come back.
      const path = window.location.pathname;
      router.replace(path === "/" ? "/welcome" : `/login?next=${encodeURIComponent(path)}`);
    }
  }, [router]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const enterWorkspace = useCallback((id: string) => {
    localStorage.setItem(KEY, id);
    setCurrentId(id);
  }, []);
  const switchWorkspace = useCallback(
    (id: string) => {
      enterWorkspace(id);
      router.push("/");
    },
    [router, enterWorkspace],
  );

  const workspace = state?.workspaces.find((w) => w.id === currentId);
  const business = useApi<Business>(workspace ? `/workspaces/${workspace.id}/business` : null);
  if (!state || !workspace) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-faint">
        <span className="animate-pulse">Loading modAI…</span>
      </div>
    );
  }
  const value: Ctx = {
    user: state.user,
    workspaces: state.workspaces,
    workspace,
    ws: (path = "") => `/workspaces/${workspace.id}${path}`,
    switchWorkspace,
    enterWorkspace,
    refresh,
    canEdit: workspace.role !== "viewer",
    isAdmin: workspace.role === "admin" || workspace.role === "owner",
    business: business.data?.workspace_id === workspace.id ? business.data : undefined,
    businessError: business.error,
    setBusiness: business.setData,
  };
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside WorkspaceProvider");
  return ctx;
}
