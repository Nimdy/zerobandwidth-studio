import "server-only";
import { getPlanningArtifact, planningArtifactByContent } from "./artifact-store";
import { currentPlanningInputShas } from "./sources-server";
import { planningArtifactStaleness, planningInputHeld, planningSha, PlanningRefusalError } from "./staleness";
import type { Project } from "@/lib/projects/types";
import type { PlanningArtifact } from "./staleness";
import type { PlanningPassContext, PlanningGuardContext } from "./registry";
import { registerPlannerStage, type PlannerStageDefinition } from "./stage-kit";
import { filmPlanningApplies } from "./film-sources";

type Inputs = (project: Project, key: string) => Promise<Readonly<Record<string,string|null>>>;
/** Uses the existing accepted-source/staleness owner. It never writes or invokes a planner. */
export async function currentFilmStageContext(project: Project, key: string, stage: string, inputsOf: Inputs, base?: PlanningArtifact | null): Promise<PlanningPassContext> {
  if (!filmPlanningApplies(project)) throw new PlanningRefusalError("This Film stage is unavailable in the current project mode. Its recorded history is preserved.");
  const declared = await inputsOf(project,key), current = await currentPlanningInputShas(project), inputs: Record<string,string> = {};
  for (const [ref,sha] of Object.entries(declared)) {
    if (!sha || current.get(ref) !== sha) throw new PlanningRefusalError(`The Film stage needs the current accepted input ${ref}.`);
    inputs[ref]=sha;
  }
  if (base) {
    const exact=getPlanningArtifact(base.id);
    if (!exact || exact.projectId!==project.id || exact.kind!==base.kind || exact.key!==key || exact.contentSha!==base.contentSha || planningSha(exact.content)!==base.contentSha
      // Each input is read the way staleness reads it (`planningInputHeld`): a look made before library picks read none, a swap
      // touches only a version that binds the changed record, and a later stage reads only the parts of the look it uses.
      || planningArtifactStaleness(exact,current).stale || Object.entries(inputs).some(([ref,sha])=>!planningInputHeld(exact,ref,sha,current))) throw new PlanningRefusalError("The Film version was made from earlier inputs. Refresh it before deciding or editing it; its history remains unchanged.");
  }
  const readInput=(ref:string) => {
    const sha=inputs[ref], row=sha ? planningArtifactByContent(project.id,ref,sha) : null;
    if (!row || row.status!=="accepted" || current.get(ref)!==row.contentSha || planningSha(row.content)!==row.contentSha || planningArtifactStaleness(row,current).stale) throw new PlanningRefusalError(`The accepted Film input ${ref} is missing or stale.`);
    return row;
  };
  for (const ref of Object.keys(inputs)) if (!ref.startsWith("source.")) readInput(ref);
  return {project,projectId:project.id,key,stage,jobId:"artist-decision",inputs,readInput,signal:new AbortController().signal,
    ensurePlanner:async()=>{throw new Error("A Film decision never invokes a planner.");}};
}
/**
 * New Film decisions validate current recorded dependencies. Historical music hooks/versions are unchanged.
 * `decisionInputs`: the inputs a decision on THIS content is held to, when a stage's versions read different inputs (a
 * version-1 shot list never read a blocking, so accepting or editing one never waits for a blocking).
 */
export function registerFilmPlannerStage<M,P,T>(definition: PlannerStageDefinition<M,P,T>, options: {readonly requireEditBase?:boolean;readonly decisionInputs?:(content:unknown)=>Inputs} = {}): () => void {
  async function context(value:PlanningGuardContext){return currentFilmStageContext(value.project,value.key??"",definition.stage,options.decisionInputs?.(value.content)??definition.inputs,value.artifact);}
  return registerPlannerStage({...definition,
    guard:async(value)=>{try{await context(value);return await definition.guard?.(value)??null;}catch(error){return error instanceof Error ? error.message : String(error);}},
    artistEdit:async(value)=>{try{
      if(options.requireEditBase!==false&&!value.artifact)throw new PlanningRefusalError("Open a current Film version before saving an edit; the exact base version is required.");
      const recorded=await context(value),edited=definition.artistEdit ? await definition.artistEdit(value) : {content:value.content};
      return "error" in edited ? edited : {...edited,inputs:recorded.inputs};
    }catch(error){return {error:error instanceof Error ? error.message : String(error)};}},
  });
}
