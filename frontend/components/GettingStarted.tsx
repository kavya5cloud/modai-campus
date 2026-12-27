"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight, Check } from "lucide-react";
import { api } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Button, ErrorNote, cx } from "@/components/ui";

type State = { business: boolean; content: boolean; asked: boolean; invoice: boolean; team: boolean; ai: boolean };

/** First steps for a new workspace. Each ticks itself; the list goes once all are done, or when hidden. */
export function GettingStarted({ onExamples }: { onExamples: () => void }) {
  const { ws, workspace, user, canEdit, isAdmin } = useWorkspace();
  const state = useApi<State>(canEdit ? ws("/onboarding") : null);
  const key = `modai.started.${workspace.id}`;
  const [hidden, setHidden] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => setHidden(localStorage.getItem(key) === "hidden"), [key]);

  const s = state.data;
  if (!s || hidden || !canEdit) return null;
  const steps = [
    ...(isAdmin ? [{ done: s.business, title: "Tell modAI about your business", body: "A few short questions, your logo and your first documents.", href: "/start", cta: "Start" }] : []),
    { done: s.content, title: "Add something to know", body: "Upload a file or write a page.", href: "/knowledge", cta: "Upload files" },
    { done: s.asked, title: "Ask a question", body: "Get an answer with its sources.", href: "/assistant", cta: "Ask" },
    { done: s.invoice, title: "Make an invoice", body: "Describe the work in a sentence.", href: "/invoices", cta: "Write one" },
    { done: s.team, title: "Bring in your team", body: "Create a team workspace and share an invite link.", href: `/settings?tab=${workspace.kind === "personal" ? "workspaces" : "workspace"}`, cta: "Invite" },
    ...(user.admin_role === "it_admin" ? [{ done: s.ai, title: "Connect an AI model", body: "Without one, answers quote your files word for word.", href: "/admin?tab=ai", cta: "Connect" }] : []),
  ];
  const done = steps.filter((x) => x.done).length;
  if (done === steps.length) return null;

  return (
    <section className="site-wrap relative pt-10" aria-label="Getting started">
      <div className="flex items-end justify-between gap-6 border-b border-white/15 pb-6">
        <h2 className="font-serif text-[clamp(22px,2.2vw,30px)] !font-medium leading-[1.2] !tracking-[-0.025em]">Getting started</h2>
        <span className="flex items-center gap-5 text-[13px] text-muted">
          {done} of {steps.length} done
          <Link href="/guide" className="py-1 hover:text-white">Guide</Link>
          <button className="py-1 hover:text-white" onClick={() => (localStorage.setItem(key, "hidden"), setHidden(true))}>Hide</button>
        </span>
      </div>
      <ol>
        {steps.map((x) => (
          <li key={x.title} className="border-b border-white/15">
            <Link href={x.href} className="group flex items-center gap-5 py-5 transition-colors hover:bg-white/[0.02]">
              <span className={cx("flex h-6 w-6 shrink-0 items-center justify-center border", x.done ? "border-white bg-white text-on-ink" : "border-white/35")}>
                {x.done && <Check size={14} aria-label="Done" />}
              </span>
              <span className={cx("min-w-0 flex-1", x.done && "opacity-55")}>
                <span className="block font-serif text-[18px]">{x.title}</span>
                <span className="mt-0.5 block text-[14px] text-muted">{x.body}</span>
              </span>
              {!x.done && <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-muted group-hover:text-white">{x.cta} <ArrowUpRight size={15} strokeWidth={1.4} /></span>}
            </Link>
          </li>
        ))}
      </ol>
      {!s.content && (
        <div className="flex flex-wrap items-center justify-between gap-4 pt-5">
          <p className="text-[14px] text-muted">Just looking? Load three example pages and ask “How many days of leave do I get?”</p>
          <Button
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                await api(ws("/examples"), { method: "POST" });
                state.reload();
                onExamples();
              } catch (e: any) {
                setError(e.message);
              }
              setBusy(false);
            }}
          >
            {busy ? "Loading…" : "Load examples"}
          </Button>
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}
