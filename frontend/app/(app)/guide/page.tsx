"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { suggestions } from "@/lib/business";
import { useWorkspace } from "@/lib/workspace";
import { TalkToEngineer } from "@/components/TalkToEngineer";
import { PageHeader } from "@/components/ui";

type Topic = { id: string; title: string; about: string; steps: string[]; href: string; cta: string };

export default function GuidePage() {
  const { business, workspace, isAdmin, user } = useWorkspace();
  const ask = suggestions(business)[0];
  const platformAdmin = user.admin_role === "it_admin";

  const groups: { title: string; topics: Topic[] }[] = [
    {
      title: "Start here",
      topics: [
        ...(isAdmin ? [{ id: "business", title: "Tell modAI about your business", about: "What you do, who you serve and the words you use. The assistant reads this before every answer, and your logo goes on invoices.", steps: ["Answer a few short questions.", "Add your logo and address if you send invoices.", "Come back and change anything when it stops being true."], href: "/start", cta: business?.status === "done" ? "Change your answers" : "Answer the questions" }] : []),
        { id: "add", title: "Add documents", about: "modAI only knows what you give it. Start with whatever people ask you about most.", steps: ["Open Knowledge and drop in PDF, Word, text or CSV files.", "Wait for “Indexed” next to each file. It usually takes a few seconds.", "Tick “Upload as private” for a file only you should see."], href: "/knowledge", cta: "Add documents" },
        { id: "ask", title: "Ask a question", about: "Ask the way you would ask a colleague. Every answer has small numbers that open the page it came from.", steps: [`Open Assistant and type, for example: “${ask}”`, "Click a number to check the source.", "Ask a follow-up. It remembers the conversation."], href: `/assistant?q=${encodeURIComponent(ask)}`, cta: "Try this question" },
      ],
    },
    {
      title: "Everyday work",
      topics: [
        { id: "write", title: "Write a page", about: "Notes, policies and plans. Whatever you write can be found and quoted in answers.", steps: ["Open Documents and choose New document.", "Pick a template or start empty. It saves as you type.", "Select some text to have the assistant shorten, fix or continue it."], href: "/documents", cta: "Open Documents" },
        { id: "invoice", title: "Send an invoice", about: "Describe the job in a sentence. The sums are worked out by code, never guessed.", steps: ["Open Invoices and type something like “Acme Corp, 10 hours of design at 2,000, due in 15 days”.", "Check the draft and correct anything.", "Download the PDF, or email it from the same page."], href: "/invoices", cta: "Open Invoices" },
        { id: "projects", title: "Group work into projects", about: "Keep the pages for one job or client together.", steps: ["Create a project.", "On a page, open the menu and choose Move to project.", "Open the project to see everything in one place."], href: "/projects", cta: "Open Projects" },
        { id: "workflows", title: "Repeat a task", about: "Workflows run the same steps every time, such as summarising a set of documents.", steps: ["Pick a workflow and press Run.", "Choose the documents it should use.", "Read the result. Workflows that write a page link to it."], href: "/workflows", cta: "See workflows" },
      ],
    },
    {
      title: "Working together",
      topics: [
        { id: "team", title: "Invite your team", about: "People you invite see this workspace and nothing else.", steps: workspace.kind === "personal" ? ["This workspace is private to you, so first create a team workspace under Settings, Workspaces.", "Open it, then go to Settings, Workspace & members.", "Under “Invite with a link”, make a link and send it."] : ["Open Settings, then Workspace & members.", "Under “Invite with a link”, make a link and send it.", "Choose Viewer for people who should only read."], href: `/settings?tab=${workspace.kind === "personal" ? "workspaces" : "workspace"}`, cta: "Open Settings" },
        { id: "review", title: "Keep pages right", about: "Old pages give wrong answers. Give important ones an owner and a date to check them.", steps: ["Open a page and press Verify.", "Choose how often it should be checked.", "Review lists the pages that are due."], href: "/review", cta: "Open Review" },
        { id: "hub", title: "Read what others published", about: "The Knowledge Hub holds handbooks and policies shared with your role or department.", steps: ["Open the Hub to see what is shared with you.", "Search it, or just ask the assistant."], href: "/hub", cta: "Open the Hub" },
      ],
    },
    ...(platformAdmin ? [{
      title: "For administrators",
      topics: [
        { id: "ai", title: "Connect an AI model", about: "Without one, answers quote your documents word for word. With one, modAI writes them out and works through harder questions.", steps: ["Open Administration, then AI connection.", "Choose a model on your own server, or an outside service.", "Press Test and save."], href: "/admin?tab=ai", cta: "Connect a model" },
        { id: "email", title: "Set up email", about: "So invoices and invitations can be sent from modAI.", steps: ["Open Administration, then Email.", "Enter the details of your mail server.", "Press Test and save. You get a test message."], href: "/admin?tab=email", cta: "Set up email" },
      ],
    }] : []),
  ];

  return (
    <div className="site-wrap py-10">
      <PageHeader title="Guide" description="What modAI can do, and how to do it." />
      <div className="grid gap-x-[6%] gap-y-10 lg:grid-cols-[210px_1fr]">
        <nav aria-label="Topics" className="hidden self-start lg:sticky lg:top-8 lg:block">
          {groups.map((g) => (
            <div key={g.title} className="mb-6">
              <p className="eyebrow mb-2">{g.title}</p>
              {g.topics.map((t) => <a key={t.id} href={`#${t.id}`} className="block py-1.5 text-[14.5px] text-muted hover:text-ink">{t.title}</a>)}
            </div>
          ))}
        </nav>
        <div className="min-w-0 space-y-16">
          {groups.map((g) => (
            <section key={g.title}>
              <h2 className="border-b border-white/15 pb-5 font-serif text-[clamp(22px,2.2vw,30px)] !font-medium leading-[1.2] !tracking-[-0.025em]">{g.title}</h2>
              {g.topics.map((t) => (
                <article key={t.id} id={t.id} className="grid scroll-mt-6 gap-x-10 gap-y-5 border-b border-white/15 py-8 md:grid-cols-2">
                  <div>
                    <h3 className="font-serif text-[19px] leading-snug">{t.title}</h3>
                    <p className="mt-2.5 text-[15px] leading-[1.6] text-muted">{t.about}</p>
                    <Link href={t.href} className="mt-4 inline-flex min-h-9 items-center gap-1.5 text-[14.5px] text-ink underline decoration-white/30 underline-offset-4 hover:decoration-white">{t.cta} <ArrowUpRight size={15} strokeWidth={1.5} aria-hidden /></Link>
                  </div>
                  <ol className="list-decimal space-y-2.5 pl-5 text-[15px] leading-[1.55] text-white/85 marker:text-faint">
                    {t.steps.map((s) => <li key={s} className="pl-1.5">{s}</li>)}
                  </ol>
                </article>
              ))}
            </section>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <p className="text-[15px] text-muted">Still stuck? A person can help you set it up.</p>
            <TalkToEngineer className="inline-flex h-11 items-center gap-2 border border-white/25 px-4 text-[14px] font-medium hover:bg-white/[0.13]" />
          </div>
        </div>
      </div>
    </div>
  );
}
