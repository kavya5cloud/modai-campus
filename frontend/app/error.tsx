"use client";

import { useEffect } from "react";
import { Message } from "@/components/Message";
import { TalkToEngineer } from "@/components/TalkToEngineer";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => console.error(error), [error]);
  return (
    <Message title="Something went wrong" body="This page hit a problem. Your saved work is safe. Try again, and tell us if it keeps happening.">
      <button onClick={() => retry()} className="site-cta">Try again</button>
      <TalkToEngineer className="inline-flex h-11 items-center gap-2 px-4 text-[14px] text-muted hover:text-ink" />
    </Message>
  );
}
