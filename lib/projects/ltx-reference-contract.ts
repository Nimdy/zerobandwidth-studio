import type { Project, Shot } from "@/lib/projects/types";
import { slugify } from "@/lib/utils";

/** Client-safe system-owned output-prefix binding shared by UI and Run snapshots. */
export function ltxReferenceOutputPrefix(
  project: Pick<Project, "slug">,
  shot: Pick<Shot, "label">,
): string {
  return `video/${project.slug}/${slugify(shot.label)}_ltx_reference`;
}
