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
        "inline-flex items-center justify-center gap-1.5 font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40",
        size === "sm" ? "h-7 px-3 text-xs" : "h-11 px-6 text-[14px]",
        variant === "primary" && "bg-white font-serif !font-medium !tracking-normal text-on-ink hover:bg-[#d9d8d4]",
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
    <span className="mb-2 block text-[11px] font-medium uppercase tracking-[0.14em] text-muted">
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
        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] uppercase tracking-[0.1em]",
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
    <div className="mb-12 border-b border-white/20 pb-10 pt-6 lg:pt-12">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <h1 className="site-enter text-balance font-serif text-[clamp(42px,6vw,84px)] leading-[0.98] !tracking-[-0.055em]">{title}</h1>
        <div className="flex w-full flex-col items-start gap-5 sm:w-auto sm:items-end">
          {actions && <div className="flex flex-wrap items-center gap-2 [&>*]:whitespace-nowrap">{actions}</div>}
          {description && <p className="max-w-sm text-[15px] leading-[1.5] text-white/80 sm:text-right">{description}</p>}
        </div>
      </div>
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
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4 pt-[12vh] backdrop-blur-[3px]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={cx("w-full overflow-hidden bg-surface shadow-float ring-1 ring-line-strong", width)}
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
