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
  X,
  Plus,
  Search,
  Settings,
  Sparkles,
  Workflow,
  BadgeCheck,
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
  { href: "/review", label: "Review", icon: BadgeCheck },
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
        className={cx(
          "flex w-full items-center gap-3 rounded-[3px] px-2 py-2 text-left ring-1 transition-colors hover:bg-white/[0.04]",
          open ? "bg-white/[0.04] ring-line-strong" : "ring-transparent",
        )}
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <WorkspaceMark name={workspace.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13.5px] font-medium tracking-[-0.01em] text-ink">{workspace.name}</span>
          <span className="meta mt-0.5 block truncate text-[10px] tracking-[0.12em]">
            {workspace.kind} · {workspace.role}
          </span>
        </span>
        <ChevronsUpDown size={14} className="text-faint" />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 right-0 top-full z-40 mt-1.5 rounded-[3px] bg-surface p-1 shadow-float ring-1 ring-line-strong">
          <p className="meta truncate px-2.5 pb-2 pt-2 text-[10px] tracking-[0.12em]">{user.email}</p>
          {workspaces.map((w) => (
            <button
              key={w.id}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                switchWorkspace(w.id);
              }}
              className={cx(
                "flex w-full items-center gap-2 rounded-[3px] px-2.5 py-1.5 text-[13px] transition-colors hover:bg-hover",
                w.id === workspace.id ? "text-ink" : "text-muted hover:text-ink",
              )}
            >
              <span className="flex-1 truncate text-left">{w.name}</span>
              {w.id === workspace.id && <Check size={13} className="text-ink" />}
            </button>
          ))}
          <div className="mx-1 my-1 border-t border-line" />
          <Link href="/settings?tab=workspaces" onClick={() => setOpen(false)} className="flex items-center gap-2 rounded-[3px] px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:bg-hover hover:text-ink">
            <Plus size={13} strokeWidth={1.6} /> New workspace
          </Link>
          <button onClick={logout} className="flex w-full items-center gap-2 rounded-[3px] px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:bg-hover hover:text-ink">
            <LogOut size={13} strokeWidth={1.6} /> Sign out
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
    <div className="border-t border-line pt-5">
      <p className="meta mb-2.5 px-3 text-[10px]">Recent</p>
      {data.map((d) => (
        <Link
          key={d.id}
          href={`/documents/${d.id}`}
          className={cx(
            "flex items-center gap-2.5 truncate rounded-[3px] px-3 py-[5px] text-[13px] text-muted transition-colors hover:text-ink",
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
    <nav className="flex h-full flex-col" aria-label="Main">
      <div className="flex items-center justify-between px-5 pb-5 pt-6">
        <Link href="/" className="block" aria-label="modAI home">
          <BrandLogo height={22} />
        </Link>
        {mobileOpen && (
          <button onClick={() => setMobileOpen(false)} className="rounded-[3px] p-1.5 text-muted hover:bg-hover hover:text-ink md:hidden" aria-label="Close navigation">
            <X size={16} />
          </button>
        )}
      </div>
      <div className="border-t border-line px-3 pt-3">
        <WorkspaceSwitcher />
        <button
          onClick={() => setPaletteOpen(true)}
          className="mt-3 flex w-full items-center gap-2.5 rounded-[3px] bg-white/[0.03] px-3 py-2 text-[13px] text-faint ring-1 ring-line transition hover:text-muted hover:ring-line-strong"
        >
          <Search size={14} strokeWidth={1.6} />
          <span className="flex-1 text-left">Search or ask…</span>
          <kbd className="rounded-[2px] px-1 font-mono text-[10px] tracking-[0.08em] text-faint ring-1 ring-line">⌘K</kbd>
        </button>
      </div>
      <div className="mt-6 space-y-px px-3">
        {nav.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={active(href) ? "page" : undefined}
            className={cx(
              "relative flex items-center gap-3 rounded-[3px] px-3 py-[7px] text-[13.5px] tracking-[-0.005em] transition-colors",
              active(href) ? "bg-white/[0.04] text-ink" : "text-muted hover:bg-white/[0.03] hover:text-ink",
            )}
          >
            {active(href) && <span className="absolute -left-3 top-1/2 h-4 w-[2px] -translate-y-1/2 bg-ink" />}
            <Icon size={15} strokeWidth={1.5} className={active(href) ? "text-ink" : "text-faint"} />
            {label}
          </Link>
        ))}
      </div>
      <div className="mt-6 min-h-0 flex-1 overflow-y-auto px-3 pb-4">
        <RecentDocs />
      </div>
      <div className="flex items-center gap-3 border-t border-line px-5 py-4">
        <span aria-hidden="true" className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/[0.06] text-[11px] font-medium uppercase text-ink ring-1 ring-line-strong">
          {(user.name || user.email).trim()[0]}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] leading-tight text-ink">{user.name || user.email}</span>
          <span className="meta mt-1 block truncate text-[10px] tracking-[0.12em]">
            {user.campus_role ?? "member"}
            {user.admin_role && user.admin_role !== "none" && ` · ${user.admin_role === "it_admin" ? "IT admin" : "auditor"}`}
          </span>
        </span>
        <span className="meta shrink-0 text-[10px] tracking-[0.12em]">v0.2</span>
      </div>
    </nav>
  );

  return (
    <div className="flex h-screen overflow-hidden">
      <aside className="hidden w-[248px] shrink-0 border-r border-line bg-canvas md:block">{sidebar}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-black/60 backdrop-blur-[3px] md:hidden" onClick={() => setMobileOpen(false)}>
          <aside className="h-full w-[280px] max-w-[85vw] border-r border-line bg-canvas shadow-float" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-line bg-canvas/85 px-4 py-3 backdrop-blur md:hidden">
          <button onClick={() => setMobileOpen(true)} className="-ml-1 rounded-[3px] p-1.5 text-muted hover:bg-hover hover:text-ink" aria-label="Open navigation">
            <Menu size={18} strokeWidth={1.6} />
          </button>
          <span className="flex items-center">
            <BrandLogo height={18} />
          </span>
          <span className="flex-1" />
          <button onClick={() => setPaletteOpen(true)} className="rounded-[3px] p-1.5 text-muted hover:bg-hover hover:text-ink" aria-label="Search">
            <Search size={17} strokeWidth={1.6} />
          </button>
        </div>
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
