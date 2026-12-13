/**
 * Shared fixtures for the adapter tests (not a test file itself).
 *
 * `sparkHeaders()` is the REAL header data read on the DGX Spark 2026-09-28
 * (tests/fixtures/adapter-keymap/spark-headers-2026-09-28.json.gz: the Lab
 * forks' distilled INT8 transformer, two Lightricks LoRAs ComfyUI loads on
 * that stack, and the G0 smoke checkpoint). The small files the import tests
 * write are built from it: a "real-shaped" LoRA keeps the smoke checkpoint's
 * key names for a few blocks, with each pair's shapes fitted to the real base
 * weight at a small rank, so the file is a few hundred kilobytes.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
import { gunzipSync } from "node:zlib";

const FIXTURE = new URL("./fixtures/adapter-keymap/spark-headers-2026-09-28.json.gz", import.meta.url);

let cached = null;
export function sparkHeaders() {
  cached ??= JSON.parse(gunzipSync(readFileSync(FIXTURE)).toString("utf8"));
  return cached;
}

/** A fixture file's tensors as the key-map check reads them. */
export function tensorsOf(name) {
  const entry = sparkHeaders().files[name];
  if (!entry) throw new Error(`no fixture header ${name}`);
  return new Map(Object.entries(entry.tensors).map(([key, [dtype, shape]]) => [key, { dtype, shape }]));
}

const DTYPE_BYTES = { BF16: 2, F16: 2, F32: 4, I8: 1, U8: 1 };

/**
 * Write a well-formed safetensors file: `tensors` is [{ name, dtype, shape }],
 * data filled from `seed` so different seeds give different bytes. Returns
 * { bytes, sha256 }.
 */
export function writeSafetensors(filePath, tensors, { metadata = {}, seed = 1 } = {}) {
  const header = {};
  let offset = 0;
  for (const tensor of tensors) {
    const size = tensor.shape.reduce((product, dimension) => product * dimension, 1) * DTYPE_BYTES[tensor.dtype];
    header[tensor.name] = { dtype: tensor.dtype, shape: tensor.shape, data_offsets: [offset, offset + size] };
    offset += size;
  }
  if (Object.keys(metadata).length > 0) header.__metadata__ = metadata;
  const json = Buffer.from(JSON.stringify(header), "utf8");
  const prefix = Buffer.alloc(8);
  prefix.writeBigUInt64LE(BigInt(json.length));
  const data = Buffer.alloc(offset);
  let state = seed >>> 0 || 1;
  for (let index = 0; index < data.length; index += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[index] = state >>> 24;
  }
  const bytes = Buffer.concat([prefix, json, data]);
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, bytes);
  return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

/**
 * A base transformer file holding only its (real) header, extended as a
 * sparse file to `byteLength` (the pinned transformer's own size by default):
 * the key-map check reads names and shapes and never the data, so a 21 GB
 * transformer's header stands in for it without using the disk.
 */
export function writeHeaderOnlyBase(filePath, name = "base-distilled-int8", byteLength = sparkHeaders().files[name].byteLength) {
  const entry = sparkHeaders().files[name];
  const header = {};
  let offset = 0;
  for (const [key, [dtype, shape]] of Object.entries(entry.tensors)) {
    const size = shape.reduce((product, dimension) => product * dimension, 1) * (DTYPE_BYTES[dtype] ?? 1);
    header[key] = { dtype, shape, data_offsets: [offset, offset + size] };
    offset += size;
  }
  header.__metadata__ = { model_version: entry.metadata.model_version ?? "2.5.0" };
  const json = Buffer.from(JSON.stringify(header), "utf8");
  const prefix = Buffer.alloc(8);
  prefix.writeBigUInt64LE(BigInt(json.length));
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, Buffer.concat([prefix, json]));
  /* The real file's size, as a sparse hole after the header: the import checks the size against the manifest's pin and reads only the header. */
  truncateSync(filePath, byteLength);
}

/**
 * A LoRA with the G0 smoke checkpoint's real key names for `blocks`, each
 * pair fitted to the real base weight at `rank`. `rename` rewrites every key
 * (a renamed-key file); `drop` removes keys.
 */
export function realShapedLoraTensors({ blocks = [0, 1], rank = 1, rename = (key) => key, drop = () => false } = {}) {
  const base = sparkHeaders().files["base-distilled-int8"].tensors;
  const smoke = Object.keys(sparkHeaders().files["smoke-int8convrot-f1"].tensors);
  const wanted = smoke.filter((key) => blocks.some((block) => key.startsWith(`diffusion_model.transformer_blocks.${block}.`)));
  return wanted
    .filter((key) => !drop(key))
    .map((key) => {
      const module = key.replace(/\.lora_[AB]\.weight$/, "");
      const [, [out, inner]] = base[`model.${module}.weight`];
      const shape = key.endsWith(".lora_A.weight") ? [rank, inner] : [out, rank];
      return { name: rename(key), dtype: "BF16", shape };
    });
}

export const LTX_DISTILLED_INT8_LOCATOR = "diffusion_models/ltx-2.5-22b-distilled-transformer-comfy-int8-convrot.safetensors";
export const LTX_DISTILLED_BF16_LOCATOR = "diffusion_models/ltx-2.5-22b-distilled-transformer-bf16.safetensors";
export const LTX_DISTILLED_INT8_SHA256 = "c4279eeff115cbeaca494bd2183e7d768c38fe85a184dc6afbb7159157c44334";
export const LTX_DEV_INT8_SHA256 = "2edbdb4465cd6c3b532cd67a31ddb38a63e97dcad20be3729675e2a4e8caf92b";
