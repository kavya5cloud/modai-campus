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
      <div className="hidden w-[44%] flex-col justify-between border-r border-line bg-subtle p-12 lg:flex">
        <Wordmark />
        <div>
          <p className="font-serif text-4xl leading-tight tracking-tight">
            Your knowledge. Connected.
            <br />
            <span className="text-accent">Your work. Intelligent.</span>
          </p>
          <p className="mt-5 max-w-md text-[15px] leading-relaxed text-muted">
            Write, organize and research in one workspace with an assistant that understands your documents and cites its sources.
          </p>
        </div>
        <p className="text-xs text-faint">© MODAI</p>
      </div>
      <div className="flex flex-1 items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm space-y-4">
          <div className="mb-8 lg:hidden">
            <Wordmark />
          </div>
          <h1 className="text-xl font-semibold">{mode === "signup" ? "Create your workspace" : "Welcome back"}</h1>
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
          <Button variant="primary" className="w-full" disabled={busy}>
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
