"use client";
import Link from "next/link";
import { Button, PAGE_TITLE, Panel, buttonClass } from "@/components/ui/primitives";

/*
 * A PAGE THAT FAILED TO DRAW (UI review 2026-12-12). Without this boundary an error while a page rendered replaced the
 * whole studio, header included, with Next's bare white "Application error" screen. The header and the radio stay; the
 * page says what happened in the studio's panel, offers to try again, and the way back. The message is the error's own
 * (a digest only, for a server error: Next does not send its text to the browser).
 */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <Panel tone="dashed" className="max-w-lg space-y-3 px-8 py-10 text-center" data-page-error>
        <p className="font-mono text-meta uppercase tracking-[0.3em] text-danger">Something went wrong</p>
        <h1 className={PAGE_TITLE}>This page could not be drawn</h1>
        <p className="break-words text-sm leading-relaxed text-muted">
          {error.digest ? `The server could not build it (reference ${error.digest}).` : error.message || "An unexpected error stopped it."}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
          <Button variant="primary" onClick={() => reset()}>Try again</Button>
          <Link href="/projects" className={buttonClass("ghost", "md")}>Back to your projects</Link>
        </div>
      </Panel>
    </div>
  );
}
