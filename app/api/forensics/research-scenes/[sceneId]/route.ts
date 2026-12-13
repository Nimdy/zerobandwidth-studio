import { absentResearchArchive, getResearchScene } from "@/lib/forensics/research-scene";
import { researchRendererOffer } from "@/lib/forensics/research-scene-execution";
import { forensicError, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Returns the LEGO 30K research scene: its cameras with retained image URLs and per-camera measurements,
 * checkpoint, configuration, provenance, evaluation, limitations, and whether navigation can render now.
 * Verifies the research archive's registered bytes first. `navigation.enabled` is turned off, with a reason, when
 * the forensic service does not offer the renderer. When the archive is not on this host (a fresh install), returns
 * 200 `{ available: false, reason }` instead. `sceneId` must be `lego-30k` (404). Writes nothing.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ sceneId: string }> }) {
  try {
    if ((await params).sceneId !== "lego-30k") return forensicJson({ error: "Research scene not found." }, 404);
    let scene;
    try { scene = await getResearchScene(); }
    catch (error) { const absent = absentResearchArchive(error, "LEGO 30K research archive"); if (absent) return forensicJson(absent); throw error; }
    if (scene.navigation.enabled) {
      try { await researchRendererOffer(); }
      catch { scene.navigation = { ...scene.navigation, enabled: false, reason: "Research radiance navigation awaits controlled canonical-service activation and admission." }; }
    }
    return forensicJson(scene);
  } catch (error) { return forensicError(error); }
}
