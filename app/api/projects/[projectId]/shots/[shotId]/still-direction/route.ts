import { acceptStillDirection, previewStillDirection, projectStillDirection, StillDirectionError } from "@/lib/projects/artist-still-direction-server";
import { withShotSourceMutationMaintenance, DestructiveMaintenanceBusyError } from "@/lib/projects/destructive-admission";
export const dynamic="force-dynamic";
type Context={params:Promise<{projectId:string;shotId:string}>};
function failure(error:unknown){
  if(error instanceof StillDirectionError)return Response.json({error:error.message},{status:error.status});
  if(error instanceof DestructiveMaintenanceBusyError)return Response.json({error:error.message},{status:409});
  if(error instanceof SyntaxError)return Response.json({error:"The request body must be valid JSON."},{status:400});
  /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
  console.error("A still direction request failed",error);
  return Response.json({error:"The still direction could not be read."},{status:500});
}
/**
 * Returns the shot's Artist Still Direction and what a new one is reviewed from.
 * Returns `{ project, shot, accepted, status, reason, expected, options, draft, plannedLocation?,
 * stillEngines, stillEngineDefault }`: `status` is `unreviewed`, `ready` or `stale` (with `reason`), and
 * `expected` is the source proof a preview must send. Official board places are shown as acceptance
 * would freeze them; nothing is written. 404 when the project or shot is missing.
 */
export async function GET(_request:Request,{params}:Context){
  try{const {projectId,shotId}=await params;return Response.json(await projectStillDirection(projectId,shotId));}catch(error){return failure(error);}
}
/**
 * Previews a still direction: the exact instruction and the chosen images, read and hashed, as
 * acceptance would store them. Writes nothing and renders nothing.
 * Body: `{ expected, draft }`, `expected` from the GET.
 * Returns `{ preview: { expected, draft, direction, engine, previewSha256 } }`, where `engine` is
 * `qwen-image-edit` when images are chosen and `z-image` for words only. 400 on an invalid body or
 * instruction; 404 when the project or shot is missing; 409 when the shot changed since `expected`, or
 * a chosen image is unreadable or conflicts with the shot.
 */
export async function POST(request:Request,{params}:Context){
  try{const {projectId,shotId}=await params;return Response.json(await previewStillDirection(projectId,shotId,await request.json()));}catch(error){return failure(error);}
}
/**
 * Accepts a previewed still direction onto the shot. Nothing renders.
 * Body: `{ expected, draft, previewSha256 }`. The direction is rebuilt and must hash to the preview, and
 * every input image is re-hashed inside the commit. Official board places' descriptors are frozen first.
 * Runs under the shot source-mutation fence: refused (409) while a job for this shot or a render batch
 * for the project is active, or while the shot's own render is in flight.
 * Returns `{ project, shot, accepted }`. 400 without `previewSha256` or on an invalid body; 404 when
 * missing; 409 when the shot, the instruction or an image's bytes changed since the preview.
 */
export async function PUT(request:Request,{params}:Context){
  try{const {projectId,shotId}=await params;const body=await request.json();
    return await withShotSourceMutationMaintenance(projectId,shotId,"Accept still direction",async()=>Response.json(await acceptStillDirection(projectId,shotId,body)));
  }catch(error){return failure(error);}
}
