import { sha256Hex } from "@/lib/comfy/template-parity";

/** Private, versioned research evidence. This contract grants no parity or semantic qualification. */
export const PICTURE_TEXT_ATTENTION_SCHEMA = "cockpit-picture-text-attention/v1" as const;
export const PICTURE_TEXT_TOKENIZER_SHA256 = "cc8d3a0ce36466ccc1278bf987df5f71db1719b9ca6b4118264f45cb627bfe0f";
export const PICTURE_TEXT_MAX_BYTES = 64 * 1024 * 1024;
export interface PictureTextMapping {
  readonly status: "resolved";
  readonly tokenizerClass: "Gemma4UnifiedTokenizer";
  readonly tokenizerSha256: string;
  /** Private exact text. A public projection must omit this entire mapping. */
  readonly prompt: string;
  readonly promptSha256: string;
  readonly leadingPadding: number;
  readonly executedTokenIds: readonly number[];
  readonly tokens: readonly { column: number; id: number; startUtf16: number; endUtf16: number }[];
  readonly groups: readonly { text: string; startUtf16: number; endUtf16: number; columns: readonly number[] }[];
  readonly bosColumns: readonly number[];
  readonly registerColumns: readonly number[];
  readonly keyRows: number;
  readonly connectorWitness: "cpu-fixture" | "executed-position-preserved";
}
export interface PictureTextCapture {
  readonly schema: typeof PICTURE_TEXT_ATTENTION_SCHEMA;
  readonly status: "pending" | "captured" | "unresolved" | "failed";
  readonly reason: string | null;
  readonly identity: { runId: string; promptId: string; samplerNode: string; stage: "stage1" | "stage2"; passKind: "real" };
  readonly target: { modulePath: string; evaluationIndex: number; callbackIndex: number; queryGrid: readonly number[]; gridOrder: "t-y-x"; gridWitness: "cpu-fixture" | "executed-patchifier"; queryRows: readonly number[] };
  readonly pack: { name: string; sha256: string; parentPackSha256: string | null };
  readonly observerSha256: string;
  readonly sources: Readonly<Record<string, string>>;
  readonly mapping: PictureTextMapping | { readonly status: "unresolved"; readonly reason: string };
  readonly actual: {
    heads: number; headDim: number; queryRowsTotal: number; keyRows: number; sourceDtype: string;
    scale: number; backend: "attention_pytorch"; budgetBytes: number; copiedBytes: number;
    qSha256: string; kSha256: string; massSha256: string; massShape: readonly number[]; allMaskedRows: number;
    mask: { kind: "none" | "boolean-allow" | "additive-bias"; shape: readonly number[] | null; sha256: string | null };
  } | null;
  readonly actualCallbackIndex: number | null;
  readonly artifact: { path: string; sha256: string; bytes: number; tensors: Readonly<Record<string, { shape: readonly number[]; dtype: string }>> } | null;
  readonly limits: { maxBytes: number; approximation: string; meaning: string; qualification: string };
}
const obj = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null;
const sha = (v: unknown) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const integer = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && (v as number) >= min && (v as number) <= max;
function need(v: unknown, message: string): asserts v { if (!v) throw new Error(message); }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function safeBoundary(text: string, n: number): boolean { return !(n > 0 && n < text.length && /[\uD800-\uDBFF]/.test(text[n-1]) && /[\uDC00-\uDFFF]/.test(text[n])); }
function columns(value: unknown, count: number): asserts value is number[] { need(Array.isArray(value) && value.every(n=>integer(n,0,count-1)) && new Set(value).size === value.length, "Invalid attention columns"); }

