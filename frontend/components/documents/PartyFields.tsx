"use client";

import { gstinProblem } from "@/lib/domain/gstin";
import { OUTSIDE_INDIA } from "@/lib/domain/states";
import type { Party } from "@/lib/domain/types";
import { Input, StateSelect } from "../ui/fields";

export function PartyFields({ value, onChange, errors = {} }: { value: Party; onChange: (p: Party) => void; errors?: Partial<Record<keyof Party, string>> }) {
  const set = (change: Partial<Party>) => onChange({ ...value, ...change });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Input label="Name" required autoComplete="off" value={value.name} error={errors.name} onChange={(e) => set({ name: e.target.value })} />
      <Input label="GSTIN" hint="Leave empty for consumers" maxLength={15} value={value.gstin} error={errors.gstin}
        onChange={(e) => {
          const gstin = e.target.value.toUpperCase().replace(/\s/g, "");
          // The first two digits of a valid GSTIN are the state.
          set({ gstin, ...(gstinProblem(gstin) === null && { stateCode: gstin.slice(0, 2), country: "India" }) });
        }} />
      <Input label="Email" type="email" value={value.email} error={errors.email} onChange={(e) => set({ email: e.target.value })} />
      <Input label="Phone" type="tel" value={value.phone} onChange={(e) => set({ phone: e.target.value })} />
      <Input label="Address" className="sm:col-span-2" value={value.address1} onChange={(e) => set({ address1: e.target.value })} />
      <Input label="Area or landmark" className="sm:col-span-2" value={value.address2} onChange={(e) => set({ address2: e.target.value })} />
      <Input label="City" value={value.city} onChange={(e) => set({ city: e.target.value })} />
      <Input label="PIN code" inputMode="numeric" value={value.pincode} onChange={(e) => set({ pincode: e.target.value })} />
      <StateSelect label="State" required abroad value={value.stateCode} error={errors.stateCode}
        onChange={(stateCode) => set({ stateCode, country: stateCode === OUTSIDE_INDIA ? (value.country === "India" ? "" : value.country) : "India" })} />
      {value.stateCode === OUTSIDE_INDIA && <Input label="Country" value={value.country} onChange={(e) => set({ country: e.target.value })} />}
    </div>
  );
}
