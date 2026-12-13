/**
 * THE R&D WORKSPACES, ONE LIST (Riemann Lab, 2026-12-01). Generation Lab, Forensics Lab and Riemann Lab are siblings
 * under Tools → R&D. Two switches draw the choice between them — the row above the Forensics and Riemann pages
 * (components/rnd/workspace-nav.tsx) and the Generation Lab's breadcrumb (components/rnd/lab/lab-shell.tsx) — and
 * both render from this list, so neither can lose a sibling or disagree about which one is open.
 *
 * Selection is the main nav's rule (components/nav-links.tsx activeNavHref): a path selects the href it is, or is a
 * slash-delimited descendant of, and the longest such href wins. A shared string prefix is not a child route, so
 * /rnd/forensicsx and /rnd/riemannx select the Generation Lab (/rnd), never a sibling. Pure and browser-safe; a nav
 * click only navigates, it starts no work.
 */

export interface RndWorkspace {
  readonly id: "generation" | "forensics" | "riemann";
  readonly href: "/rnd" | "/rnd/forensics" | "/rnd/riemann";
  readonly label: string;
}

export const RND_WORKSPACES: readonly RndWorkspace[] = Object.freeze([
  Object.freeze({ id: "generation", href: "/rnd", label: "Generation Lab" }),
  Object.freeze({ id: "forensics", href: "/rnd/forensics", label: "Forensics Lab" }),
  Object.freeze({ id: "riemann", href: "/rnd/riemann", label: "Riemann Lab" }),
]) as readonly RndWorkspace[];

/**
 * A switched-on research page that joins the R&D row after the three siblings (2026-12-12). The row's caller supplies
 * these from the research seam (lib/research/lab-extensions.ts); a public installation's seam supplies none. Each is
 * an R&D path, selected by the same exact-or-descendant rule.
 */
export interface RndResearchWorkspace {
  readonly href: string;
  readonly label: string;
}

/** The selected href among the siblings and any research pages, by the same rule (longest wins), or null. */
export function activeRndHref(path: string | null | undefined, research: readonly RndResearchWorkspace[] = []): string | null {
  const bare = String(path ?? "").split(/[?#]/)[0];
  return [...RND_WORKSPACES.map((workspace) => workspace.href as string), ...research.map((workspace) => workspace.href)]
    .filter((href) => bare === href || bare.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0] ?? null;
}

/** The one workspace a path belongs to (exact or slash-delimited descendant, longest wins), or null outside /rnd. */
export function activeRndWorkspace(path: string | null | undefined): RndWorkspace | null {
  const bare = String(path ?? "").split(/[?#]/)[0];
  return RND_WORKSPACES
    .filter((workspace) => bare === workspace.href || bare.startsWith(`${workspace.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0] ?? null;
}
