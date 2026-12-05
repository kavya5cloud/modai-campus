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
  LogOut,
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
import { Logo } from "./Logo";
import { CommandPalette } from "./CommandPalette";
import { cx } from "./ui";

const NAV = [
  { href: "/", label: "Home", icon: Home },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/knowledge", label: "Knowledge", icon: BookOpen },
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
        className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-hover"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Logo size={24} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{workspace.name}</span>
          <span className="block text-[11px] capitalize text-faint">
            {workspace.kind} · {workspace.role}
          </span>
        </span>
        <ChevronsUpDown size={14} className="text-faint" />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 right-0 top-full z-40 mt-1 rounded-xl border border-line bg-surface p-1 shadow-float">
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
            <Plus size={14} /> New team workspace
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
      <p className="mb-1 px-2.5 text-[11px] font-medium uppercase tracking-wider text-faint">Recent</p>
      {data.map((d) => (
        <Link
          key={d.id}
          href={`/documents/${d.id}`}
          className={cx(
            "flex items-center gap-2 truncate rounded-lg px-2.5 py-1 text-[13px] text-muted hover:bg-hover hover:text-ink",
            pathname === `/documents/${d.id}` && "bg-hover text-ink",
          )}
        >
          <span className="w-4 shrink-0 text-center text-xs">{d.icon || "·"}</span>
          <span className="truncate">{d.title || "Untitled"}</span>
        </Link>
      ))}
    </div>
  );
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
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
    <nav className="flex h-full flex-col px-3 py-3" aria-label="Main">
      <WorkspaceSwitcher />
      <button
        onClick={() => setPaletteOpen(true)}
        className="mt-3 flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-faint hover:border-line-strong"
      >
        <Search size={14} />
        <span className="flex-1 text-left">Search</span>
        <kbd className="rounded border border-line px-1 font-sans text-[10px]">⌘K</kbd>
      </button>
      <div className="mt-4 space-y-0.5">
        {NAV.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className={cx(
              "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm transition-colors",
              active(href) ? "bg-hover font-medium text-ink" : "text-muted hover:bg-hover hover:text-ink",
            )}
          >
            <Icon size={16} strokeWidth={active(href) ? 2.2 : 1.8} className={active(href) ? "text-accent" : ""} />
            {label}
          </Link>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <RecentDocs />
      </div>
    </nav>
  );

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="hidden w-60 shrink-0 border-r border-line bg-subtle/60 md:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-ink/20 md:hidden" onClick={() => setMobileOpen(false)}>
          <aside className="h-full w-64 border-r border-line bg-canvas" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2 md:hidden">
          <button onClick={() => setMobileOpen(true)} className="rounded-md p-1.5 hover:bg-hover" aria-label="Open navigation">
            <Menu size={18} />
          </button>
          <Logo size={20} />
        </div>
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
