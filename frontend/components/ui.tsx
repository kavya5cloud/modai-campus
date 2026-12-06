"use client";

import clsx from "clsx";
import { X } from "lucide-react";
import { forwardRef, useEffect } from "react";

export const cx = clsx;

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
};

export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button(
  { variant = "secondary", size = "md", className, ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-full font-medium tracking-[-0.005em] transition-all duration-150 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40",
        size === "sm" ? "h-7 px-3 text-xs" : "h-9 px-4 text-[13px]",
        variant === "primary" && "bg-ink text-white shadow-[0_1px_2px_rgb(0_0_0/0.15)] hover:bg-[#2b2a27]",
        variant === "secondary" && "bg-surface text-ink shadow-[var(--shadow-soft)] ring-1 ring-line hover:ring-line-strong",
        variant === "ghost" && "text-muted hover:bg-hover hover:text-ink",
        variant === "danger" && "bg-surface text-danger ring-1 ring-line hover:bg-danger-soft",
        className,
      )}
      {...props}
    />
  );
});

export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className, ...props },
  ref,
) {
  return (
    <input
      ref={ref}
      className={cx(
        "h-10 w-full rounded-2xl border border-line/80 bg-surface px-3.5 text-sm transition-colors placeholder:text-faint hover:border-line-strong focus:border-ink/40 focus:outline-none focus:ring-4 focus:ring-ink/[0.04]",
        className,
      )}
      {...props}
    />
  );
});

export const Textarea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function Textarea({ className, ...props }, ref) {
    return (
      <textarea
        ref={ref}
        className={cx(
          "w-full rounded-2xl border border-line/80 bg-surface px-3.5 py-2.5 text-sm transition-colors placeholder:text-faint hover:border-line-strong focus:border-ink/40 focus:outline-none focus:ring-4 focus:ring-ink/[0.04]",
          className,
        )}
        {...props}
      />
    );
  },
);

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      {...props}
      className={cx("h-10 rounded-2xl border border-line/80 bg-surface px-3 text-sm hover:border-line-strong focus:border-ink/40 focus:outline-none", props.className)}
    />
  );
}

export function Label({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <span className="mb-1.5 block text-xs font-medium text-muted">
      {children}
      {hint && <span className="ml-1 font-normal text-faint">{hint}</span>}
    </span>
  );
}

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx("rounded-2xl border border-line/80 bg-surface shadow-[var(--shadow-soft)]", className)} {...props} />;
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "accent" | "warn" | "danger"; children: React.ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium capitalize",
        tone === "neutral" && "bg-subtle text-muted",
        tone === "accent" && "bg-accent-soft text-accent",
        tone === "warn" && "bg-warn-soft text-warn",
        tone === "danger" && "bg-danger-soft text-danger",
      )}
    >
      {children}
    </span>
  );
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cx("inline-block h-4 w-4 animate-spin rounded-full border-[1.5px] border-line border-t-ink", className)} />;
}

export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-serif text-[2.6rem] leading-[1.05]">{title}</h1>
        {description && <p className="mt-2 max-w-xl text-[14px] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-20 text-center">
      <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-full bg-surface text-muted shadow-[var(--shadow-soft)] ring-1 ring-line">{icon}</div>
      <h3 className="font-serif text-2xl">{title}</h3>
      <p className="mt-2 max-w-sm text-sm leading-relaxed text-muted">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
  width = "max-w-lg",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  width?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-[#161614]/25 p-4 pt-[12vh] backdrop-blur-sm" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx("w-full overflow-hidden rounded-2xl bg-surface shadow-float ring-1 ring-black/5", width)}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 pb-1 pt-5">
          <h2 className="font-serif text-[1.6rem] leading-tight">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-faint hover:bg-hover hover:text-ink" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="px-6 pb-6 pt-4">{children}</div>
      </div>
    </div>
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return <p className="rounded-xl bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{children}</p>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-md bg-subtle", className)} />;
}