export function parsePictureTextMapping(value: unknown): PictureTextMapping {
  const m = obj(value); need(m?.status === "resolved" && m.tokenizerClass === "Gemma4UnifiedTokenizer" && m.tokenizerSha256 === PICTURE_TEXT_TOKENIZER_SHA256, "Tokenizer mapping is unresolved or from another tokenizer");
  need(typeof m.prompt === "string" && m.prompt.length <= 32768 && sha256Hex(new TextEncoder().encode(m.prompt)) === m.promptSha256, "Original prompt bytes differ");
  need(!m.prompt.includes("embedding:") && !m.prompt.includes("<|") && !m.prompt.includes("<turn|") && !/\\[()]/.test(m.prompt), "Transformed or special template input is unresolved");
  need(integer(m.leadingPadding,0,4096) && integer(m.keyRows,1,4096) && Array.isArray(m.executedTokenIds) && m.executedTokenIds.length <= (m.keyRows as number) && m.executedTokenIds[0] === 2 && m.executedTokenIds.every(n=>integer(n,0)), "Actual tokenizer rows are missing");
  need(m.connectorWitness === "cpu-fixture" || m.connectorWitness === "executed-position-preserved", "Connector row alignment is unresolved");
  const ids = m.executedTokenIds as number[], keyRows = m.keyRows as number;
  need(Array.isArray(m.tokens) && m.tokens.length === ids.length-1 && same(m.bosColumns,[0]) && same(m.registerColumns,Array.from({length:keyRows-ids.length},(_,i)=>ids.length+i)), "Text/BOS/register partition differs");
  const text = m.prompt;
  const span = (a: unknown,z: unknown) => integer(a,0,text.length) && integer(z,1,text.length) && (a as number)<(z as number) && safeBoundary(text,a as number) && safeBoundary(text,z as number);
  for (const [index,value] of m.tokens.entries()) { const token=obj(value); need(token && token.column===index+1 && token.id===ids[index+1] && span(token.startUtf16,token.endUtf16), "Actual token IDs/offsets differ"); }
  need(Array.isArray(m.groups) && m.groups.length>=1 && m.groups.length<=6, "One to six exact spans required");
  for (const value of m.groups) {
    const group=obj(value);need(group && typeof group.text==="string" && span(group.startUtf16,group.endUtf16) && text.slice(group.startUtf16 as number,group.endUtf16 as number)===group.text,"Requested occurrence differs from original text");
    columns(group.columns,keyRows);
    const expected=(m.tokens as Record<string,unknown>[]).filter(t=>(t.startUtf16 as number)<(group.endUtf16 as number) && (t.endUtf16 as number)>(group.startUtf16 as number)).map(t=>t.column);
    need(expected.length>0 && same(expected,group.columns),"Selected columns differ from exact occurrence offsets");
  }
  return structuredClone(value) as PictureTextMapping;
}

