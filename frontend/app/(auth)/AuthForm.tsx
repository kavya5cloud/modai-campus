"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Wordmark } from "@/components/Logo";
import { Dither } from "@/components/Dither";
import { Button, ErrorNote, Input, Label } from "@/components/ui";

type Providers = { institution: string; local: boolean; registration: "open" | "domains" | "closed"; sso: { name: string; url: string } | null };

const SSO_ERRORS: Record<string, string> = {
  sso_failed: "Campus sign-in didn't complete. Try again, or contact the IT service desk if it keeps happening.",
  sso_unavailable: "The campus sign-in service can't be reached right now. Try again shortly.",
};

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const params = useSearchParams();
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState(SSO_ERRORS[params.get("error") ?? ""] ?? "");
  const [busy, setBusy] = useState(false);
  const [providers, setProviders] = useState<Providers | null>(null);
  const [showLocal, setShowLocal] = useState(false);
  useEffect(() => {
    api<Providers>("/auth/providers").then(setProviders).catch(() => setProviders(null));
  }, []);
  const next = params.get("next");
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const ssoHref = providers?.sso ? `/api${providers.sso.url.replace(/^\/api/, "")}?next=${encodeURIComponent(safeNext)}` : null;
  // With SSO configured and password sign-in turned off, the form is only for break-glass administrator access.
  const localHidden = !!providers?.sso && providers.local === false && !showLocal;
  const canSignUp = !providers || providers.registration !== "closed";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "signup") await api("/auth/register", { method: "POST", body: form });
      else await api("/auth/login", { method: "POST", body: { email: form.email, password: form.password } });
      router.replace(safeNext);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen">
      <div className="sticky top-0 hidden h-screen w-[56%] flex-col border-r border-line p-12 lg:flex xl:p-16">
        <Wordmark />
        <div className="flex min-h-0 flex-1 flex-col justify-end pt-14">
          <h2 className="font-serif leading-[0.98]" style={{ fontSize: "clamp(2.6rem, min(5.2vw, 8.4vh), 5rem)" }}>
            Your knowledge. Connected.
            <br />
            <span className="text-faint">Your work. Intelligent.</span>
          </h2>
          <div className="relative mt-[clamp(1.5rem,5vh,3rem)] min-h-[88px] flex-1 basis-0 overflow-hidden rounded-[3px] bg-[#e9eee2]" style={{ maxHeight: 280 }}>
            <Dither seed="modai-signin" className="absolute inset-0 h-full w-full" />
          </div>
          <div className="mt-4 flex justify-between font-mono text-[11.5px] uppercase tracking-[0.14em]">
            <span>Knowledge workspace</span>
            <span className="text-faint">Write · Research · Cite</span>
          </div>
        </div>
      </div>
      <div className="flex flex-1 items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-[360px] space-y-5">
          <div className="mb-8 lg:hidden">
            <Wordmark />
          </div>
          <div className="pb-2">
            <h1 className="font-serif text-[2.8rem] leading-none">{mode === "signup" ? "Begin here." : "Welcome back."}</h1>
            <p className="mt-4 font-mono text-[12px] text-faint">
              {mode === "signup" ? "Create your workspace in a few seconds." : `Sign in to ${providers?.institution && providers.institution !== "modAI" ? providers.institution : "your workspace"}.`}
            </p>
          </div>
          {ssoHref && (
            <>
              <a href={ssoHref} className="flex h-11 w-full items-center justify-center rounded-[9px] bg-ink text-[14px] text-white transition-colors hover:bg-[#33332f]">
                Continue with {providers!.sso!.name}
              </a>
              {!localHidden && (
                <div className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.14em] text-faint">
                  <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
                </div>
              )}
            </>
          )}
          {localHidden ? (
            <>
              <ErrorNote>{error}</ErrorNote>
              <button type="button" onClick={() => setShowLocal(true)} className="w-full text-center font-mono text-[11.5px] text-faint hover:text-ink">
                Administrator sign-in
              </button>
            </>
          ) : (
          <>
          {mode === "signup" && (
            <label className="block">
              <Label>Name</Label>
              <Input required autoComplete="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </label>
          )}
          <label className="block">
            <Label>Email</Label>
            <Input required type="email" autoComplete="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </label>
          <label className="block">
            <Label hint={mode === "signup" ? "at least 8 characters" : undefined}>Password</Label>
            <Input
              required
              type="password"
              minLength={mode === "signup" ? 8 : undefined}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
            />
          </label>
          <ErrorNote>{error}</ErrorNote>
          <Button variant={ssoHref ? "secondary" : "primary"} className="h-11 w-full" disabled={busy}>
            {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Sign in"}
          </Button>
          </>
          )}
          <p className="text-center text-sm text-muted">
            {!canSignUp && mode === "login" ? (
              <span className="text-faint">New here? Accounts are created by your campus IT team.</span>
            ) : mode === "signup" ? (
              <>Already have an account? <Link className="text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink" href="/login">Sign in</Link></>
            ) : (
              <>New to modAI? <Link className="text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink" href="/signup">Create an account</Link></>
            )}
          </p>
        </form>
      </div>
    </div>
  );
}
