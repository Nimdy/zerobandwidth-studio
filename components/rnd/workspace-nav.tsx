"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { RND_WORKSPACES, activeRndHref, type RndResearchWorkspace } from "@/lib/rnd/workspaces";

/**
 * The R&D workspace row above the Forensics and Riemann pages: every sibling from the one shared list, then any
 * switched-on research page the server row passes in (components/rnd/workspace-row.tsx), the open one selected by the
 * main nav's exact-or-descendant rule (lib/rnd/workspaces.ts). Following a link only navigates.
 */
export function RndWorkspaceNav({ research = [] }: { research?: readonly RndResearchWorkspace[] }) {
  const active = activeRndHref(usePathname(), research);
  const links = [...RND_WORKSPACES.map(({ href, label }) => ({ href: href as string, label, research: false })),
    ...research.map(({ href, label }) => ({ href, label, research: true }))];
  return <nav aria-label="R&D workspace" className="flex flex-wrap items-center gap-2 text-xs">
    <span className="mr-1 text-muted">R&D</span>
    {links.map((workspace) => {
      const current = workspace.href === active;
      return <Link key={workspace.href} href={workspace.href} aria-current={current ? "page" : undefined} data-research={workspace.research ? "" : undefined}
        className={`focusable rounded border px-3 py-1.5 ${current ? "border-accent text-accent" : "border-line text-muted"} ${workspace.research ? "border-dashed" : ""}`}>{workspace.label}</Link>;
    })}
  </nav>;
}
