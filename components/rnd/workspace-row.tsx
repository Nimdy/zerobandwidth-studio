import { RndWorkspaceNav } from "@/components/rnd/workspace-nav";
import { RESEARCH_RND_WORKSPACES } from "@/lib/research/lab-extensions";

/**
 * The R&D row as the server draws it: the three siblings plus the research pages the research seam reports switched on
 * (none in a public installation, whose seam is empty). The row only links; a research page refuses itself when its
 * switch is off.
 */
export function RndWorkspaceRow() {
  return <RndWorkspaceNav research={RESEARCH_RND_WORKSPACES} />;
}
