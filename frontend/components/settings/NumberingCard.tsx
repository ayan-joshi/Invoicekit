"use client";

import { useState } from "react";
import { today } from "@/lib/domain/dates";
import { DOC_LABEL, formatNumber, numberProblem, resolvePrefix } from "@/lib/domain/documents";
import type { DocType, Settings } from "@/lib/domain/types";
import { Button } from "../ui/Button";
import { Input } from "../ui/fields";
import { Card } from "../ui/misc";
import { errorMessage, useToast } from "../ui/toast";
import { useWorkspace } from "../workspace";

const TYPES: DocType[] = ["invoice", "credit_note", "quote"];

export function NumberingCard({ prefixes, onChange, unsaved }: { prefixes: Settings["prefixes"]; onChange: (p: Settings["prefixes"]) => void; unsaved: boolean }) {
  const { data, store, reload } = useWorkspace();
  const toast = useToast();
  const [next, setNext] = useState<Partial<Record<DocType, string>>>({});
  const [errors, setErrors] = useState<Partial<Record<DocType, string>>>({});
  const [busy, setBusy] = useState(false);

  async function apply(type: DocType) {
    setBusy(true);
    try {
      await store.setNextNumber(type, resolvePrefix(prefixes[type], today()), Number(next[type]));
      await reload();
      setNext({ ...next, [type]: undefined }); setErrors({ ...errors, [type]: undefined });
      toast("Next number updated");
    } catch (e) { setErrors({ ...errors, [type]: errorMessage(e) }); } finally { setBusy(false); }
  }
  return (
    <Card title="Numbering" description={<>{"{FY}"} becomes the financial year and restarts the count each April. GST allows up to 16 letters, digits, “-” and “/”.</>}>
      <div className="space-y-5">
        {TYPES.map((type) => {
          const resolved = resolvePrefix(prefixes[type], today());
          const n = data.counters[`${type}:${resolved}`] ?? 1;
          return (
            <div key={type} className="grid items-start gap-3 sm:grid-cols-2">
              <Input label={`${DOC_LABEL[type]} prefix`} maxLength={20} value={prefixes[type]} error={numberProblem(formatNumber(resolved, n))}
                hint={<>Next: <span className="font-medium text-ink">{formatNumber(resolved, n)}</span></>} onChange={(e) => onChange({ ...prefixes, [type]: e.target.value.trim() })} />
              <div className="flex items-start gap-2">
                <Input label="Continue from" className="flex-1" inputMode="numeric" placeholder={String(n)} value={next[type] ?? ""} error={errors[type]} disabled={unsaved}
                  hint={unsaved ? "Save your changes first" : "Only if you are moving from another system"} onChange={(e) => setNext({ ...next, [type]: e.target.value.replace(/\D/g, "") })} />
                <Button variant="secondary" className="mt-[26px]" loading={busy} disabled={!next[type] || unsaved} onClick={() => apply(type)}>Set</Button>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
