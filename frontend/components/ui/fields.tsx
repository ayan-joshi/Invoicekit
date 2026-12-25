"use client";

import { clsx } from "clsx";
import { useId, useState } from "react";
import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { parseMoney, toDecimal } from "@/lib/domain/money";
import { OUTSIDE_INDIA, STATES } from "@/lib/domain/states";
import { RATE_OPTIONS } from "@/lib/domain/tax";

interface Common {
  label: string;
  /** Keeps the label for screen readers only, for inputs inside tables. */
  hideLabel?: boolean;
  error?: string | null;
  hint?: ReactNode;
  className?: string;
}

function Field({ id, label, hideLabel, error, hint, className, required, children }: Common & { id: string; required?: boolean; children: ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className={hideLabel ? "sr-only" : "mb-1.5 block text-sm font-medium text-ink"}>
        {label}
        {required && <span className="text-red-600" aria-hidden> *</span>}
      </label>
      {children}
      {error ? (
        <p id={`${id}-msg`} className="mt-1 text-xs text-red-700">{error}</p>
      ) : hint ? (
        <p id={`${id}-msg`} className="mt-1 text-xs text-ink-faint">{hint}</p>
      ) : null}
    </div>
  );
}

const aria = (id: string, c: Common) => ({
  id, "aria-invalid": c.error ? true : undefined, "aria-describedby": c.error || c.hint ? `${id}-msg` : undefined,
});

export function Input({ label, hideLabel, error, hint, className, inputClassName, ...props }: Common & { inputClassName?: string } & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  const c = { label, hideLabel, error, hint, className };
  return <Field id={id} {...c} required={props.required}><input {...props} {...aria(id, c)} className={clsx("control", inputClassName)} /></Field>;
}

export function Textarea({ label, hideLabel, error, hint, className, ...props }: Common & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  const c = { label, hideLabel, error, hint, className };
  return <Field id={id} {...c} required={props.required}><textarea rows={3} {...props} {...aria(id, c)} className="control" /></Field>;
}

export function Select({ label, hideLabel, error, hint, className, children, ...props }: Common & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  const c = { label, hideLabel, error, hint, className };
  return <Field id={id} {...c} required={props.required}><select {...props} {...aria(id, c)} className="control">{children}</select></Field>;
}

/** Number typed as text so partial input like "12." survives; reports paise. */
export function MoneyInput({ value, onChange, ...props }: Common & { value: number; onChange: (paise: number) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return <DecimalInput {...props} value={value} onChange={onChange} format={(p) => (!p ? "" : toDecimal(p).replace(/\.00$/, ""))} parse={parseMoney} placeholder="0.00" />;
}

export function QuantityInput({ value, onChange, ...props }: Common & { value: number; onChange: (n: number) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  return <DecimalInput {...props} value={value} onChange={onChange} format={(n) => (!n ? "" : String(n))} parse={(s) => (/^\d*\.?\d{0,3}$/.test(s) && /\d/.test(s) ? Number(s) : null)} placeholder="0" />;
}

function DecimalInput({ value, onChange, format, parse, ...props }: Common & {
  value: number; onChange: (n: number) => void; format: (n: number) => string; parse: (s: string) => number | null;
} & Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange">) {
  const [text, setText] = useState<string | null>(null);
  const invalid = text !== null && text !== "" && parse(text) === null;
  return (
    <Input
      {...props}
      inputMode="decimal"
      autoComplete="off"
      inputClassName="text-right tabular-nums"
      error={invalid ? "Enter a number." : props.error}
      value={text ?? format(value)}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        // NaN tells the form this field is invalid, so an earlier value is never submitted.
        onChange(t.trim() === "" ? 0 : parse(t) ?? NaN);
      }}
      onBlur={() => { if (!invalid) setText(null); }}
    />
  );
}

export function StateSelect({ value, onChange, abroad = false, ...props }: Common & { value: string; onChange: (code: string) => void; abroad?: boolean; required?: boolean; disabled?: boolean }) {
  return (
    <Select {...props} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">Choose a state</option>
      {STATES.map((s) => <option key={s.code} value={s.code}>{s.name} ({s.code})</option>)}
      {abroad && <option value={OUTSIDE_INDIA}>Outside India (export)</option>}
    </Select>
  );
}

export function RateSelect({ value, onChange, emptyLabel, ...props }: Common & { value: number | null; onChange: (bp: number | null) => void; emptyLabel?: string }) {
  const options = value !== null && value >= 0 && !RATE_OPTIONS.includes(value) ? [...RATE_OPTIONS, value].sort((a, b) => a - b) : RATE_OPTIONS;
  return (
    <Select {...props} value={value === null || value < 0 ? "" : value} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}>
      {emptyLabel && <option value="">{emptyLabel}</option>}
      {options.map((r) => <option key={r} value={r}>{r / 100}%</option>)}
    </Select>
  );
}

export function Checkbox({ label, hint, ...props }: { label: ReactNode; hint?: string } & Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  return (
    <label className="flex min-h-[44px] cursor-pointer items-center gap-3 text-sm sm:min-h-0">
      <input type="checkbox" {...props} className="h-4 w-4 shrink-0 accent-brand" />
      <span>{label}{hint && <span className="block text-xs text-ink-faint">{hint}</span>}</span>
    </label>
  );
}
