import { FORENSIC_ANALYZER_IDS, listForensicAnalyzers } from "@/lib/forensics/analyzer-registry";
import { executionScopeFrom } from "@/lib/forensics/execution-scope";
import { forensicError, forensicJson } from "@/lib/forensics/http";

export const dynamic = "force-dynamic";
/**
 * Lists the forensic analyzers and whether each can run here, as the forensic service's registry reports them.
 * Returns `{ service, analyzers }` (each analyzer with `available`, a refusal `reason` and its pinned revision),
 * any execution registries the service declares (D1c, D3, capacity, topology, oracle), and `executionScope` when
 * an evaluation instance declares one (a label only; it never changes the analyzers).
 * Off the DGX Spark, or when the service is down or has not proved its isolation, every analyzer reads
 * unavailable.
 * Writes nothing.
 */
export async function GET() {
  try {
    // Presentation only: an evaluation instance's declared scope labels its analyzers; it never changes them.
    const scope = executionScopeFrom(process.env, FORENSIC_ANALYZER_IDS);
    return forensicJson({ ...(await listForensicAnalyzers()), ...(scope ? { executionScope: scope } : {}) });
  }
  catch (error) { return forensicError(error); }
}
