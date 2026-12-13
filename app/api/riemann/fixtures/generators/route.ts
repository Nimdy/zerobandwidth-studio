import { fixtureGenerators } from "@/lib/riemann/experiment-lanes";
import { riemannErrorResponse, riemannJson } from "@/lib/riemann/http-server";

export const dynamic = "force-dynamic";

/** The registered fixture generators, `{items: [{generatorId, version, family, description, maxBytes}]}`. Writes nothing. */
export async function GET() {
  try { return riemannJson({ items: fixtureGenerators() }); }
  catch (error) { return riemannErrorResponse(error); }
}
