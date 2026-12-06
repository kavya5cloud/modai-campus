"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api";
import { Wordmark } from "@/components/Logo";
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
      <div className="relative hidden w-[46%] flex-col justify-between overflow-hidden bg-[#161614] p-14 text-[#f4f2ec] lg:flex">
        <div aria-hidden className="pointer-events-none absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full bg-[radial-gradient(circle,rgb(44_79_67/0.55),transparent_65%)]" />
        <span className="relative text-[13px] font-semibold tracking-[0.28em]">MODAI</span>
        <div className="relative">
          <p className="font-serif text-[3.4rem] leading-[1.02]">
            Your knowledge.
            <br />
            <span className="italic text-[#f4f2ec]/55">Connected.</span>
            <br />
            Your work.
            <br />
            <span className="italic text-[#f4f2ec]/55">Intelligent.</span>
          </p>
          <p className="mt-8 max-w-sm text-[14px] leading-relaxed text-[#f4f2ec]/60">
            Write, organize and research in one quiet workspace, with an assistant that reads your documents and cites its sources.
          </p>
        </div>
        <p className="relative text-[11px] tracking-wide text-[#f4f2ec]/35">© MODAI</p>
      </div>
      <div className="flex flex-1 items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-[360px] space-y-5">
          <div className="mb-8 lg:hidden">
            <Wordmark />
          </div>
          <div className="pb-2">
            <h1 className="font-serif text-[2.6rem] leading-none">{mode === "signup" ? "Begin here." : "Welcome back."}</h1>
            <p className="mt-3 text-sm text-muted">{mode === "signup" ? "Create your workspace in a few seconds." : "Sign in to your workspace."}</p>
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
              <>Already have an account? <Link className="text-accent hover:underline" href="/login">Sign in</Link></>
            ) : (
              <>New to MODAI? <Link className="text-accent hover:underline" href="/signup">Create an account</Link></>
            )}
          </p>
        </form>
      </div>
    </div>
  );
}
