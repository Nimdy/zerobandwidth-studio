/**
 * A SAFETENSORS HEADER, READ WITHOUT TORCH (2026-09-28, #181 Phase 3).
 *
 * A `.safetensors` file is an 8-byte little-endian header length, a JSON
 * header naming every tensor (dtype, shape, byte offsets into the data block)
 * plus an optional `__metadata__` map of strings, then the data. The adapter
 * registry needs only the header to know what a LoRA file IS (its keys, its
 * rank, its dtype, the licence and version its maker wrote into it) and to
 * run the key-map check against a base transformer's header, so nothing here
 * ever reads a tensor, and the Spark's 21 GB transformer costs one megabyte to
 * inspect.
 *
 * `checkData` (the file being registered) also proves the header describes
 * the file: every tensor's byte range is exactly its dtype times its element
 * count, the ranges tile the data block with no gap or overlap, and the data
 * block ends at the end of the file. A base transformer's header is read
 * without it: only its names and shapes are compared.
 *
 * Client-safe parsing; the file reader takes an open handle.
 */

/** The spec's own ceiling on the JSON header (safetensors: "the header ... is limited to 100MB"). */
export const SAFETENSORS_MAX_HEADER_BYTES = 100 * 1024 * 1024;

/** Bytes per element for every dtype the safetensors spec names. */
export const SAFETENSORS_DTYPE_BYTES: Readonly<Record<string, number>> = Object.freeze({
  BOOL: 1,
  U8: 1,
  I8: 1,
  F8_E4M3: 1,
  F8_E5M2: 1,
  I16: 2,
  U16: 2,
  F16: 2,
  BF16: 2,
  I32: 4,
  U32: 4,
  F32: 4,
  I64: 8,
  U64: 8,
  F64: 8,
});

export interface SafetensorsTensor {
  readonly dtype: string;
  readonly shape: readonly number[];
  /** [begin, end) within the data block, which starts after the header. */
  readonly dataOffsets: readonly [number, number];
}

export interface SafetensorsHeader {
  /** The JSON header's own length in bytes (the 8-byte prefix's value). */
  readonly headerLength: number;
  /** `__metadata__`, as the maker wrote it (string values only, per the spec). */
  readonly metadata: Readonly<Record<string, string>>;
  readonly tensors: ReadonlyMap<string, SafetensorsTensor>;
}

export type SafetensorsHeaderErrorCode = "truncated" | "header-too-large" | "malformed" | "data-mismatch";

export class SafetensorsHeaderError extends Error {
  readonly code: SafetensorsHeaderErrorCode;

  constructor(code: SafetensorsHeaderErrorCode, message: string) {
    super(message);
    this.name = "SafetensorsHeaderError";
    this.code = code;
  }
}

