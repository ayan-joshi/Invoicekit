import type { Metadata } from "next";
import { LeaveDemo } from "@/components/LeaveDemo";
import { LoginForm } from "@/components/LoginForm";

export const metadata: Metadata = { title: "Sign in" };

/** /auth/callback adds ?error when the sign-in could not be completed. */
export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <><LeaveDemo /><LoginForm failed={"error" in (await searchParams)} /></>;
}
