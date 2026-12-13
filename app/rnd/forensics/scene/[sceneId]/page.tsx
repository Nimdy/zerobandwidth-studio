import { notFound } from "next/navigation";
import { ForensicSceneWorkspace } from "@/components/rnd/forensics/scene-workspace/forensic-scene-workspace";

export const dynamic = "force-dynamic";
export const metadata = { title: "LEGO 30K scene · Forensics Lab · ZeroBandwidth Studio" };

/** The immersive scene workspace. Only the retained LEGO research scene exists; any other id is not found. */
export default async function ForensicScenePage({ params, searchParams }: { params: Promise<{ sceneId: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [{ sceneId }, query] = await Promise.all([params, searchParams]);
  if (sceneId !== "lego-30k") notFound();
  const single = (value: string | string[] | undefined) => typeof value === "string" ? value : null;
  return <ForensicSceneWorkspace initialMode={single(query.mode)} initialCamera={single(query.camera)} />;
}
