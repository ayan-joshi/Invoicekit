"use client";

import { useEffect, useRef, useState } from "react";
import { DEMO_DB, seedDemo, setDemo, setTourStep } from "@/lib/demo";
import { LocalStore } from "@/lib/store/local";
import { LinkButton } from "./ui/Button";
import { Loading, Notice } from "./ui/misc";
import { errorMessage } from "./ui/toast";

/** Fills the demo database afresh, then opens the app on it. */
export function StartDemo() {
  const started = useRef(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const store = new LocalStore(indexedDB, DEMO_DB);
    store.subscribe(() => {}); // Tells a demo open in another tab that its records were replaced.
    const fill = async () => { await store.erase(); await seedDemo(store); };
    (navigator.locks ? navigator.locks.request("ik-demo", fill) : fill())
      .then(() => { setDemo(true); setTourStep(0); window.location.replace("/dashboard"); })
      .catch((e) => setFailure(errorMessage(e)));
  }, []);

  if (failure) return <main className="mx-auto max-w-lg p-6"><Notice tone="error" action={<LinkButton size="sm" variant="secondary" href="/">Back</LinkButton>}>{failure}</Notice></main>;
  return <main><Loading label="Preparing the demo shop" /></main>;
}
