import "server-only";
import { createHash } from "node:crypto";
import { forensicByteHash } from "./canonical";
import { readExportBundle } from "./export";
import { investigatorReportInvalid as bad } from "./investigator-report-contracts";
import { INVESTIGATOR_REPORT_LIMITS as L } from "./investigator-report-types";
export interface InvestigatorArchiveMember {sha256:string;byteLength:number;bytes?:Buffer}
export function investigatorArchiveName(name:string):void {if(!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$/.test(name)||name.split("/").some(p=>!p||p==="."||p===".."))bad("Unsafe report archive member.");}
export function investigatorArchiveHeader(name:string,length:number):Buffer {
 investigatorArchiveName(name);if(!Number.isSafeInteger(length)||length<0||length>L.maxPackageBytes)return bad("Report archive member exceeds512MiB.",413);const out=Buffer.alloc(512),put=(at:number,size:number,v:string)=>out.write(v,at,Math.min(size,Buffer.byteLength(v)),"utf8"),oct=(at:number,size:number,n:number)=>put(at,size,`${n.toString(8).padStart(size-1,"0")}\0`);
 put(0,100,name);oct(100,8,0o440);oct(108,8,0);oct(116,8,0);oct(124,12,length);oct(136,12,0);out.fill(32,148,156);put(156,1,"0");put(257,6,"ustar\0");put(263,2,"00");put(148,8,`${[...out].reduce((n,b)=>n+b,0).toString(8).padStart(6,"0")}\0 `);return out;
}
/** Descriptor-verified immutable export bytes only. No extraction, media
 * decoder, arbitrary path, process execution or source permission is added. */
export async function readInvestigatorArchive(exportId:string,collect:(name:string)=>number):Promise<Map<string,InvestigatorArchiveMember>> {
 const opened=await readExportBundle(exportId);if(opened.byteLength>L.maxPackageBytes)return bad("Supporting archive exceeds512MiB.",413);const reader=opened.stream.getReader();let pending=Buffer.alloc(0),consumed=0,ended=false;
 async function exact(size:number):Promise<Buffer>{const chunks:Buffer[]=[];let left=size;while(left){if(!pending.length){const row=await reader.read();if(row.done)return bad("Truncated report archive.");pending=Buffer.from(row.value);}const n=Math.min(left,pending.length);chunks.push(pending.subarray(0,n));pending=pending.subarray(n);left-=n;consumed+=n;if(consumed>opened.byteLength)return bad("Archive length changed.");}return Buffer.concat(chunks,size);}
 const files=new Map<string,InvestigatorArchiveMember>();
 try{for(;;){const raw=await exact(512);if(raw.equals(Buffer.alloc(512))){if(!(await exact(512)).equals(Buffer.alloc(512))||pending.length||!(await reader.read()).done)return bad("Trailing report archive bytes.");ended=true;break;}
  const oct=(b:Buffer)=>{const s=b.toString("ascii").replace(/[\0 ]+$/,"");if(!/^[0-7]+$/.test(s))return bad("Invalid USTAR number.");return parseInt(s,8);};
  if(raw[156]!==48||raw.subarray(257,265).toString("binary")!=="ustar\x0000"||raw.subarray(345,500).some(x=>x!==0)||oct(raw.subarray(148,156))!==[...raw.subarray(0,148),...Buffer.alloc(8,32),...raw.subarray(156)].reduce((a,b)=>a+b,0))return bad("Unsupported USTAR header.");
  const name=raw.subarray(0,100).toString("utf8").split("\0")[0];investigatorArchiveName(name);if(files.has(name)||files.size>=L.maxMembers)return bad("Duplicate/excess archive members.");const size=oct(raw.subarray(124,136)),maximum=collect(name);if(size>L.maxPackageBytes||consumed+size+1024>opened.byteLength||maximum&&size>maximum)return bad("Archive member exceeds its exact presentation bound.",413);
  const hash=createHash("sha256"),chunks:Buffer[]=[];let remaining=size;while(remaining){const chunk=await exact(Math.min(remaining,262144));hash.update(chunk);if(maximum)chunks.push(chunk);remaining-=chunk.length;}const padding=(512-size%512)%512;if(padding&&(await exact(padding)).some(x=>x!==0))return bad("Nonzero USTAR padding.");files.set(name,{sha256:hash.digest("hex"),byteLength:size,...(maximum?{bytes:Buffer.concat(chunks,size)}:{})});
 }if(consumed!==opened.byteLength)return bad("Archive byte count differs.");return files;}finally{if(!ended)await reader.cancel().catch(()=>undefined);reader.releaseLock();}
}
export function verifyInvestigatorArchiveMembers(files:Map<string,InvestigatorArchiveMember>):Record<string,unknown> {
 const raw=files.get("manifest.json")?.bytes,digest=files.get("manifest.sha256")?.bytes;if(!raw||!digest||digest.toString("ascii")!==forensicByteHash(raw)+"\n")return bad("Report manifest digest differs.");const manifest=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw))as Record<string,unknown>;if(!Array.isArray(manifest.files))return bad("Missing manifest file list.");const expected=new Set(["manifest.json","manifest.sha256"]);
 for(const value of manifest.files){const row=value as {path:string;sha256:string;byteLength:number};if(Object.keys(row).sort().join(",")!=="byteLength,path,sha256"||expected.has(row.path)||files.get(row.path)?.sha256!==row.sha256||files.get(row.path)?.byteLength!==row.byteLength)return bad("Manifest member hash/size differs.");expected.add(row.path);}if(expected.size!==files.size||[...files.keys()].some(x=>!expected.has(x)))return bad("Unmanifested archive member.");return manifest;
}
