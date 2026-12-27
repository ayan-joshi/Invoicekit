import Link from "next/link";
import type { ReactNode } from "react";
import { AUTHOR_URL, REPO_URL } from "@/lib/site";
import { Logo } from "./Logo";

const link = "inline-flex min-h-[44px] items-center hover:text-ink hover:underline";

export function PublicFooter() {
  return (
    <footer className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-ink-soft sm:px-6 lg:flex-row lg:items-center lg:justify-between">
      <Logo />
      <nav aria-label="Footer" className="flex flex-wrap gap-x-5">
        <Link className={link} href="/demo" prefetch={false}>Demo</Link>
        <Link className={link} href="/privacy">Privacy</Link>
        <Link className={link} href="/terms">Terms</Link>
        <a className={link} href={REPO_URL}>Source code</a>
        <a className={link} href={AUTHOR_URL}>Built by Ayan Joshi</a>
      </nav>
    </footer>
  );
}

/** A plain text page such as the privacy notice. */
export function PublicPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <div className="bg-white">
      <header className="mx-auto max-w-6xl px-4 py-4 sm:px-6"><Link href="/"><Logo /></Link></header>
      <main className="mx-auto max-w-2xl px-4 pb-16 pt-6 sm:px-6">
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 text-sm text-ink-faint">Last updated {updated}</p>
        <div className="mt-8 space-y-4 leading-relaxed text-ink-soft [&_a]:text-brand [&_a]:underline [&_h2]:pt-4 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-ink [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-2">{children}</div>
      </main>
      <PublicFooter />
    </div>
  );
}
