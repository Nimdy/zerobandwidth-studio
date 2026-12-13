"use client";
import Link from "next/link";
import { PAGE_TITLE, Panel, buttonClass } from "@/components/ui/primitives";

/*
 * THE STUDIO'S OWN 404 (UI review 2026-12-12). Without this file Next drew its default page: black type on a white
 * ground under the studio's dark header, which is what a deleted project's old link, a mistyped address or a removed
 * page opened onto. The same words in the studio's own panel, and the one way back. A client module because the
 * primitives are one (`buttonClass` cannot be called from a server component).
 */
export default function NotFound() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <Panel tone="dashed" className="max-w-lg space-y-3 px-8 py-10 text-center" data-not-found>
        <p className="font-mono text-meta uppercase tracking-[0.3em] text-accent">404</p>
        <h1 className={PAGE_TITLE}>This page could not be found</h1>
        <p className="text-sm leading-relaxed text-muted">The address may be mistyped, or the project or page it named has been deleted.</p>
        <div className="pt-2">
          <Link href="/projects" className={buttonClass("primary", "md")}>Back to your projects</Link>
        </div>
      </Panel>
    </div>
  );
}