function fail(code: SafetensorsHeaderErrorCode, message: string): never {
  throw new SafetensorsHeaderError(code, message);
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/**
 * Parse a header's JSON. `fileByteLength` is the whole file's size: with
 * `checkData` the tensors must tile exactly the bytes after the header.
 */
export function parseSafetensorsHeaderJson(
  text: string,
  options: { readonly headerLength: number; readonly fileByteLength?: number; readonly checkData?: boolean },
): SafetensorsHeader {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    fail("malformed", `The safetensors header is not JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  const root = record(parsed);
  if (!root) fail("malformed", "The safetensors header is not a JSON object.");
  const metadata: Record<string, string> = {};
  const rawMetadata = root.__metadata__;
  if (rawMetadata !== undefined) {
    const entries = record(rawMetadata);
    if (!entries) fail("malformed", "__metadata__ must be an object of strings.");
    for (const [key, value] of Object.entries(entries)) {
      if (typeof value !== "string") fail("malformed", `__metadata__.${key} is not a string.`);
      metadata[key] = value;
    }
  }
  const tensors = new Map<string, SafetensorsTensor>();
  for (const [name, raw] of Object.entries(root)) {
    if (name === "__metadata__") continue;
    const entry = record(raw);
    if (!entry || typeof entry.dtype !== "string" || !Array.isArray(entry.shape) || !Array.isArray(entry.data_offsets)) {
      fail("malformed", `Tensor ${JSON.stringify(name)} lacks a dtype, shape or data_offsets.`);
    }
    const shape = entry.shape as unknown[];
    const offsets = entry.data_offsets as unknown[];
    if (shape.some((dimension) => !Number.isSafeInteger(dimension) || (dimension as number) < 0)) {
      fail("malformed", `Tensor ${JSON.stringify(name)} has a malformed shape.`);
    }
    if (offsets.length !== 2 || offsets.some((offset) => !Number.isSafeInteger(offset) || (offset as number) < 0) || (offsets[0] as number) > (offsets[1] as number)) {
      fail("malformed", `Tensor ${JSON.stringify(name)} has malformed data_offsets.`);
    }
    tensors.set(name, Object.freeze({
      dtype: entry.dtype,
      shape: Object.freeze([...(shape as number[])]),
      dataOffsets: Object.freeze([offsets[0] as number, offsets[1] as number]) as readonly [number, number],
    }));
  }
  if (options.checkData) {
    if (options.fileByteLength === undefined) fail("data-mismatch", "Checking a header's data needs the file's size.");
    const dataLength = options.fileByteLength - 8 - options.headerLength;
    const ranges = [...tensors.entries()]
      .map(([name, tensor]) => ({ name, tensor }))
      .sort((left, right) => left.tensor.dataOffsets[0] - right.tensor.dataOffsets[0] || left.tensor.dataOffsets[1] - right.tensor.dataOffsets[1]);
    let cursor = 0;
    for (const { name, tensor } of ranges) {
      const width = SAFETENSORS_DTYPE_BYTES[tensor.dtype];
      if (width === undefined) fail("data-mismatch", `Tensor ${JSON.stringify(name)} has dtype ${tensor.dtype}, which the safetensors spec does not name.`);
      const elements = tensor.shape.reduce((product, dimension) => product * dimension, 1);
      const [begin, end] = tensor.dataOffsets;
      if (end - begin !== elements * width) {
        fail("data-mismatch", `Tensor ${JSON.stringify(name)} holds ${end - begin} bytes; ${tensor.dtype} ${JSON.stringify(tensor.shape)} is ${elements * width}.`);
      }
      if (begin !== cursor) {
        fail("data-mismatch", `Tensor ${JSON.stringify(name)} starts at ${begin}; the previous tensor ended at ${cursor} (a gap or an overlap).`);
      }
      cursor = end;
    }
    if (cursor !== dataLength) {
      fail("data-mismatch", `The tensors cover ${cursor} bytes of data; the file holds ${dataLength} after its header.`);
    }
  }
  return Object.freeze({
    headerLength: options.headerLength,
    metadata: Object.freeze(metadata),
    tensors,
  });
}

/** The two reads a header needs, from any opened file (a node:fs FileHandle fits). */
export interface SafetensorsReadable {
  read(buffer: Uint8Array, offset: number, length: number, position: number): Promise<{ bytesRead: number }>;
}

async function readExactly(handle: SafetensorsReadable, length: number, position: number): Promise<Uint8Array> {
  const buffer = new Uint8Array(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled);
    if (bytesRead === 0) fail("truncated", `The file ends at ${position + filled} bytes, inside its safetensors header.`);
    filled += bytesRead;
  }
  return buffer;
}

/** Read and parse the header of an opened file of `fileByteLength` bytes. */
export async function readSafetensorsHeader(
  handle: SafetensorsReadable,
  fileByteLength: number,
  options: { readonly checkData?: boolean; readonly maxHeaderBytes?: number } = {},
): Promise<SafetensorsHeader> {
  if (fileByteLength < 8) fail("truncated", `The file is ${fileByteLength} bytes; a safetensors file starts with an 8-byte header length.`);
  const prefix = await readExactly(handle, 8, 0);
  const view = new DataView(prefix.buffer, prefix.byteOffset, 8);
  const declared = view.getBigUint64(0, true);
  const ceiling = options.maxHeaderBytes ?? SAFETENSORS_MAX_HEADER_BYTES;
  if (declared > BigInt(ceiling)) fail("header-too-large", `The safetensors header claims ${declared} bytes; the ceiling is ${ceiling}.`);
  const headerLength = Number(declared);
  if (8 + headerLength > fileByteLength) fail("truncated", `The safetensors header claims ${headerLength} bytes; the file holds ${fileByteLength - 8} after its length prefix.`);
  const bytes = await readExactly(handle, headerLength, 8);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail("malformed", "The safetensors header is not UTF-8.");
  }
  return parseSafetensorsHeaderJson(text, { headerLength, fileByteLength, checkData: options.checkData });
}
