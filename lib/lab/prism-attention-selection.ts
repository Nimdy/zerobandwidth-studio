/** Browser-safe requested selection. This does not prove an executed token/grid mapping. */
export interface AttentionSpan { text: string; startUtf16: number; endUtf16: number }
export interface AttentionSelection { spans: AttentionSpan[]; blockIndex: number; callbackIndex: number; queryRows: number[] }
export interface AttentionSelectionLimits { maxBlockIndex?: number; maxCallbackIndex?: number }
export const ATTENTION_SPANS_MAX_CHARS = 16_384;
export const ATTENTION_ROWS_MAX_CHARS = 4_096;
function need(value: unknown, message: string): asserts value { if (!value) throw new Error(`Attention selection: ${message}`); }
const integer = (v: unknown, max: number): v is number => Number.isSafeInteger(v) && Number(v) >= 0 && Number(v) <= max;
function json(value: unknown, max: number): unknown {
  need(typeof value === "string" && value.length > 0 && value.length <= max, `JSON must contain 1–${max} characters`);
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { throw new Error("Attention selection: invalid JSON"); }
  // JSON.parse alone silently chooses the last duplicate object key. Refuse that ambiguity.
  let at = 0;
  const ws = () => { while (at < value.length && /\s/.test(value[at])) at++; };
  const string = (): string => { const start = at++; while (at < value.length) { const c = value[at++]; if (c === "\\") { at++; continue; } if (c === '"') return JSON.parse(value.slice(start, at)) as string; } throw new Error("Invalid JSON string"); };
  const scan = (depth: number): void => {
    need(depth < 8, "JSON nesting exceeds the selection schema"); ws(); const c = value[at];
    if (c === '"') { string(); return; }
    if (c === "{") { at++; ws(); const seen = new Set<string>(); if (value[at] === "}") { at++; return; } for (;;) { ws(); const k = string(); need(!seen.has(k), "duplicate JSON key"); seen.add(k); ws(); at++; scan(depth + 1); ws(); if (value[at++] === "}") return; } }
    if (c === "[") { at++; ws(); if (value[at] === "]") { at++; return; } for (;;) { scan(depth + 1); ws(); if (value[at++] === "]") return; } }
    while (at < value.length && !/[\s,\]}]/.test(value[at])) at++;
  };
  scan(0); return parsed;
}
function wellFormedUtf16(value: string): boolean {
  for (let index = 0; index < value.length; index++) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(++index);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
  }
  return true;
}
export function parseAttentionSpans(prompt: string, value: unknown): AttentionSpan[] {
  need(typeof prompt === "string", "exact prompt is required");
  need(wellFormedUtf16(prompt), "prompt contains unpaired UTF-16 surrogates; no exact UTF-8 token witness exists");
  const parsed = json(value, ATTENTION_SPANS_MAX_CHARS);
  need(Array.isArray(parsed) && parsed.length >= 1 && parsed.length <= 6, "choose one to six exact spans");
  const spans = parsed.map((row: unknown) => {
    need(row !== null && typeof row === "object" && !Array.isArray(row), "span must be an object");
    const span = row as Record<string, unknown>;
    need(Object.keys(span).sort().join(",") === "endUtf16,startUtf16,text", "span has unknown or missing fields");
    need(typeof span.text === "string" && integer(span.startUtf16, prompt.length) && integer(span.endUtf16, prompt.length) && span.startUtf16 < span.endUtf16 && prompt.slice(span.startUtf16, span.endUtf16) === span.text, "span is not exact prompt text at its UTF-16 offsets");
    for (const offset of [span.startUtf16, span.endUtf16]) need(!(offset > 0 && offset < prompt.length && /[\uD800-\uDBFF]/.test(prompt[offset - 1]) && /[\uDC00-\uDFFF]/.test(prompt[offset])), "span splits a surrogate pair");
    return { text: span.text, startUtf16: span.startUtf16, endUtf16: span.endUtf16 };
  });
  need(new Set(spans.map(s => `${s.startUtf16}:${s.endUtf16}`)).size === spans.length, "duplicate selected span");
  return spans;
}
export function parseAttentionRows(value: unknown): number[] {
  const rows = json(value, ATTENTION_ROWS_MAX_CHARS);
  need(Array.isArray(rows) && rows.length >= 1 && rows.length <= 8 && rows.every(n => integer(n, 131071)) && new Set(rows).size === rows.length, "choose one to eight distinct integer rows from 0 to 131071");
  return rows as number[];
}
export function parseAttentionSelection(prompt: string, spansJson: unknown, guider: Record<string, unknown>, limits: AttentionSelectionLimits = {}): AttentionSelection {
  const maxBlock = limits.maxBlockIndex ?? 63, maxCallback = limits.maxCallbackIndex ?? 31;
  need(integer(maxBlock, 63) && integer(maxCallback, 31), "unsupported selection limits");
  const spans = parseAttentionSpans(prompt, spansJson), queryRows = parseAttentionRows(guider.query_rows_json);
  need(integer(guider.block_index, maxBlock), `block must be an explicit integer from 0 to ${maxBlock}`);
  need(integer(guider.callback_index, maxCallback), `callback must be an explicit integer from 0 to ${maxCallback}`);
  return { spans, queryRows, blockIndex: guider.block_index, callbackIndex: guider.callback_index };
}
