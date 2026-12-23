"use client";

import Link from "next/link";
import { useState } from "react";
import { BadgeCheck } from "lucide-react";
import { api, type DocSummary, type TrustStatus } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { TRUST_LABEL, TrustBadge } from "@/components/Trust";
import { Button, PageHeader, Skeleton, cx } from "@/components/ui";

type Queue = {
  counts: Record<TrustStatus, number>;
  total: number;
  verified_share: number | null;
  items: DocSummary[];
  can_manage: boolean;
};

const ORDER: TrustStatus[] = ["verified", "changed", "review_due", "unverified"];
const BAR: Record<TrustStatus, string> = { verified: "bg-accent", changed: "bg-warn", review_due: "bg-danger", unverified: "bg-line-strong" };

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" }) : "");

export default function ReviewPage() {
  const { ws, workspace } = useWorkspace();
  const [mine, setMine] = useState(false);
  const q = useApi<Queue>(ws(`/review-queue${mine ? "?mine=true" : ""}`));
  const [busy, setBusy] = useState<string | null>(null);

  async function verify(d: DocSummary) {
    setBusy(d.id);
    try {
      await api(ws(`/documents/${d.id}/verify`), { method: "POST" });
      q.reload();
    } finally {
      setBusy(null);
    }
  }

  const data = q.data;
  return (
    <div className="mx-auto max-w-5xl px-6 py-10 lg:px-10">
      <PageHeader
        title="Review"
        description={`Pages in ${workspace.name} that may no longer be right. Verified pages rank higher in search, and the assistant and connected agents are told which sources are verified or overdue.`}
      />

      <section className="mb-12">
        <div className="mb-4 flex items-baseline justify-between">
          <h2 className="font-serif text-[1.35rem] tracking-[-0.03em]">Knowledge health</h2>
          <span className="font-mono text-[11px] uppercase tracking-[0.14em] text-faint">
            {data ? `${data.total} page${data.total === 1 ? "" : "s"}` : ""}
          </span>
        </div>
        {!data ? (
          <Skeleton className="h-24" />
        ) : (
          <>
            <div className="flex h-2 overflow-hidden rounded-[2px] bg-subtle">
              {ORDER.map((s) => (data.total ? <div key={s} className={BAR[s]} style={{ width: `${(data.counts[s] / data.total) * 100}%` }} /> : null))}
            </div>
            <div className="mt-5 grid grid-cols-2 divide-line border-y border-line sm:grid-cols-4 sm:divide-x">
              {ORDER.map((s) => (
                <div key={s} className="px-0 py-4 sm:px-5 first:sm:pl-0">
                  <p className="font-serif text-[2rem] leading-none">{data.counts[s]}</p>
                  <p className="mt-2 flex items-center gap-2 text-[12.5px] text-muted">
                    <span className={cx("h-1.5 w-1.5 rounded-full", BAR[s])} />
                    {TRUST_LABEL[s]}
                  </p>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      <section>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif text-[1.35rem] tracking-[-0.03em]">Needs attention</h2>
          <div className="flex rounded-[3px] border border-line p-0.5 text-[12.5px]">
            {[
              [false, "Everyone's"],
              [true, "Pages I own"],
            ].map(([v, l]) => (
              <button
                key={String(v)}
                onClick={() => setMine(v as boolean)}
                className={cx("rounded-[2px] px-3 py-1.5", mine === v ? "bg-hover text-ink" : "text-muted hover:text-ink")}
              >
                {l as string}
              </button>
            ))}
          </div>
        </div>
        <div className="divide-y divide-line border-y border-line">
          {!data && [0, 1, 2].map((i) => <Skeleton key={i} className="my-3 h-12" />)}
          {data && data.items.length === 0 && (
            <div className="flex flex-col items-center py-16 text-center">
              <BadgeCheck size={22} strokeWidth={1.5} className="text-accent" />
              <p className="mt-3 text-[14px] text-ink">Nothing is overdue.</p>
              <p className="mt-1 max-w-sm text-[13px] text-muted">
                Verify important pages and give them a review period from the panel on each document. They&apos;ll come back here when they need checking.
              </p>
            </div>
          )}
          {data?.items.map((d, i) => (
            <div key={d.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-4">
              <span className="w-6 font-mono text-[11px] text-faint">{String(i + 1).padStart(2, "0")}</span>
              <div className="min-w-0 flex-1">
                <Link href={`/documents/${d.id}`} className="block truncate text-[14.5px] text-ink hover:underline">
                  {d.title || "Untitled"}
                </Link>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-muted">
                  <TrustBadge status={d.trust?.status} />
                  {d.trust?.status === "review_due" && d.trust.review_due_at && <span>due {day(d.trust.review_due_at)}</span>}
                  {d.trust?.status === "changed" && <span>edited {day(d.updated_at)}, verified version {d.trust.verified_version}</span>}
                </p>
              </div>
              {(d.permission === "edit" || d.permission === "manage") && (
                <Button size="sm" variant="secondary" disabled={busy === d.id} onClick={() => verify(d)}>
                  <BadgeCheck size={13} /> Still correct
                </Button>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
