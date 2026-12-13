import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * WHICH MODEL FILES THIS HOST MUST HAVE, read from the shipped template graphs.
 *
 * A package listed in lib/system/hardware/workflow-hosts.json runs only
 * on the named hardware profiles. Its model files are required there and
 * reported, not failed, everywhere else: the Spark's BF16 LTX weights must not
 * stop the 5090 from starting. A model that any unscoped template also uses
 * stays required on every host.
 */
export const TEMPLATE_MODEL_KEYS = Object.freeze(new Set(["ckpt_name", "unet_name", "lora_name", "vae_name", "clip_name", "audio_encoder_name", "model_patch_name", "text_encoder_name", "text_encoder", "model_name"]));

export function readHostScope(file) {
  if (!existsSync(file)) return new Map();
  const doc = JSON.parse(readFileSync(file, "utf8"));
  if (doc?.version !== 2 || !doc.packages || typeof doc.packages !== "object") throw new Error(`${file}: expected { version: 2, packages: {...} }`);
  const scope = new Map();
  for (const [packageId, entry] of Object.entries(doc.packages)) {
    const profiles = entry?.profiles;
    if (typeof entry?.template !== "string" || !entry.template.endsWith(".json")) {
      throw new Error(`${file}: ${packageId} needs its template file`);
    }
    if (!Array.isArray(profiles) || profiles.length === 0 || !profiles.every((profile) => ["rtx5090", "dgx-spark", "generic-nvidia"].includes(profile))) {
      throw new Error(`${file}: ${packageId} needs a non-empty profiles list of first-party hardware profiles`);
    }
    scope.set(entry.template, Object.freeze([...profiles]));
  }
  return scope;
}

/*
 * AN ADAPTER SLOT NAMES NO FILE (2026-09-28, #181 Phase 3). The adapter-capable
 * Lab forks carry `cockpit/unbound.safetensors` at their LoraLoaderModelOnly: a
 * Run binds a REGISTERED adapter's content-addressed name there
 * (loras/cockpit/<sha256>.safetensors, copied by POST /api/adapters/import),
 * and compile composes its bytes into that Run's manifest. Nothing under the
 * adapter folder is a template requirement; a registered adapter is verified
 * by the worker when a Run names it.
 */
export const ADAPTER_LORA_FOLDER = "cockpit/";

function templateModels(file) {
  try {
    const doc = JSON.parse(readFileSync(file, "utf8"));
    const graph = doc.workflow ?? doc;
    const models = new Set();
    for (const node of Object.values(graph)) {
      for (const [key, value] of Object.entries(node?.inputs ?? {})) {
        if (key === "lora_name" && typeof value === "string" && value.startsWith(ADAPTER_LORA_FOLDER)) continue;
        if (TEMPLATE_MODEL_KEYS.has(key) && typeof value === "string" && value.trim()) models.add(value.trim());
      }
    }
    return models;
  } catch {
    return new Set();
  }
}

export function templateModelRequirements({ templatesDir, hostScope, hostId }) {
  const users = new Map();
  for (const template of readdirSync(templatesDir).filter((name) => name.endsWith(".json")).sort()) {
    for (const model of templateModels(path.join(templatesDir, template))) {
      users.set(model, [...(users.get(model) ?? []), template]);
    }
  }
  const required = new Map();
  const elsewhere = new Map();
  for (const [model, templates] of users) {
    const scopes = templates.map((template) => hostScope.get(template) ?? null);
    const neededHere = scopes.some((profiles) => profiles === null || profiles.includes(hostId));
    if (neededHere) required.set(model, templates);
    else elsewhere.set(model, { templates, profiles: [...new Set(scopes.flat())] });
  }
  return { required, elsewhere };
}
