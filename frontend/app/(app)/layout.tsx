import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/components/AppShell";
import { ToastProvider } from "@/components/ui/toast";
import { WorkspaceProvider } from "@/components/workspace";

export const metadata: Metadata = { robots: { index: false } };

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <ToastProvider>
      <WorkspaceProvider><AppShell>{children}</AppShell></WorkspaceProvider>
    </ToastProvider>
  );
}
