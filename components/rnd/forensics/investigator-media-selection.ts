import type { InvestigatorMediaAnchor, InvestigatorRational, InvestigatorSourceRef } from "@/lib/forensics/investigator-types";
import type { ForensicCaseView } from "@/lib/forensics/view-types";
export interface MediaAnchorSelection { source: InvestigatorSourceRef; anchor: InvestigatorMediaAnchor }
export interface MediaAnchorFocus extends MediaAnchorSelection { token: string }
export function sameInvestigatorValue(a:unknown,b:unknown):boolean {if(a===null||b===null||typeof a!=="object"||typeof b!=="object")return a===b;if(Array.isArray(a)||Array.isArray(b))return Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((v,i)=>sameInvestigatorValue(v,b[i]));const keys=Object.keys(a).sort();return sameInvestigatorValue(keys,Object.keys(b).sort())&&keys.every(k=>sameInvestigatorValue((a as Record<string,unknown>)[k],(b as Record<string,unknown>)[k]));}
export function sameInvestigatorSource(detail:ForensicCaseView,source:InvestigatorSourceRef):boolean {
  const e=detail.evidence.find(e=>e.caseId===detail.case.id&&e.id===source.evidenceId),a=source.artifact;
  return !!e && ["id","sha256","byteLength","role","storage","objectKey"].every(k=>e.original[k as keyof typeof a]===a[k as keyof typeof a]);
}
export function sameAnchorSource(detail: ForensicCaseView, selection: MediaAnchorSelection): boolean {return sameInvestigatorSource(detail,selection.source);}
/** Exact user-declared display seconds; no conversion into PTS/native identity. */
export function displaySecondsRational(value:string):InvestigatorRational|null {
  if(value.length>64)return null;const fraction=/^(0|[1-9][0-9]{0,30})\/([1-9][0-9]{0,30})$/.exec(value),m=/^(0|[1-9][0-9]{0,8})(?:\.([0-9]{1,9}))?$/.exec(value);if(!m&&!fraction)return null;
  const f=m?.[2]??"";let d=fraction?BigInt(fraction[2]):BigInt(10)**BigInt(f.length),n=fraction?BigInt(fraction[1]):BigInt(m![1])*d+BigInt(f||"0");
  if(n>BigInt(600)*d)return null;let a=n,b=d;while(b){const r=a%b;a=b;b=r;}const gcd=a||BigInt(1);n/=gcd;d/=gcd;
  return {numerator:String(n),denominator:String(d)};
}
export function rationalDisplayText(value:InvestigatorRational):string {const n=BigInt(value.numerator),d=BigInt(value.denominator);let r=n%d,f="";for(let i=0;r&&i<9;i++){r*=BigInt(10);f+=String(r/d);r%=d;}return r?`${value.numerator}/${value.denominator}`:String(n/d)+(f?`.${f}`:"");}
export function anchorLabel(anchor:InvestigatorMediaAnchor|null):string {
  if(!anchor)return "Source-level human observation · no media location";
  if(anchor.kind==="image-region"){const r=anchor.rectangle;return `Stored raster [${r.x}, ${r.x+r.width}) × [${r.y}, ${r.y+r.height}) · ${anchor.nativeWidth} × ${anchor.nativeHeight}`;}
  if(anchor.kind==="audio-interval")return `Stream ${anchor.streamIndex} · sample frames ${anchor.startSample} + ${anchor.sampleCount} at ${anchor.sampleRate} Hz · occupied time`;
  return `Display-relative ${anchor.start.numerator}/${anchor.start.denominator}–${anchor.endExclusive.numerator}/${anchor.endExclusive.denominator} s · native identity not inferred`;
}
