"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import { Wordmark } from "@/components/Logo";
import { Dither } from "@/components/Dither";
import { Button, ErrorNote, Input, Label } from "@/components/ui";

export function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const params = useSearchParams();
  const [form, setForm] = useState({ name: "", email: "", password: "" });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "signup") await api("/auth/register", { method: "POST", body: form });
      else await api("/auth/login", { method: "POST", body: { email: form.email, password: form.password } });
      const next = params.get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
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
            <p className="mt-4 font-mono text-[12px] text-faint">{mode === "signup" ? "Create your workspace in a few seconds." : "Sign in to your workspace."}</p>
          </div>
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
          <Button variant="primary" className="h-11 w-full" disabled={busy}>
            {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Sign in"}
          </Button>
          <p className="text-center text-sm text-muted">
            {mode === "signup" ? (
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
