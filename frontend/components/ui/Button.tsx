import { clsx } from "clsx";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps } from "react";

type Variant = "primary" | "secondary" | "ghost" | "danger";
type Size = "sm" | "md";

function styles(variant: Variant, size: Size, className?: string) {
  return clsx(
    "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-lg font-medium transition active:scale-[0.98]",
    "disabled:pointer-events-none disabled:opacity-50",
    variant === "primary" && "bg-brand text-white hover:bg-brand-dark",
    variant === "secondary" && "border border-line bg-white text-ink hover:bg-canvas",
    variant === "ghost" && "text-ink-soft hover:bg-ink/5 hover:text-ink",
    variant === "danger" && "bg-red-700 text-white hover:bg-red-800",
    size === "sm" ? "min-h-[44px] px-3 text-sm sm:min-h-[34px]" : "min-h-[44px] px-4 text-sm sm:min-h-[40px]",
    className,
  );
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
}

export function Button({ variant = "primary", size = "md", loading = false, children, className, disabled, type = "button", ...props }: ButtonProps) {
  return (
    <button {...props} type={type} disabled={disabled || loading} aria-busy={loading || undefined} className={styles(variant, size, className)}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
      {children}
    </button>
  );
}

export function LinkButton({ variant = "primary", size = "md", className, ...props }: ComponentProps<typeof Link> & { variant?: Variant; size?: Size; className?: string }) {
  return <Link {...props} className={styles(variant, size, className)} />;
}
