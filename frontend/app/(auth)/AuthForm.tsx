"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { Wordmark } from "@/components/Logo";
import { Aurora } from "@/components/Aurora";
import { Button, ErrorNote, Input, Label } from "@/components/ui";

type Providers = { institution: string; local: boolean; registration: "open" | "domains" | "closed"; sso: { name: string; url: string } | null };

const SSO_ERRORS: Record<string, string> = {
  sso_failed: "Campus sign-in didn't complete. Try again, or contact the IT service desk if it keeps happening.",
  sso_unavailable: "The single sign-on service can't be reached right now. Try again shortly.",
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
  const carry = safeNext === "/" ? "" : `?next=${encodeURIComponent(safeNext)}`;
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
      // A new account starts with the welcome, unless the person was on their way somewhere, such as an invitation.
      router.replace(mode === "signup" && safeNext === "/" ? "/start" : safeNext);
    } catch (err: any) {
      setError(err.message);
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-screen">
      <Aurora seed="modai-hero-3" className="sticky top-0 hidden h-screen w-[56%] border-r border-line lg:block">
        <div className="flex h-full flex-col p-12 xl:p-16">
          <Link href="/welcome" aria-label="modAI home" className="self-start">
            <Wordmark />
          </Link>
          <div className="flex min-h-0 flex-1 flex-col justify-end">
            <h2 className="font-serif leading-[0.96]" style={{ fontSize: "clamp(2.8rem, min(5.6vw, 9vh), 5.6rem)" }}>
              Your knowledge.
              <br />
              Connected.
            </h2>
            <p className="mt-6 max-w-[26rem] text-[1.05rem] leading-[1.5] text-ink/75">
              Superintelligence for your company, on your premises only.
            </p>
            <div className="mt-12 flex justify-between border-t border-white/15 pt-4 text-[11px] uppercase tracking-[0.16em] text-ink/60">
              <span>Knowledge workspace</span>
              <span>Write · Research · Cite</span>
            </div>
          </div>
        </div>
      </Aurora>
      <div className="flex flex-1 items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-[360px] space-y-5">
          <div className="mb-8 lg:hidden">
            <Wordmark />
          </div>
          <div className="pb-2">
            <h1 className="font-serif text-[3rem] leading-none">{mode === "signup" ? "Begin here." : "Welcome back."}</h1>
            <p className="mt-4 text-[14px] text-muted">
              {mode === "signup" ? "Create your account, then answer a few short questions about your business." : `Sign in to ${providers?.institution && providers.institution !== "modAI" ? providers.institution : "your workspace"}.`}
            </p>
          </div>
          {ssoHref && (
            <>
              <a href={ssoHref} className="flex h-11 w-full items-center justify-center bg-ink text-[14px] font-medium text-on-ink transition-colors hover:bg-ink/85">
                Continue with {providers!.sso!.name}
              </a>
              {!localHidden && (
                <div className="flex items-center gap-3 text-[11px] uppercase tracking-[0.16em] text-faint">
                  <span className="h-px flex-1 bg-line" /> or <span className="h-px flex-1 bg-line" />
                </div>
              )}
            </>
          )}
          {localHidden ? (
            <>
              <ErrorNote>{error}</ErrorNote>
              <button type="button" onClick={() => setShowLocal(true)} className="w-full text-center text-[12.5px] text-faint hover:text-ink">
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
              <span className="text-faint">New here? Accounts are created by your IT team.</span>
            ) : mode === "signup" ? (
              <>Already have an account? <Link className="text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink" href={`/login${carry}`}>Sign in</Link></>
            ) : (
              <>New to modAI? <Link className="text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink" href={`/signup${carry}`}>Create an account</Link></>
            )}
          </p>
        </form>
      </div>
    </div>
  );
}
