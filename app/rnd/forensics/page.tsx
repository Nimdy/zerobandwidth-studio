import { ForensicsWorkspace } from "@/components/rnd/forensics/forensics-workspace";
import { legoResearchArchivePresence } from "@/lib/forensics/research-scene";

export const dynamic = "force-dynamic";
export const metadata = { title: "Forensics Lab · ZeroBandwidth Studio" };

/* Whether the retained LEGO scene is on this host (one lstat, nothing hashed), so Analyze offers it only where it is. */
export default async function ForensicsPage() {
  return <ForensicsWorkspace legoScene={await legoResearchArchivePresence()} />;
}
