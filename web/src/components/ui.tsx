"use client";

import Alert from "@mui/material/Alert";
import MuiButton from "@mui/material/Button";
import MuiCard from "@mui/material/Card";
import Chip from "@mui/material/Chip";
import CircularProgress from "@mui/material/CircularProgress";
import LinearProgress from "@mui/material/LinearProgress";
import MuiSkeleton from "@mui/material/Skeleton";
import { forwardRef, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/cn";

// Shared building blocks. Since the black-and-gold redesign they render Material UI components (theme in
// src/theme/theme.ts); their props stay the same so every page picks the new look up without call-site changes.

// ───────────── Button ─────────────
type Variant = "primary" | "secondary" | "ghost" | "danger" | "success";
type Size = "sm" | "md" | "lg";

const buttonVariants = {
  primary: { variant: "contained", color: "primary", sx: {} },
  secondary: { variant: "outlined", color: "inherit", sx: { borderColor: "divider", "&:hover": { borderColor: "primary.main" } } },
  ghost: { variant: "text", color: "inherit", sx: {} },
  danger: { variant: "outlined", color: "error", sx: {} },
  success: { variant: "contained", color: "success", sx: {} },
} as const;
const buttonSizes = { sm: "small", md: "medium", lg: "large" } as const;

export const Button = forwardRef<
  HTMLButtonElement,
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "color"> & { variant?: Variant; size?: Size; loading?: boolean }
>(function Button({ className, variant = "primary", size = "md", loading, disabled, children, ...props }, ref) {
  const v = buttonVariants[variant];
  return (
    <MuiButton
      ref={ref}
      variant={v.variant}
      color={v.color}
      size={buttonSizes[size]}
      loading={loading ?? false}
      disabled={disabled}
      className={className}
      sx={{ gap: 1, whiteSpace: "nowrap", ...v.sx }}
      {...props}
    >
      {children}
    </MuiButton>
  );
});

// ───────────── Card ─────────────
export function Card({ className, children, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <MuiCard className={className} {...props}>
      {children}
    </MuiCard>
  );
}
export function CardHeader({ title, subtitle, action, className }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn("flex items-start justify-between gap-3 px-5 pt-5", className)}>
      <div>
        <h2 className="text-base font-semibold tracking-tight">{title}</h2>
        {subtitle ? <p className="mt-0.5 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {action}
    </div>
  );
}
export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-5 pb-5 pt-4", className)} {...props} />;
}

// ───────────── Badge / chip ─────────────
export type Tone = "neutral" | "ok" | "warn" | "bad" | "info" | "primary";
const chipColor = { neutral: "default", ok: "success", warn: "warning", bad: "error", info: "info", primary: "primary" } as const;
export function Badge({ tone = "neutral", className, children, title }: { tone?: Tone; className?: string; children: ReactNode; title?: string }) {
  return (
    <Chip
      component="span" // badges sit inline inside <p> text; a <div> there is invalid HTML
      size="small"
      variant="outlined"
      color={chipColor[tone]}
      title={title}
      className={className}
      label={children}
      sx={{ height: 22, fontSize: 12, "& .MuiChip-label": { display: "inline-flex", alignItems: "center", gap: 0.5, px: 1 } }}
    />
  );
}

// ───────────── Form ─────────────
// Native fields (so every caller's ref/onChange types stay exact), styled like MUI outlined inputs.
const field =
  "w-full rounded-[10px] border border-border bg-card px-3 text-sm text-fg transition-colors placeholder:text-muted/70 hover:border-muted/60 focus:border-primary focus:outline-2 focus:outline-primary/25 disabled:opacity-60";

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...p }, ref) {
  return <input ref={ref} className={cn(field, "h-10", className)} {...p} />;
});
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...p }, ref) {
  return <textarea ref={ref} className={cn(field, "min-h-24 py-2", className)} {...p} />;
});
export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, ...p }, ref) {
  return <select ref={ref} className={cn(field, "h-10", className)} {...p} />;
});
export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1.5", className)}>
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint ? <span className="block text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

// ───────────── Misc ─────────────
const progressColor = { primary: "primary", ok: "success", warn: "warning", bad: "error" } as const;
export function Progress({ value, max, tone = "primary" }: { value: number; max: number; tone?: "primary" | "ok" | "warn" | "bad" }) {
  const pct = max > 0 ? Math.min(100, Math.max(0, (value / max) * 100)) : 0;
  return (
    <LinearProgress
      variant="determinate"
      value={pct}
      color={progressColor[tone]}
      aria-valuenow={Math.round(pct)}
      sx={{ height: 8, borderRadius: 99, bgcolor: "var(--card2)", "& .MuiLinearProgress-bar": { borderRadius: 99 } }}
    />
  );
}

export function Spinner({ className }: { className?: string }) {
  return <CircularProgress size={16} thickness={5} color="inherit" className={className} aria-label="Loading" />;
}

export function Skeleton({ className }: { className?: string }) {
  return <MuiSkeleton variant="rounded" className={className} sx={{ bgcolor: "var(--card2)" }} />;
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-4 py-8 text-center">
      <p className="font-medium">{title}</p>
      {children ? <div className="mt-1 text-sm text-muted">{children}</div> : null}
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div>
      <div className="text-xs font-medium uppercase tracking-wide text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">{value}</div>
      {hint ? <div className="mt-0.5 text-xs text-muted">{hint}</div> : null}
    </div>
  );
}

const alertSeverity = { info: "info", warn: "warning", bad: "error", ok: "success" } as const;
export function Notice({ tone = "info", children, className }: { tone?: "info" | "warn" | "bad" | "ok"; children: ReactNode; className?: string }) {
  return (
    <Alert severity={alertSeverity[tone]} variant="outlined" className={className} sx={{ borderRadius: "12px", fontSize: 14, "& .MuiAlert-message": { width: "100%" } }}>
      {children}
    </Alert>
  );
}
