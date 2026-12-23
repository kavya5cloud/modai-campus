"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  Check,
  ChevronsUpDown,
  FileText,
  FolderKanban,
  Home,
  Landmark,
  LogOut,
  ShieldCheck,
  Menu,
  Plus,
  Search,
  Settings,
  Sparkles,
  Workflow,
} from "lucide-react";
import { api, type DocSummary } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { BrandLogo, WorkspaceMark } from "./Logo";
import { CommandPalette } from "./CommandPalette";
import { cx } from "./ui";

const NAV = [
  { href: "/", label: "Home", icon: Home },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/knowledge", label: "Knowledge", icon: BookOpen },
  { href: "/hub", label: "Knowledge Hub", icon: Landmark },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/assistant", label: "AI Assistant", icon: Sparkles },
  { href: "/workflows", label: "Workflows", icon: Workflow },
  { href: "/settings", label: "Settings", icon: Settings },
];

function WorkspaceSwitcher() {
  const { workspace, workspaces, switchWorkspace, user } = useWorkspace();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  async function logout() {
    await api("/auth/logout", { method: "POST" }).catch(() => {});
    router.replace("/login");
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-hover"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <WorkspaceMark name={workspace.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14px] tracking-[-0.01em]">{workspace.name}</span>
          <span className="meta block text-[10px]">
            {workspace.kind} · {workspace.role}
          </span>
        </span>
        <ChevronsUpDown size={14} className="text-faint" />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 right-0 top-full z-40 mt-1.5 rounded-xl bg-surface p-1.5 shadow-float ring-1 ring-black/10">
          <p className="px-2.5 pb-1 pt-1.5 text-[11px] text-faint">{user.email}</p>
          {workspaces.map((w) => (
            <button
              key={w.id}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                switchWorkspace(w.id);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm hover:bg-subtle"
            >
              <span className="flex-1 truncate text-left">{w.name}</span>
              {w.id === workspace.id && <Check size={14} className="text-accent" />}
            </button>
          ))}
          <div className="my-1 border-t border-line" />
          <Link href="/settings?tab=workspaces" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-muted hover:bg-subtle">
            <Plus size={14} /> New workspace
          </Link>
          <button onClick={logout} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-muted hover:bg-subtle">
            <LogOut size={14} /> Sign out
          </button>
        </div>
      )}
    </div>
  );
}

function RecentDocs() {
  const { ws } = useWorkspace();
  const pathname = usePathname();
  const { data, reload } = useApi<DocSummary[]>(ws("/documents?limit=6"));
  useEffect(() => {
    reload();
  }, [pathname, reload]);
  if (!data?.length) return null;
  return (
    <div className="mt-6">
      <p className="meta mb-3 px-3">Recent</p>
      {data.map((d) => (
        <Link
          key={d.id}
          href={`/documents/${d.id}`}
          className={cx(
            "flex items-center gap-2.5 truncate rounded-lg px-3 py-[5px] text-[13px] text-muted transition-colors hover:text-ink",
            pathname === `/documents/${d.id}` && "text-ink",
          )}
        >
          <span className={cx("h-px w-2 shrink-0", pathname === `/documents/${d.id}` ? "bg-ink" : "bg-line-strong")} />
          <span className="truncate">{d.title || "Untitled"}</span>
        </Link>
      ))}
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { user } = useWorkspace();
  const nav = user.admin_role && user.admin_role !== "none" ? [...NAV, { href: "/admin", label: "Administration", icon: ShieldCheck }] : NAV;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  useEffect(() => setMobileOpen(false), [pathname]);

  const active = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  const sidebar = (
    <nav className="flex h-full flex-col px-3 pb-4 pt-6" aria-label="Main">
      <Link href="/" className="mb-6 block px-2" aria-label="modAI home">
        <BrandLogo height={24} />
      </Link>
      <WorkspaceSwitcher />
      <button
        onClick={() => setPaletteOpen(true)}
        className="mt-5 flex items-center gap-2 rounded-lg border border-line px-3 py-2 text-[13px] text-faint transition hover:border-line-strong hover:text-muted"
      >
        <Search size={14} strokeWidth={1.8} />
        <span className="flex-1 text-left">Search or ask…</span>
        <kbd className="font-mono text-[10.5px] text-faint">⌘K</kbd>
      </button>
      <div className="mt-8 space-y-0.5">
        {nav.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className={cx(
              "relative flex items-center gap-3 px-3 py-[7px] text-[14px] tracking-[-0.005em] transition-colors",
              active(href) ? "text-ink" : "text-muted hover:text-ink",
            )}
          >
            {active(href) && <span className="absolute left-0 top-1/2 h-4 w-[2px] -translate-y-1/2 bg-ink" />}
            <Icon size={16} strokeWidth={1.4} className={active(href) ? "text-ink" : "text-faint"} />
            {label}
          </Link>
        ))}
      </div>
      <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        <RecentDocs />
      </div>
      <p className="meta px-3 pt-3 text-[10px]">v0.2 · {user.campus_role ?? "member"}</p>
    </nav>
  );

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="hidden w-[256px] shrink-0 border-r border-line bg-canvas md:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[3px] md:hidden" onClick={() => setMobileOpen(false)}>
          <aside className="h-full w-72 bg-canvas shadow-float" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-line bg-canvas/85 px-4 py-3 backdrop-blur md:hidden">
          <button onClick={() => setMobileOpen(true)} className="rounded-md p-1.5 hover:bg-hover" aria-label="Open navigation">
            <Menu size={18} />
          </button>
          <BrandLogo height={20} />
        </div>
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
