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
  ReceiptText,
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
import { TalkToEngineer } from "./TalkToEngineer";
import { BarNav } from "./BarNav";
import { cx } from "./ui";
import "./site/site.css";

const NAV = [
  { href: "/", label: "Home", icon: Home },
  { href: "/documents", label: "Documents", icon: FileText },
  { href: "/knowledge", label: "Knowledge", icon: BookOpen },
  { href: "/hub", label: "Knowledge Hub", icon: Landmark },
  { href: "/projects", label: "Projects", icon: FolderKanban },
  { href: "/assistant", label: "AI Assistant", icon: Sparkles },
  { href: "/invoices", label: "Invoices", icon: ReceiptText },
  { href: "/workflows", label: "Workflows", icon: Workflow },
  { href: "/review", label: "Review", icon: BadgeCheck },
];

/** Short names for the top bar. */
const SHORT: Record<string, string> = { "/hub": "Hub", "/assistant": "Assistant" };

const ACCOUNT = [{ href: "/settings", label: "Settings", icon: Settings }];

function WorkspaceSwitcher({ bar, links = [] }: { /** Compact form for the top bar. */ bar?: boolean; links?: typeof NAV }) {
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
      {bar ? (
        <button
          onClick={() => setOpen(!open)}
          className="flex h-11 items-center gap-2.5 border border-white/25 bg-white/[0.06] px-[18px] text-[14px] font-medium hover:bg-white/[0.13]"
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <span className="max-w-[150px] truncate">{workspace.name}</span>
          <ChevronsUpDown size={13} className="shrink-0 text-white/60" />
        </button>
      ) : (
        <button
          onClick={() => setOpen(!open)}
          className={cx(
            "flex w-full items-center gap-3 px-2 py-2 text-left ring-1 transition-colors hover:bg-white/[0.04]",
            open ? "bg-white/[0.04] ring-line-strong" : "ring-transparent",
          )}
          aria-haspopup="menu"
          aria-expanded={open}
        >
          <WorkspaceMark name={workspace.name} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13.5px] font-medium tracking-[-0.01em] text-ink">{workspace.name}</span>
            <span className="meta mt-0.5 block truncate text-[12.5px]">
              {workspace.kind} · {workspace.role}
            </span>
          </span>
          <ChevronsUpDown size={14} className="text-faint" />
        </button>
      )}
      {open && (
        <div role="menu" className={cx("pop-in absolute right-0 top-full z-40 origin-top-right rounded-[4px] mt-1.5 bg-surface p-1 shadow-float ring-1 ring-line-strong", bar ? "w-64" : "left-0")}>
          <p className="meta truncate px-2.5 pb-2 pt-2 text-[12.5px]">{user.email}</p>
          {workspaces.map((w) => (
            <button
              key={w.id}
              role="menuitem"
              onClick={() => {
                setOpen(false);
                switchWorkspace(w.id);
              }}
              className={cx(
                "flex w-full items-center gap-2 px-2.5 py-1.5 text-[13px] transition-colors hover:bg-hover",
                w.id === workspace.id ? "text-ink" : "text-muted hover:text-ink",
              )}
            >
              <span className="flex-1 truncate text-left">{w.name}</span>
              {w.id === workspace.id && <Check size={13} className="text-ink" />}
            </button>
          ))}
          <div className="mx-1 my-1 border-t border-line" />
          <Link href="/settings?tab=workspaces" onClick={() => setOpen(false)} className="flex items-center gap-2 px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:bg-hover hover:text-ink">
            <Plus size={13} strokeWidth={1.6} /> New workspace
          </Link>
          {links.map(({ href, label, icon: Icon }) => (
            <Link key={href} href={href} onClick={() => setOpen(false)} className="flex items-center gap-2 px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:bg-hover hover:text-ink">
              <Icon size={13} strokeWidth={1.6} /> {label}
            </Link>
          ))}
          <button onClick={logout} className="flex w-full items-center gap-2 px-2.5 py-1.5 text-[13px] text-muted transition-colors hover:bg-hover hover:text-ink">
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
      <p className="meta mb-2.5 px-3 text-[12.5px]">Recent</p>
      {data.map((d) => (
        <Link
          key={d.id}
          href={`/documents/${d.id}`}
          className={cx(
            "flex items-center gap-2.5 truncate px-3 py-[5px] text-[13px] text-muted transition-colors hover:text-ink",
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
  const account = user.admin_role && user.admin_role !== "none" ? [...ACCOUNT, { href: "/admin", label: "Administration", icon: ShieldCheck }] : ACCOUNT;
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
          <button onClick={() => setMobileOpen(false)} className="p-1.5 text-muted hover:bg-hover hover:text-ink" aria-label="Close navigation">
            <X size={16} />
          </button>
        )}
      </div>
      <div className="border-t border-line px-3 pt-3">
        <WorkspaceSwitcher />
        <button
          onClick={() => setPaletteOpen(true)}
          className="mt-3 flex w-full items-center gap-2.5 bg-white/[0.03] px-3 py-2 text-[13px] text-faint ring-1 ring-line transition hover:text-muted hover:ring-line-strong"
        >
          <Search size={14} strokeWidth={1.6} />
          <span className="flex-1 text-left">Search or ask…</span>
          <kbd className="px-1 text-[12.5px] text-faint ring-1 ring-line">⌘K</kbd>
        </button>
      </div>
      <div className="mt-6 space-y-px px-3">
        {[...NAV, ...account].map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={active(href) ? "page" : undefined}
            className={cx(
              "relative flex items-center gap-3 px-3 py-[7px] text-[13.5px] tracking-[-0.005em] transition-colors",
              active(href) ? "bg-white/[0.04] text-ink" : "text-muted hover:bg-white/[0.03] hover:text-ink",
            )}
          >
            {active(href) && <span className="absolute -left-3 top-1/2 h-4 w-[2px] -translate-y-1/2 bg-ink" />}
            <Icon size={15} strokeWidth={1.5} className={active(href) ? "text-ink" : "text-faint"} />
            {label}
          </Link>
        ))}
      </div>
      <div className="mt-4 px-3">
        <TalkToEngineer className="flex h-10 w-full items-center justify-center gap-2 text-[13.5px] ring-1 ring-line-strong hover:bg-white/[0.06]" />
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
          <span className="meta mt-1 block truncate text-[12.5px]">
            {user.campus_role ?? "member"}
            {user.admin_role && user.admin_role !== "none" && ` · ${user.admin_role === "it_admin" ? "IT admin" : "auditor"}`}
          </span>
        </span>
        <span className="meta shrink-0 text-[12.5px]">v0.2</span>
      </div>
    </nav>
  );

  const writing = /^\/documents\/./.test(pathname);
  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [pathname]);

  return (
    <div className="relative isolate flex h-screen flex-col overflow-hidden bg-canvas [--bar:72px]">

      <header className={cx("relative z-30 shrink-0", writing ? "border-b border-line" : "bg-canvas")}>
        <div className="mx-auto flex h-[var(--bar)] w-[calc(100%-var(--gutter)*2)] items-center justify-between gap-6 ">
          <Link href="/" aria-label="modAI home" className="justify-self-start">
            <BrandLogo height={24} />
          </Link>
          <BarNav items={NAV.map((n) => ({ href: n.href, label: SHORT[n.href] ?? n.label, on: active(n.href) }))} />
          <div className="flex items-center gap-2 justify-self-end">
            <button onClick={() => setPaletteOpen(true)} className="flex h-11 w-11 items-center justify-center text-muted hover:text-white" aria-label="Search or ask" title="Search or ask (Ctrl or ⌘ K)">
              <Search size={18} strokeWidth={1.6} />
            </button>
            <TalkToEngineer compact className="hidden h-11 items-center gap-2 border border-white/25 px-3 text-[14px] font-medium hover:bg-white/[0.13] sm:inline-flex min-[1400px]:px-4" />
            <div className="hidden xl:block"><WorkspaceSwitcher bar links={account} /></div>
            <button onClick={() => setMobileOpen(true)} className="flex h-11 w-11 items-center justify-center text-muted hover:text-white xl:hidden" aria-label="Open navigation">
              <Menu size={20} strokeWidth={1.6} />
            </button>
          </div>
        </div>
      </header>

      {mobileOpen && (
        <div className="veil-in fixed inset-0 z-40 flex justify-end bg-[#0a1511b3] xl:hidden" onClick={() => setMobileOpen(false)}>
          <aside className="drawer-in h-full w-[300px] max-w-[85vw] border-l border-line bg-canvas shadow-float" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}
      <main ref={main} className="min-h-0 flex-1 overflow-y-auto overflow-x-clip">{children}</main>
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />
    </div>
  );
}
