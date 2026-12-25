"use client";

import { X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import type { FormEvent, ReactNode } from "react";

/** Native modal dialog: focus trap, Escape and inert background come from the browser. */
export function Dialog({ title, onClose, onSubmit, children, footer, wide }: {
  title: string; onClose: () => void; onSubmit?: () => void; children: ReactNode; footer: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onCancel={(e) => { e.preventDefault(); onClose(); }}
      className={`m-0 mt-auto max-h-[92dvh] w-full max-w-none rounded-t-2xl bg-white p-0 text-ink shadow-xl sm:m-auto sm:rounded-2xl ${wide ? "sm:max-w-3xl" : "sm:max-w-lg"}`}
    >
      <form noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); onSubmit?.(); }} className="flex max-h-[92dvh] flex-col">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id={titleId} className="text-base font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 grid h-11 w-11 place-items-center rounded-lg text-ink-faint hover:bg-canvas hover:text-ink sm:h-9 sm:w-9">
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        <div className="space-y-4 overflow-y-auto px-5 py-5">{children}</div>
        <div className="flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">{footer}</div>
      </form>
    </dialog>
  );
}
