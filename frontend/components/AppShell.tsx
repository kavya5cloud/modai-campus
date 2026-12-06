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
        className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-hover"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <Logo size={26} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold">{workspace.name}</span>
          <span className="block text-[11px] capitalize text-faint">
            {workspace.kind} · {workspace.role}
          </span>
        </span>
        <ChevronsUpDown size={14} className="text-faint" />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 right-0 top-full z-40 mt-1.5 rounded-2xl bg-surface p-1.5 shadow-float ring-1 ring-black/5">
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
      <p className="eyebrow mb-2 px-3">Recent</p>
      {data.map((d) => (
        <Link
          key={d.id}
          href={`/documents/${d.id}`}
          className={cx(
            "flex items-center gap-2.5 truncate rounded-lg px-3 py-[5px] text-[13px] text-muted transition-colors hover:text-ink",
            pathname === `/documents/${d.id}` && "text-ink",
          )}
        >
          <span className={cx("h-1 w-1 shrink-0 rounded-full", pathname === `/documents/${d.id}` ? "bg-ink" : "bg-line-strong")} />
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
    <nav className="flex h-full flex-col px-3 pb-4 pt-4" aria-label="Main">
      <WorkspaceSwitcher />
      <button
        onClick={() => setPaletteOpen(true)}
        className="mt-4 flex items-center gap-2 rounded-xl bg-surface px-3 py-2 text-[13px] text-faint shadow-[var(--shadow-soft)] ring-1 ring-line transition hover:text-muted hover:ring-line-strong"
      >
        <Search size={14} strokeWidth={1.8} />
        <span className="flex-1 text-left">Search or ask…</span>
        <kbd className="font-sans text-[10px] tracking-wider text-faint">⌘K</kbd>
      </button>
      <div className="mt-6 space-y-px">
        {NAV.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            className={cx(
              "flex items-center gap-3 rounded-xl px-3 py-[7px] text-[13.5px] transition-all",
              active(href) ? "bg-surface font-medium text-ink shadow-[var(--shadow-soft)] ring-1 ring-line" : "text-muted hover:bg-hover/70 hover:text-ink",
            )}
          >
            <Icon size={16} strokeWidth={1.6} className={active(href) ? "text-ink" : "text-faint"} />
            {label}
          </Link>
        ))}
      </div>
      <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        <RecentDocs />
      </div>
      <p className="px-3 pt-3 text-[10px] font-medium tracking-[0.22em] text-faint">MODAI</p>
    </nav>
  );

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="hidden w-[248px] shrink-0 border-r border-line/70 bg-[#f6f5f1] md:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-[#161614]/25 backdrop-blur-sm md:hidden" onClick={() => setMobileOpen(false)}>
          <aside className="h-full w-72 bg-[#f6f5f1] shadow-float" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-line/70 bg-canvas/80 px-4 py-2.5 backdrop-blur md:hidden">
          <button onClick={() => setMobileOpen(true)} className="rounded-md p-1.5 hover:bg-hover" aria-label="Open navigation">
            <Menu size={18} />
          </button>
          <Logo size={22} />
          <span className="text-[12px] font-semibold tracking-[0.22em]">MODAI</span>
        </div>
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
