/** The investigator workspace shell modules a component test must execute (not leave as opaque leaves) to reach
 * the header, stage navigation, case browser, evidence rail, overview and evidence stage of ForensicsWorkspace. */
export const WORKSPACE_SHELL_MODULES = Object.freeze([
  "@/components/rnd/forensics/workspace-chrome",
  "@/components/rnd/forensics/evidence-rail",
  "@/components/rnd/forensics/evidence-stage",
  "@/components/rnd/forensics/investigation-overview",
  "@/components/rnd/forensics/use-investigation-guide",
]);
