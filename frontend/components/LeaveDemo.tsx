"use client";

import { useEffect } from "react";
import { isDemo, setDemo } from "@/lib/demo";

/** On pages that lead to real work, so that nobody enters their own invoices into the demo. */
export function LeaveDemo() {
  useEffect(() => { if (isDemo()) setDemo(false); }, []);
  return null;
}
