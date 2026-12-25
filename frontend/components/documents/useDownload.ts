"use client";

import { useState } from "react";
import { renderDocuments, saveFile } from "@/lib/api";
import type { Format } from "@/lib/api";
import type { InvoiceDoc } from "@/lib/domain/types";
import { errorMessage, useToast } from "../ui/toast";
import { useWorkspace } from "../workspace";

export function useDownload() {
  const { data } = useWorkspace();
  const toast = useToast();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  async function make(docs: InvoiceDoc[], format: Format): Promise<File | null> {
    setProgress({ done: 0, total: docs.length });
    try {
      return await renderDocuments(docs, format, data, { onProgress: (done) => setProgress({ done, total: docs.length }) });
    } catch (e) {
      toast(errorMessage(e), "error");
      return null;
    } finally {
      setProgress(null);
    }
  }
  return {
    progress,
    busy: progress !== null,
    make,
    download: async (docs: InvoiceDoc[], format: Format) => {
      const file = await make(docs, format);
      if (file) saveFile(file);
      return file !== null;
    },
  };
}
