import "server-only";
import { canonicalForensicJson } from "./canonical";
import { ForensicError, type ArtifactRef, type ExperimentSpec } from "./contracts";
import { listCaseDerivations } from "./store";
import { readArtifactBytes } from "./storage";
import { PHOTO_NORMALIZATION_OUTPUTS, photoNormalizationChainProblem } from "./photo-normalization-types";

const invalid = (message: string): never => { throw new ForensicError(message, 409, "photo-normalization-integrity"); };
const same = (a: unknown, b: unknown) => canonicalForensicJson(a) === canonicalForensicJson(b);

/** Called by the existing worker after adoption and before sealing: the record must close the hash chain from the
 * acquired original to the adopted PNG and planes, under the frozen policy, with the declared output roles. */
export async function validatePhotoNormalizationOutputs(spec: ExperimentSpec, attemptId: string, outputs: readonly ArtifactRef[]): Promise<void> {
  const input = spec.inputs[0];
  if (spec.inputs.length !== 1 || input.role !== "source" || input.artifact.role !== "encoded-original" || input.artifact.storage !== "originals" || spec.resources.gpu !== false) invalid("Photo normalization requires one acquired original on the CPU lane.");
  const derived = listCaseDerivations(spec.caseId).filter(d => d.attemptId === attemptId);
  const adopted = (name: string, role: string): ArtifactRef => {
    const matches = derived.filter(d => d.outputName === name);
    if (matches.length !== 1 || matches[0].output.role !== role || !same(matches[0].parents, spec.inputs.map(i => i.artifact)) || !outputs.some(o => same(o, matches[0].output))) return invalid(`Photo normalization must adopt exactly one ${name} as ${role} from the acquired original.`);
    return matches[0].output;
  };
  const record = adopted(PHOTO_NORMALIZATION_OUTPUTS.record, "analysis-report");
  const png = adopted(PHOTO_NORMALIZATION_OUTPUTS.png, "display-proxy"), planes = adopted(PHOTO_NORMALIZATION_OUTPUTS.planes, "other");
  let value: unknown;
  try { value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readArtifactBytes(record, 4 * 1024 ** 2))); } catch { return invalid("The normalization record is not supported JSON."); }
  const problem = photoNormalizationChainProblem(value, { source: { evidenceId: input.evidenceId, sha256: input.artifact.sha256, byteLength: input.artifact.byteLength }, policy: spec.parameters, png, planes });
  if (problem) invalid(problem);
}
