import {
  projectStillIdentityLegibility,
  StillIdentityLegibilityError,
} from "@/lib/projects/still-identity-legibility-server";
export const dynamic="force-dynamic";
type Context={params:Promise<{projectId:string;shotId:string}>};
/** GET — advisory only: can this still's face carry its character into a clip? */
export async function GET(_request:Request,{params}:Context){
  try{const {projectId,shotId}=await params;return Response.json(await projectStillIdentityLegibility(projectId,shotId));}
  catch(error){
    if(error instanceof StillIdentityLegibilityError)return Response.json({error:error.message},{status:error.status});
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Reading a still's legibility failed",error);
    return Response.json({error:"The still could not be read."},{status:500});
  }
}
