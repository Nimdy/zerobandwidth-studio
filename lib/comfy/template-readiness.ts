/**
 * "Is this template ready to queue?" — one pure readiness check shared by the
 * Templates validate route and the /capabilities probe (SAM3), so they can't
 * drift. Given a workflow + ComfyUI's object_info (+ an optional stage id),
 * returns which node types are registered, which model files are installed, the
 * stage-contract result, and an overall `ok`.
 *
 * Pure + client-safe (graph.ts + stage-contract are both pure).
 */
import { availableModelFiles, extractModels, nodeTypes, type ModelRef } from "./graph";
import { validateStageContract, type StageContract } from "./stage-contract";

export interface NodeCheck {
  type: string;
  present: boolean;
}

export interface ModelCheck extends ModelRef {
  present: boolean;
}

export interface TemplateReadiness {
  nodes: NodeCheck[];
  models: ModelCheck[];
  /** Stage-contract result (node ids + input names the render core patches), or null. */
  contract: StageContract | null;
  missingNodes: number;
  missingModels: number;
  ok: boolean;
}

export function templateReadiness(
  workflow: Record<string, unknown>,
  objectInfo: Record<string, unknown>,
  opts: { stageId?: string } = {},
): TemplateReadiness {
  const registered = new Set(Object.keys(objectInfo));
  const available = availableModelFiles(objectInfo);
  const nodes = nodeTypes(workflow).map((type) => ({ type, present: registered.has(type) }));
  const models = extractModels(workflow).map((m) => ({ ...m, present: available.has(m.value) }));
  const contract = opts.stageId ? validateStageContract(opts.stageId, workflow) : null;
  const missingNodes = nodes.filter((n) => !n.present).length;
  const missingModels = models.filter((m) => !m.present).length;
  const ok = missingNodes === 0 && missingModels === 0 && (contract?.ok ?? true);
  return { nodes, models, contract, missingNodes, missingModels, ok };
}
