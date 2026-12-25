import { clsx } from "clsx";
import { AlertTriangle, CheckCircle2, Info, Loader2 } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { DisplayStatus } from "@/lib/domain/documents";

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-ink-soft">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, description, actions, children, className, flush }: {
  title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; flush?: boolean;
}) {
  return (
    <section className={clsx("rounded-xl border border-line bg-white shadow-card", className)}>
      {title && (
        <div className="flex items-start justify-between gap-3 px-4 pt-4 sm:px-5">
          <div>
            <h2 className="text-base font-semibold">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-ink-soft">{description}</p>}
          </div>
          {actions}
        </div>
      )}
      <div className={flush ? (title ? "pt-3" : "") : "p-4 sm:p-5"}>{children}</div>
    </section>
  );
}

export function EmptyState({ icon: Icon, title, children, action }: { icon: LucideIcon; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-14 text-center">
      <div className="mb-4 grid h-12 w-12 place-items-center rounded-xl bg-brand-soft text-brand"><Icon className="h-6 w-6" aria-hidden /></div>
      <h2 className="font-semibold">{title}</h2>
      <p className="mt-1 max-w-sm text-sm text-ink-soft">{children}</p>
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

const TONES = {
  error: ["border-red-200 bg-red-50 text-red-900", AlertTriangle],
  warning: ["border-amber-200 bg-amber-50 text-amber-900", AlertTriangle],
  success: ["border-emerald-200 bg-emerald-50 text-emerald-900", CheckCircle2],
  info: ["border-brand/15 bg-brand-soft text-brand-dark", Info],
} as const;

export function Notice({ tone, children, action }: { tone: keyof typeof TONES; children: ReactNode; action?: ReactNode }) {
  const [style, Icon] = TONES[tone];
  return (
    <div role={tone === "error" ? "alert" : undefined} className={clsx("flex items-start gap-3 rounded-lg border px-4 py-3 text-sm", style)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1">{children}</div>
      {action}
    </div>
  );
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" className="flex min-h-[40vh] items-center justify-center gap-3 text-sm text-ink-soft">
      <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> {label}…
    </div>
  );
}

const STATUS: Record<DisplayStatus, [string, string]> = {
  draft: ["Draft", "bg-slate-100 text-slate-700"],
  unpaid: ["Unpaid", "bg-amber-100 text-amber-900"],
  partial: ["Part paid", "bg-sky-100 text-sky-900"],
  overdue: ["Overdue", "bg-red-100 text-red-800"],
  paid: ["Paid", "bg-emerald-100 text-emerald-900"],
  credited: ["Credited", "bg-slate-100 text-slate-700"],
  refund_due: ["Refund due", "bg-violet-100 text-violet-900"],
  cancelled: ["Cancelled", "bg-slate-100 text-slate-600 line-through"],
  issued: ["Issued", "bg-sky-100 text-sky-900"],
  accepted: ["Accepted", "bg-emerald-100 text-emerald-900"],
  declined: ["Declined", "bg-red-100 text-red-800"],
  expired: ["Expired", "bg-amber-100 text-amber-900"],
};
export const statusLabel = (s: DisplayStatus) => STATUS[s][0];

export function StatusBadge({ status }: { status: DisplayStatus }) {
  const [label, style] = STATUS[status];
  return <span className={clsx("inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium", style)}>{label}</span>;
}

export function Pills<T extends string>({ label, options, value, onChange }: { label: string; options: { value: T; label: string; count?: number }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4 py-1 sm:mx-0 sm:px-0">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}
          className={clsx("min-h-[44px] whitespace-nowrap rounded-full px-3.5 text-sm transition sm:min-h-[34px]",
            o.value === value ? "bg-brand text-white" : "text-ink-soft hover:bg-ink/5")}>
          {o.label}{o.count !== undefined && <>{" "}<span className="ml-1 tabular-nums opacity-70">{o.count}</span></>}
        </button>
      ))}
    </div>
  );
}
