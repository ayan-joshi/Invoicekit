"use client";

import { useState } from "react";
import { monthLabel } from "@/lib/domain/dates";
import { formatMoney } from "@/lib/domain/money";
import type { Paise } from "@/lib/domain/types";

const short = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });

/** Net sales per month. One series, so one colour and no legend; the table carries every value. */
export function SalesChart({ months }: { months: { month: string; value: Paise }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(1, ...months.map((m) => m.value));
  const shown = hover ?? months.length - 1;
  return (
    <figure>
      <figcaption className="mb-4 text-sm text-ink-soft" aria-live="off">
        <span className="font-medium text-ink">{monthLabel(months[shown].month)}</span> <span className="tabular-nums">{formatMoney(months[shown].value)}</span>
      </figcaption>
      <div className="flex h-40 items-end border-b border-line" aria-hidden onMouseLeave={() => setHover(null)}>
        {months.map((m, i) => (
          <div key={m.month} className="flex h-full flex-1 items-end justify-center" onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)}>
            <div className={`w-3/5 max-w-[28px] rounded-t bg-brand transition-opacity ${i === shown ? "" : "opacity-40"}`}
              style={{ height: m.value > 0 ? `max(2px, ${(m.value / max) * 100}%)` : 0 }} />
          </div>
        ))}
      </div>
      <div className="mt-2 flex text-xs text-ink-faint" aria-hidden>
        {months.map((m, i) => <span key={m.month} className={`flex-1 text-center ${i % 2 ? "hidden sm:block" : ""}`}>{monthLabel(m.month).slice(0, 3)}</span>)}
      </div>
      <p className="mt-2 text-xs text-ink-faint" aria-hidden>Highest month ₹{short.format(max / 100)}</p>
      <table className="sr-only"><caption>Net sales by month</caption><tbody>{months.map((m) => <tr key={m.month}><th scope="row">{monthLabel(m.month)}</th><td>{formatMoney(m.value)}</td></tr>)}</tbody></table>
    </figure>
  );
}