function readPictureTextCapture(value: unknown, unbound: boolean): PictureTextCapture {
  const r=obj(value),identity=obj(r?.identity),target=obj(r?.target),pack=obj(r?.pack),sources=obj(r?.sources),limits=obj(r?.limits);
  need(r?.schema===PICTURE_TEXT_ATTENTION_SCHEMA && ["pending","captured","unresolved","failed"].includes(r.status as string),"Unknown attention capture schema/state");
  need(identity && [identity.promptId,identity.samplerNode].every(v=>typeof v==="string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(v)) && (unbound ? identity.runId===null && identity.runBinding==="unresolved-until-receipt" : typeof identity.runId==="string" && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(identity.runId)) && ["stage1","stage2"].includes(identity.stage as string) && identity.passKind==="real","Missing real-pass Run/prompt/node/stage identity");
  need(target && /^transformer_blocks\.\d+\.attn2$/.test(target.modulePath as string) && integer(target.evaluationIndex) && integer(target.callbackIndex) && ["cpu-fixture","executed-patchifier"].includes(target.gridWitness as string) && target.gridOrder==="t-y-x" && Array.isArray(target.queryGrid) && target.queryGrid.length===3 && target.queryGrid.every(n=>integer(n,1,4096)),"Unknown target or query-grid order");
  const total=(target.queryGrid as number[]).reduce((a,b)=>a*b,1);need(Number.isSafeInteger(total),"Query grid overflow");columns(target.queryRows,total);need((target.queryRows as number[]).length>=1 && (target.queryRows as number[]).length<=4096,"Selected query rows exceed bounds");
  need(pack && typeof pack.name==="string" && sha(pack.sha256) && (pack.parentPackSha256===null || sha(pack.parentPackSha256)) && sha(r.observerSha256),"Attention pack identity differs");
  const pins=pictureTextSourcePins(pack.parentPackSha256 as string|null);
  need(sources && Object.keys(pins).every(k=>sources[k]===pins[k]) && Object.keys(sources).length===Object.keys(pins).length,"Attention source/pack pins differ");
  need(limits && integer(limits.maxBytes,1,PICTURE_TEXT_MAX_BYTES) && typeof limits.approximation==="string" && typeof limits.meaning==="string" && typeof limits.qualification==="string","Missing numerical and resource limits");
  const mapping=obj(r.mapping)?.status==="resolved"?parsePictureTextMapping(r.mapping):null;
  if(!mapping)need(obj(r.mapping)?.status==="unresolved" && typeof obj(r.mapping)?.reason==="string","Unknown token mapping must remain explicit");
  if(r.status!=="captured") {need(r.actual===null && r.artifact===null && r.actualCallbackIndex===null && (r.status==="pending"?r.reason===null:typeof r.reason==="string" && r.reason.length>0),"Unresolved/failed capture cannot claim an artifact or callback");}
  if(r.status==="captured") {
    const a=obj(r.actual),mask=obj(a?.mask),artifact=obj(r.artifact);
    need(mapping && r.reason===null && r.actualCallbackIndex===target.callbackIndex && a && integer(a.heads,1,128) && integer(a.headDim,1,512) && a.queryRowsTotal===total && a.keyRows===mapping.keyRows,"Actual heads/grid/callback differ");
    need(["float16","bfloat16","float32"].includes(a.sourceDtype as string) && a.backend==="attention_pytorch" && typeof a.scale==="number" && Number.isFinite(a.scale) && a.scale>0,"Unknown scale/dtype/backend");
    need(integer(a.budgetBytes,1,limits.maxBytes as number) && integer(a.copiedBytes,1,a.budgetBytes as number) && sha(a.qSha256) && sha(a.kSha256) && sha(a.massSha256),"Captured bytes exceed limits or lack identity");
    need(same(a.massShape,[1,a.heads,(target.queryRows as number[]).length,mapping.groups.length+2]) && integer(a.allMaskedRows,0,(a.heads as number)*(target.queryRows as number[]).length),"Unknown mass geometry");
    need(mask && ["none","boolean-allow","additive-bias"].includes(mask.kind as string) && (mask.kind==="none"?mask.shape===null && mask.sha256===null:same(mask.shape,[1,a.heads,(target.queryRows as number[]).length,mapping.keyRows]) && sha(mask.sha256)),"Mask identity/shape missing");
    need(artifact && typeof artifact.path==="string" && artifact.path===`${identity.promptId}/${identity.stage}/picture-text-v1/picture-text-${String(target.callbackIndex).padStart(3,"0")}.safetensors` && sha(artifact.sha256) && integer(artifact.bytes,1,limits.maxBytes as number) && obj(artifact.tensors),"Private artifact is not in the existing Prism session");
    const tensors=artifact.tensors as Record<string,unknown>;
    for(const [name,shape,dtype] of [["selected_queries",[1,(target.queryRows as number[]).length,(a.heads as number)*(a.headDim as number)],"float32"],["all_keys",[1,mapping.keyRows,(a.heads as number)*(a.headDim as number)],"float32"],["selected_mass",a.massShape,"float64"]])need(same(obj(tensors[name as string])?.shape,shape) && obj(tensors[name as string])?.dtype===dtype,"Artifact tensor contract differs");

    const names=["selected_queries","all_keys","selected_mass",...(mask.kind==="none"?[]:["mask"])].sort();
    need(same(Object.keys(tensors).sort(),names),"Unexpected unbounded artifact tensor");
    if(mask.kind!=="none")need(same(obj(tensors.mask)?.shape,mask.shape) && obj(tensors.mask)?.dtype===(mask.kind==="boolean-allow"?"bool":"float64"),"Mask tensor differs");
    const nq=(target.queryRows as number[]).length,h=a.heads as number,d=a.headDim as number,k=mapping.keyRows,g=mapping.groups.length+2;
    const copied=4*h*d*(nq+k)+8*h*nq*g+(mask.kind==="none"?0:(mask.kind==="boolean-allow"?1:8)*h*nq*k);
    need(a.copiedBytes===copied && (artifact.bytes as number)>=copied,"Declared artifact bytes differ from tensor geometry");
  }
  return structuredClone(value) as PictureTextCapture;
}


export type UnboundPictureTextCapture = Omit<PictureTextCapture, "identity"> & {
  identity: Omit<PictureTextCapture["identity"], "runId"> & {runId: null; runBinding: "unresolved-until-receipt"};
};
/** Historical bound reader; raw runtime descriptors use the separate null-ID reader. */
export function parsePictureTextCapture(value: unknown): PictureTextCapture { return readPictureTextCapture(value, false); }
export function parseUnboundPictureTextCapture(value: unknown): UnboundPictureTextCapture {
  return readPictureTextCapture(value, true) as unknown as UnboundPictureTextCapture;
}

/** Safe metadata only; chosen words/token IDs never leave the private capture through this helper. */
export function pictureTextCaptureSummary(value: unknown) {
  const record=parsePictureTextCapture(value);
  return {schema:record.schema,status:record.status,reason:record.reason,identity:record.identity,target:record.target,actual:record.actual,pack:record.pack,observerSha256:record.observerSha256,artifact:record.artifact?{sha256:record.artifact.sha256,bytes:record.artifact.bytes}:null,meaning:"Attention to contextual text rows; not an identity verdict or a causal explanation",qualification:"unqualified research observation"};
}

/** The ComfyUI v0.34.0 sources the observer pinned under cockpit-taps 3cb2c28a. Historical: never edited. */
export const PICTURE_TEXT_SOURCE_PINS: Readonly<Record<string,string>> = Object.freeze({
  "comfy/ldm/lightricks/av_model.py": "3c3aeb34dea40e333f77bf30e29b5d7ed0ff04ebb7cd2eba1f22903597d7c0f2",
  "comfy/ldm/lightricks/embeddings_connector.py": "5f162a3a94185943b66c38917752cb44a8d897062b759ff03eb1f1bae74af3af",
  "comfy/ldm/lightricks/model.py": "f0292be2a39491d411ad3cf4b58cebd87e62bf2568aafa35814b954828733718",
  "comfy/ldm/lightricks/symmetric_patchifier.py": "e2d9b8de7a5cc003e74eaba6d0b8303b596df80e59a431eda2d3593ec06c2633",
  "comfy/ldm/modules/attention.py": "e427364dbbca564ae04b035d31363b609b8239bf19a99fb7bec0fccf878880ce",
  "comfy/text_encoders/lt.py": "3dafb59e756cd9d4c51614d7f476de92348ac2ef308c1249f8e1c6f76a12f871",
  "comfy/sd1_clip.py": "cada45bf2cd1e2e20d24a46b959d86fc9f5529953456bb21471735f036e2dc70",
  "comfy/text_encoders/gemma4.py": "cdf42ff35f93a9a651ec4dcb2d6377abfef2825513a047a0d40c4c889ba9228a"
});

/** The ComfyUI v0.45.0 sources the observer pins under cockpit-taps d51515ad (comfy-nodes/cockpit-attention-v<N>/observer.py PINNED_SOURCES, PR #110). */
export const PICTURE_TEXT_SOURCE_PINS_COMFY_V045: Readonly<Record<string,string>> = Object.freeze({
  "comfy/ldm/lightricks/av_model.py": "6582ee5c9fe1119b0dfa85a7c5e4f6d94a899f3b551b1886546fd787c3799e7d",
  "comfy/ldm/lightricks/embeddings_connector.py": "5f162a3a94185943b66c38917752cb44a8d897062b759ff03eb1f1bae74af3af",
  "comfy/ldm/lightricks/model.py": "61e18e08ea83cc098973d7e957ae9088f95a34e600ae27b2c4b36ab587de6b69",
  "comfy/ldm/lightricks/symmetric_patchifier.py": "e2d9b8de7a5cc003e74eaba6d0b8303b596df80e59a431eda2d3593ec06c2633",
  "comfy/ldm/modules/attention.py": "2e688c4c96ba10915c7ca847ea692faea3be4b9c2605d74d785b7abb23ee2502",
  "comfy/text_encoders/lt.py": "60dc0e7d5ffe988932dcf9782ec3dd2dc3c5f6c14e4be0391f84a426807f7dca",
  "comfy/sd1_clip.py": "9eb20b561ed3746d760087d3407ce5ce527ff772e94ceae36da43264a88d516e",
  "comfy/text_encoders/gemma4.py": "6b82abcc97d4a59825e46dbe91fbeece3c5c2836a9b1e421a33807fc3b2bbb7d"
});

/** The cockpit-taps pack each generation of attention sidecars runs under. */
export const PICTURE_TEXT_PARENT_PACK_COMFY_V034 = "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8";
export const PICTURE_TEXT_PARENT_PACK_COMFY_V045 = "d51515ad8f74fb7407c5f89720e864954189d376f460bcdf8d9561291d9e6fb1";

/**
 * The observer's ComfyUI source pins for the generation that produced the evidence, chosen by its parent
 * cockpit-taps pack (2026-11-11). A historical record that names no parent keeps the v0.34.0 table it was
 * written against; any other parent is refused, so a capture can never borrow another generation's pins.
 */
export function pictureTextSourcePins(parentPackSha256: string | null): Readonly<Record<string,string>> {
  if (parentPackSha256 === null || parentPackSha256 === PICTURE_TEXT_PARENT_PACK_COMFY_V034) return PICTURE_TEXT_SOURCE_PINS;
  need(parentPackSha256 === PICTURE_TEXT_PARENT_PACK_COMFY_V045, "Unknown cockpit-taps generation for attention source pins");
  return PICTURE_TEXT_SOURCE_PINS_COMFY_V045;
}
