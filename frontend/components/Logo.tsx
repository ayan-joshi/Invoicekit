import { FileText } from "lucide-react";

export function Logo() {
  return (
    <span className="inline-flex items-center gap-2 text-lg font-semibold tracking-tight text-brand">
      <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand text-white"><FileText className="h-[18px] w-[18px]" aria-hidden /></span>
      InvoiceKit
    </span>
  );
}
