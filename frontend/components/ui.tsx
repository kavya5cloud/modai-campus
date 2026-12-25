"use client";

import clsx from "clsx";
import { X } from "lucide-react";
import { forwardRef, useEffect } from "react";
import { createPortal } from "react-dom";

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
        "inline-flex items-center justify-center gap-1.5 font-medium rounded-[3px] transition-[color,background-color,scale] duration-200 active:scale-[.97] disabled:cursor-not-allowed disabled:opacity-40",
        size === "sm" ? "h-7 px-3 text-xs" : "h-11 px-6 text-[14px]",
        variant === "primary" && "bg-paper !font-semibold text-on-ink hover:bg-white",
        variant === "secondary" && "bg-white/[0.06] text-ink ring-1 ring-white/25 hover:bg-white/[0.13]",
        variant === "ghost" && "text-muted hover:bg-hover hover:text-ink",
        variant === "danger" && "bg-white/[0.03] text-danger ring-1 ring-line-strong hover:bg-danger-soft",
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
        "h-10 w-full border border-line-strong/80 bg-white/[0.03] px-3.5 text-sm transition-colors placeholder:text-faint hover:border-line-strong focus:border-ink focus:outline-none",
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
          "w-full border border-line-strong/80 bg-white/[0.03] px-3.5 py-2.5 text-sm transition-colors placeholder:text-faint hover:border-line-strong focus:border-ink focus:outline-none",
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
      className={cx("h-10 border border-line-strong/80 bg-surface px-3 text-sm hover:border-line-strong focus:border-ink focus:outline-none", props.className)}
    />
  );
}

export function Label({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <span className="mb-2 block text-[12.5px] font-medium text-muted">
      {children}
      {hint && <span className="ml-1.5 normal-case tracking-normal text-faint">{hint}</span>}
    </span>
  );
}

export function Card({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cx("border border-line bg-surface", className)} {...props} />;
}

export function Badge({ tone = "neutral", children }: { tone?: "neutral" | "accent" | "warn" | "danger"; children: React.ReactNode }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-[2px] px-1.5 py-0.5 text-[12px] font-medium capitalize",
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
    <div className="mb-9 flex flex-wrap items-end justify-between gap-x-10 gap-y-6 pt-2 lg:pt-5">
      <div className="min-w-0">
        <h1 className="display text-[clamp(34px,4vw,54px)]">{title}</h1>
        {description && <p className="mt-3 max-w-[54ch] text-[16px] leading-[1.5] text-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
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
      <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-lg text-muted ring-1 ring-line">{icon}</div>
      <h3 className="font-serif text-[1.75rem]">{title}</h3>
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
  // Drawn on the body, so animated or filtered sections can't trap it.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center veil-in bg-[#0a1511b3] p-4 pt-[12vh] " onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx("pop-in w-full overflow-hidden rounded-[4px] bg-surface shadow-float ring-1 ring-line-strong", width)}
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
    </div>,
    document.body,
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return <p className="bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{children}</p>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-md bg-subtle", className)} />;
}
