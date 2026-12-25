"use client";

import { useEffect } from "react";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/misc";

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <Notice tone="error" action={<Button size="sm" variant="secondary" onClick={reset}>Try again</Button>}>
      This page could not be shown. Your saved data is not affected.
    </Notice>
  );
}
