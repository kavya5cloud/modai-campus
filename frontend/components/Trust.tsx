"use client";

import { useState } from "react";
import { BadgeCheck, CircleAlert, CircleDashed, PencilLine } from "lucide-react";
import { api, type DocSummary, type Trust, type TrustStatus, type User } from "@/lib/api";
import { useApi } from "@/lib/hooks";
import { useWorkspace } from "@/lib/workspace";
import { Button, Select, cx } from "./ui";

export const TRUST_LABEL: Record<TrustStatus, string> = {
  verified: "Verified",
  changed: "Edited since verified",
  review_due: "Review due",
  unverified: "Not verified",
};

const ICON = { verified: BadgeCheck, changed: PencilLine, review_due: CircleAlert, unverified: CircleDashed };

const TONE: Record<TrustStatus, string> = {
  verified: "text-accent",
  changed: "text-warn",
  review_due: "text-danger",
  unverified: "text-faint",
};

/** Small inline marker. `quiet` hides the unverified state (for lists and citations). */
export function TrustBadge({ status, quiet = false, className }: { status?: TrustStatus | null; quiet?: boolean; className?: string }) {
  if (!status || (quiet && status === "unverified")) return null;
  const Icon = ICON[status];
  return (
    <span className={cx("inline-flex items-center gap-1 text-[12px] tracking-[-0.005em]", TONE[status], className)} title={TRUST_LABEL[status]}>
      <Icon size={13} strokeWidth={1.75} />
      {TRUST_LABEL[status]}
    </span>
  );
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "");

type Member = { id: string; role: string; user: User };

const INTERVALS: [string, string][] = [
  ["", "Never"],
  ["30", "Every month"],
  ["90", "Every 3 months"],
  ["180", "Every 6 months"],
  ["365", "Every year"],
];

/**
 * Owner, verification and review period for one document. `canEdit` is the viewer's edit right;
 * the page's owner may verify even without it.
 */
export function TrustPanel({ doc, canEdit, onChange }: { doc: DocSummary; canEdit: boolean; onChange: (d: DocSummary) => void }) {
  const { ws, user } = useWorkspace();
  const members = useApi<Member[]>(ws("/members"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const t: Trust | undefined = doc.trust;
  if (!t) return null;
  const name = (id: string | null) => (id ? members.data?.find((m) => m.user.id === id)?.user.name ?? "A former member" : "Nobody");
  const mayVerify = canEdit || t.owner_id === user.id;

  async function run(path: string, init: { method: string; body?: unknown }) {
    setBusy(true);
    setError("");
    try {
      onChange(await api<DocSummary>(ws(`/documents/${doc.id}${path}`), init));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 text-[13px]">
      <div className="flex items-center justify-between gap-3">
        <TrustBadge status={t.status} />
        {mayVerify && (
          <Button size="sm" variant={t.status === "verified" ? "secondary" : "primary"} disabled={busy} onClick={() => run("/verify", { method: "POST" })}>
            <BadgeCheck size={13} /> {t.status === "verified" ? "Verify again" : "Verify"}
          </Button>
        )}
      </div>
      <p className="leading-relaxed text-muted">
        {t.verified_at
          ? `Verified by ${name(t.verified_by)} on ${day(t.verified_at)} (version ${t.verified_version}).`
          : "Nobody has confirmed this page is correct yet."}
        {t.review_due_at && ` Next review ${day(t.review_due_at)}.`}
      </p>
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2.5">
        <dt className="font-mono text-[11px] uppercase tracking-[0.12em] text-faint">Owner</dt>
        <dd>
          {canEdit ? (
            <Select
              className="w-full"
              value={t.owner_id ?? ""}
              disabled={busy}
              onChange={(e) => run("/trust", { method: "PUT", body: { owner_id: e.target.value || null } })}
            >
              <option value="">Nobody</option>
              {members.data?.map((m) => (
                <option key={m.user.id} value={m.user.id}>{m.user.name}</option>
              ))}
            </Select>
          ) : (
            <span className="text-ink">{name(t.owner_id)}</span>
          )}
        </dd>
        <dt className="font-mono text-[11px] uppercase tracking-[0.12em] text-faint">Review</dt>
        <dd>
          {canEdit ? (
            <Select
              className="w-full"
              value={t.review_interval_days ? String(t.review_interval_days) : ""}
              disabled={busy}
              onChange={(e) => run("/trust", { method: "PUT", body: { review_interval_days: e.target.value ? Number(e.target.value) : null } })}
            >
              {INTERVALS.map(([v, l]) => (
                <option key={v} value={v}>{l}</option>
              ))}
              {t.review_interval_days && !INTERVALS.some(([v]) => v === String(t.review_interval_days)) && (
                <option value={String(t.review_interval_days)}>Every {t.review_interval_days} days</option>
              )}
            </Select>
          ) : (
            <span className="text-ink">{INTERVALS.find(([v]) => v === String(t.review_interval_days ?? ""))?.[1] ?? `Every ${t.review_interval_days} days`}</span>
          )}
        </dd>
      </dl>
      {t.verified_at && mayVerify && (
        <button className="text-[12px] text-faint hover:text-danger" disabled={busy} onClick={() => run("/verify", { method: "DELETE" })}>
          Withdraw verification
        </button>
      )}
      {error && <p className="text-[12px] text-danger">{error}</p>}
    </div>
  );
}

/** The document side panel: loads the page's current trust state (it changes as the page is edited). */
export function TrustTab({ docId, canEdit, onStatus }: { docId: string; canEdit: boolean; onStatus?: (s: TrustStatus) => void }) {
  const { ws } = useWorkspace();
  const d = useApi<DocSummary>(ws(`/documents/${docId}`));
  if (!d.data) return <p className="px-5 py-5 text-[13px] text-faint">Loading…</p>;
  return (
    <div className="h-full space-y-6 overflow-y-auto px-5 py-5">
      <TrustPanel
        doc={d.data}
        canEdit={canEdit}
        onChange={(next) => {
          d.setData(next);
          if (next.trust) onStatus?.(next.trust.status);
        }}
      />
      <p className="border-t border-line pt-5 text-[12.5px] leading-relaxed text-faint">
        Verified pages rank higher in search, and the assistant and connected agents see which sources are verified, edited since, or overdue for review.
      </p>
    </div>
  );
}
