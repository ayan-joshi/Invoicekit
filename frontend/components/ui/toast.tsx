"use client";

import { clsx } from "clsx";
import { X } from "lucide-react";
import { createContext, useCallback, useContext, useRef, useState } from "react";
import type { ReactNode } from "react";
import { RuleError } from "@/lib/domain/documents";

type Show = (message: string, tone?: "success" | "error") => void;
const ToastContext = createContext<Show>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; message: string; tone: "success" | "error" }[]>([]);
  const next = useRef(0);
  const close = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const show = useCallback<Show>((message, tone = "success") => {
    const id = next.current++;
    setToasts((t) => [...t.slice(-2), { id, message, tone }]);
    // Errors stay until dismissed.
    if (tone === "success") setTimeout(() => close(id), 5000);
  }, [close]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-20 z-50 flex flex-col items-center gap-2 lg:bottom-6">
        {toasts.map((t) => (
          <div key={t.id} className={clsx("pointer-events-auto flex max-w-md items-center gap-3 rounded-lg px-4 py-2.5 text-sm text-white shadow-lg", t.tone === "error" ? "bg-red-800" : "bg-ink")}>
            <span className="min-w-0 flex-1">{t.message}</span>
            <button type="button" aria-label="Dismiss" onClick={() => close(t.id)} className="-mr-1 p-1 opacity-80 hover:opacity-100"><X className="h-4 w-4" aria-hidden /></button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** A message for the user. Unexpected errors are logged in full and shown generically. */
export function errorMessage(e: unknown): string {
  if (e instanceof RuleError) return e.message;
  console.error(e);
  if (e instanceof TypeError && /fetch|network/i.test(e.message)) return "Could not reach the server. Check your connection and try again.";
  return "Something went wrong and nothing was saved. Try again.";
}
