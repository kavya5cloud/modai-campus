"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ApiError, api } from "@/lib/api";
import { WORKSPACE_KEY } from "@/lib/workspace";
import { Wordmark } from "@/components/Logo";
import { Button, ErrorNote, Spinner } from "@/components/ui";
import "@/components/site/site.css";

const KEY = "modai.invite";
type Preview = { workspace: string; role: string; invited_by: string };

/** The token is in the #fragment, which browsers never send to a server. This tab keeps it while someone signs in. */
export function Join() {
  const router = useRouter();
  const [token, setToken] = useState("");
  const [invite, setInvite] = useState<Preview | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const t = window.location.hash.slice(1) || sessionStorage.getItem(KEY) || "";
    if (!t) return setError("This invite link is incomplete. Copy the whole link and try again.");
    sessionStorage.setItem(KEY, t);
    setToken(t);
    Promise.all([
      api<Preview>("/invites/preview", { method: "POST", body: { token: t } }),
      api("/auth/me").then(() => true).catch((e) => { if (e instanceof ApiError && e.status === 401) return false; throw e; }),
    ])
      .then(([i, me]) => (setSignedIn(me), setInvite(i)))
      .catch((e) => setError(e.message));
  }, []);

  async function accept() {
    setBusy(true);
    setError("");
    try {
      const { workspace_id } = await api<{ workspace_id: string }>("/invites/accept", { method: "POST", body: { token } });
      sessionStorage.removeItem(KEY);
      localStorage.setItem(WORKSPACE_KEY, workspace_id);
      router.replace("/");
    } catch (e: any) {
      setError(e.message);
      setBusy(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-6 py-16 text-center">
      <Link href="/welcome" aria-label="modAI home"><Wordmark /></Link>
      {invite ? (
        <>
          <h1 className="mt-14 max-w-[16ch] text-balance font-serif text-[clamp(34px,5vw,60px)] leading-[1.05]">Join {invite.workspace}</h1>
          <p className="mt-5 text-[16px] text-muted">{invite.invited_by} invited you as {invite.role === "viewer" ? "a viewer" : `an ${invite.role}`}.</p>
          <div className="mt-10 flex w-full max-w-[320px] flex-col gap-3">
            {signedIn ? (
              <Button variant="primary" onClick={accept} disabled={busy}>{busy ? "Joining…" : "Join workspace"}</Button>
            ) : (
              <>
                <Link href="/signup?next=/join" className="site-cta">Create an account</Link>
                <Link href="/login?next=/join" className="inline-flex h-11 items-center justify-center text-[14px] text-muted hover:text-ink">I already have an account</Link>
              </>
            )}
          </div>
        </>
      ) : error ? (
        <h1 className="mb-6 mt-14 font-serif text-[clamp(30px,4vw,48px)] leading-tight">This link doesn&apos;t work</h1>
      ) : (
        <div className="mt-14"><Spinner /></div>
      )}
      <div className="mt-6"><ErrorNote>{error}</ErrorNote></div>
    </main>
  );
}
