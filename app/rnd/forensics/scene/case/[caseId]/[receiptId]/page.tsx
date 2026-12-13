import { notFound } from "next/navigation";
import { ForensicSceneWorkspace } from "@/components/rnd/forensics/scene-workspace/forensic-scene-workspace";

export const dynamic = "force-dynamic";
export const metadata = { title: "Case reconstruction · Forensics Lab · ZeroBandwidth Studio" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** The scene workspace opened on one case's sealed reconstruction (scene-geometry, scene-geometry-incremental or a
 * DA3-BASE learned-geometry run).
 * The page only names the source; the workspace reads and verifies it through its GET route. */
export default async function CaseReconstructionScenePage({ params, searchParams }: { params: Promise<{ caseId: string; receiptId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ caseId, receiptId }, query] = await Promise.all([params, searchParams]);
  if (!UUID.test(caseId) || !UUID.test(receiptId)) notFound();
  return <ForensicSceneWorkspace source={{ kind: "case-reconstruction", caseId, receiptId }} initialCamera={typeof query.camera === "string" ? query.camera : null} />;
}
