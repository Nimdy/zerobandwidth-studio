import { readCaseInvestigation, appendCaseInvestigation, readInvestigatorRevision } from "@/lib/forensics/investigator-server";
import { assertForensicMutationOrigin, ForensicHttpError, forensicError, forensicId, forensicJson } from "@/lib/forensics/http";
import { parseKnownLineageJson } from "@/lib/forensics/known-lineage-contracts";
import { INVESTIGATOR_LIMITS as L } from "@/lib/forensics/investigator-types";
export const dynamic="force-dynamic";
/**
 * Returns a forensic case's investigation: its analyst questions and findings, each with its revision status.
 * Query: none returns `{ investigation }`; `eventId` with `eventSha256` returns one immutable revision as `{
 * record }`, re-validated against what it cites.
 * 400 for any other query; 404 when the selected revision is absent or substituted. Writes nothing.
 */
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){try{
 const caseId=forensicId((await params).id),query=new URL(request.url).searchParams;
 if([...query.keys()].some(k=>!["eventId","eventSha256"].includes(k))||[...query.keys()].some(k=>query.getAll(k).length!==1))throw new ForensicHttpError("Unsupported investigator selection query.");
 const eventId=query.get("eventId"),sha=query.get("eventSha256");
 if(eventId===null&&sha===null)return forensicJson({investigation:readCaseInvestigation(caseId)});
 if(eventId===null||sha===null||!/^[a-f0-9]{64}$/.test(sha))throw new ForensicHttpError("Select an exact immutable event and its hash.");
 return forensicJson({record:await readInvestigatorRevision(caseId,forensicId(eventId),sha)});
}catch(error){return forensicError(error);}}
/**
 * Appends one analyst investigation record (a question, a finding, or a correction or review of one) to the case's
 * append-only investigation log.
 * Body: `{ requestId, previous, record }`; `previous` is the exact current revision a correction replaces, or null
 * for a new entity. A replayed `requestId` returns its original record.
 * Same-origin JSON only (403, 415, 413); 400 for a malformed record; 409 when `previous` is not the current
 * revision or what the record cites does not verify.
 * Returns `{ record, investigation }` (201). Rewrites no evidence, receipt or earlier record; admits no analysis.
 */
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){try{
 assertForensicMutationOrigin(request);
 if(request.headers.get("content-type")?.split(";",1)[0].trim()!=="application/json")throw new ForensicHttpError("Send application/json.",415);
 const declared=request.headers.get("content-length");if(declared!==null&&(!/^[0-9]+$/.test(declared)||Number(declared)>L.maxRequestBytes))throw new ForensicHttpError("Investigator request exceeds its JSON limit.",413);
 if(!request.body)throw new ForensicHttpError("Request body is required.");const reader=request.body.getReader(),chunks:Uint8Array[]=[];let length=0;
 try{for(;;){const next=await reader.read();if(next.done)break;length+=next.value.byteLength;if(length>L.maxRequestBytes){await reader.cancel();throw new ForensicHttpError("Investigator request exceeds its JSON limit.",413);}chunks.push(next.value);}}finally{reader.releaseLock();}
 const caseId=forensicId((await params).id),body=parseKnownLineageJson(Buffer.concat(chunks),L.maxRequestBytes),record=await appendCaseInvestigation(caseId,body);
 return forensicJson({record,investigation:readCaseInvestigation(caseId)},201);
}catch(error){return forensicError(error);}}
