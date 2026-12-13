import { RiemannContractError } from "@/lib/riemann/contracts";
import { describeStudioSource, listStudioSources } from "@/lib/riemann/integrations/studio-server";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/**
 * Read-only picker for the Studio artifacts a Riemann input can be resolved from (P11-T02). Writes nothing.
 *  - no query: `{projects: [{projectId, name, shotCount, updatedAt}], excluded: [{kind, reason}]}`;
 *  - `?projectId=`: `{project, sources: [{source, kind, kindLabel, label, fileName, byteLength | null, available,
 *    reason}], excluded}` lists every supported artifact the project records, sized by lstat, nothing hashed;
 *  - `?source=<studio ref>`: `{source: {source, kind, kindLabel, owner, label, projectId, projectName, shotId,
 *    shotLabel, runId, fileName, extension, mediaType, sha256, byteLength, resolvedArtifactId}}` reads the artifact's
 *    bytes through its owner and hashes them now, so POST /api/riemann/inputs/resolve can name the exact digest.
 * An excluded kind is 422 FORMAT_UNSUPPORTED `kind_excluded` with its reason; a malformed reference is 422; a missing record is 404 naming it.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const source = url.searchParams.get("source");
    const projectId = url.searchParams.get("projectId");
    if (source !== null && projectId !== null) throw new RiemannContractError("SPEC_INVALID", "Send source or projectId, not both.");
    if (source !== null) return riemannJson({ source: await describeStudioSource(source) });
    return riemannJson({ ...(await listStudioSources(projectId)) });
  } catch (error) { return riemannErrorResponse(error); }
}
