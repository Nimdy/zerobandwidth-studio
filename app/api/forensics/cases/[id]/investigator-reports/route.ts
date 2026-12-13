import { assertForensicMutationOrigin,forensicError,forensicId,forensicJson,ForensicHttpError } from "@/lib/forensics/http";
import { forensicByteHash } from "@/lib/forensics/canonical";
import { listInvestigatorReportOptions } from "@/lib/forensics/investigator-report-server";
import { parseInvestigatorReportSelectionJson } from "@/lib/forensics/investigator-report-contracts";
import { createInvestigatorReportExport,readInvestigatorReportExport,investigatorReportDto } from "@/lib/forensics/investigator-report-export";
import { INVESTIGATOR_REPORT_LIMITS as L } from "@/lib/forensics/investigator-report-types";
import { renderInvestigatorPrintPresentation,INVESTIGATOR_PRINT_SCHEMA } from "@/lib/forensics/investigator-report-print";
export const dynamic="force-dynamic";
/**
 * Lists what an investigator report can be built from, or returns one retained investigator report.
 * Query: none returns `{ options }` (the case investigation and its existing receipt export packages); `exportId`
 * with `format` = `json` returns the report record and URLs, `html` its immutable HTML, and `print-v1` an
 * explicitly derived print presentation (HTML carrying its parent hashes in headers).
 * 400 for any other query; 404 for an unknown report; 409 when the retained archive no longer verifies.
 * Writes nothing.
 */
export async function GET(request:Request,{params}:{params:Promise<{id:string}>}){
 try{const caseId=forensicId((await params).id),q=new URL(request.url).searchParams;if([...q.keys()].some(k=>!["exportId","format"].includes(k))||[...new Set(q.keys())].some(k=>q.getAll(k).length!==1))throw new ForensicHttpError("Unsupported investigator-report query.");const id=q.get("exportId"),format=q.get("format");if(id===null){if(format!==null)throw new ForensicHttpError("Choose a retained report export.");return forensicJson({options:listInvestigatorReportOptions(caseId)});}if(format!=="html"&&format!=="json"&&format!=="print-v1")throw new ForensicHttpError("Choose immutable HTML/JSON or the explicitly derived print-v1 presentation.");const result=await readInvestigatorReportExport(forensicId(id),caseId);if(format==="json")return forensicJson(investigatorReportDto(result));const derived=format==="print-v1",bytes=Buffer.from(derived?renderInvestigatorPrintPresentation(result):result.html);return new Response(new Uint8Array(bytes),{headers:{"content-type":"text/html; charset=utf-8","content-length":String(bytes.length),"content-disposition":`inline; filename="investigator-report-${result.record.id}${derived?"-derived-print-v1":""}.html"`,"content-security-policy":"default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; sandbox","x-content-type-options":"nosniff","x-content-sha256":forensicByteHash(bytes),...(derived?{"x-forensics-presentation":INVESTIGATOR_PRINT_SCHEMA,"x-forensics-parent-report-sha256":result.reportSha256,"x-forensics-parent-html-sha256":result.htmlSha256,"x-forensics-parent-archive-sha256":result.record.sha256}:{}),"cache-control":"private, no-store"}});}catch(e){return forensicError(e);}
}
/**
 * Creates a private, offline-verifiable investigator report archive from selected analyst questions and findings.
 * Body: `{ schema, requestId, caseId, title, questions, findings, includeOriginals, supportingExports }`: at least
 * one finding, an explicit `includeOriginals` boolean, and existing receipt packages to nest unchanged.
 * Same-origin JSON up to 32 KiB (403, 415, 413); a `requestId` reused for another selection is refused.
 * Writes the archive, its export row and an audit event. Returns the record with its HTML, JSON and download URLs
 * (201). Generates no new receipt export, admits no analysis and publishes nothing externally.
 */
export async function POST(request:Request,{params}:{params:Promise<{id:string}>}){
 try{assertForensicMutationOrigin(request);if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json")throw new ForensicHttpError("Send application/json.",415);const length=request.headers.get("content-length");if(length!==null&&(!/^[0-9]+$/.test(length)||Number(length)>L.maxRequestBytes))throw new ForensicHttpError("Investigator report selection exceeds32KiB.",413);if(!request.body)throw new ForensicHttpError("Request body required.");const reader=request.body.getReader(),parts:Uint8Array[]=[];let bytes=0;try{for(;;){const row=await reader.read();if(row.done)break;bytes+=row.value.length;if(bytes>L.maxRequestBytes){await reader.cancel();throw new ForensicHttpError("Investigator report selection exceeds32KiB.",413);}parts.push(row.value);}}finally{reader.releaseLock();}const selection=parseInvestigatorReportSelectionJson(Buffer.concat(parts));return forensicJson(investigatorReportDto(await createInvestigatorReportExport(forensicId((await params).id),selection)),201);}catch(e){return forensicError(e);}
}
