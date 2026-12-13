import "server-only";

import fs from "node:fs";
import path from "node:path";
import { execCockpitPython } from "@/lib/qa/cockpit-python";
import { comfyModelsDir } from "@/lib/training/trainer-backends";
import { TRAINING_TRIGGER_MAX } from "@/lib/training/training-contract";
import { triggerCandidates, triggerFinding, type TriggerFinding, type TriggerTokens } from "@/lib/training/trigger-check";

/**
 * THE TRIGGER CHECK'S SERVER SIDE (2026-11-15): asks `lib/qa/trigger_tokens.py` how LTX's own text encoder splits a
 * trigger, and for a name, which candidate triggers split into nothing meaningful. Read-only: it opens the text
 * encoder's header and tokenizer tensor, never the weights, and writes nothing. Answers are cached per encoder and
 * trigger for the life of the server, since a tokenizer does not change under a file.
 */

/** The LTX text encoders the Lab loads, production first; each carries the same Gemma tokenizer. */
const ENCODERS = [
  "text_encoders/gemma4-12b-with-proj-ltx-2.5-comfy-int8-convrot.safetensors",
  "text_encoders/gemma4-12b-with-proj-ltx-2.5-bf16.safetensors",
];
const MAX_TRIGGERS = 16;
const cache = new Map<string, TriggerTokens>();

export type TriggerCheckAnswer =
  | { readonly available: false; readonly reason: string }
  | { readonly available: true; readonly encoder: string; readonly finding: TriggerFinding; readonly tokens: TriggerTokens; readonly suggestions: readonly TriggerFinding[] };

export class TriggerCheckError extends Error {}

/** The LTX text encoder on this machine whose tokenizer the trigger check reads; the Word check's clip words read the same one. */
export function ltxTextEncoderPath(modelsDir: string = comfyModelsDir()): string | null {
  for (const locator of ENCODERS) {
    const file = path.join(modelsDir, locator);
    if (fs.existsSync(file)) return file;
  }
  return null;
}

function validTrigger(value: unknown): string {
  if (typeof value !== "string" || value.trim() !== value || value.length === 0 || value.length > TRAINING_TRIGGER_MAX || /\s/.test(value)) {
    throw new TriggerCheckError(`A trigger to check is one word of at most ${TRAINING_TRIGGER_MAX} characters, with no spaces.`);
  }
  return value;
}

export async function checkTrigger(
  input: { readonly trigger: unknown; readonly suggestFor?: unknown },
  dependencies: { readonly modelsDir?: string; readonly run?: (args: string[]) => Promise<{ stdout: string }> } = {},
): Promise<TriggerCheckAnswer> {
  const trigger = validTrigger(input.trigger);
  const name = typeof input.suggestFor === "string" ? input.suggestFor.slice(0, 80) : "";
  const file = ltxTextEncoderPath(dependencies.modelsDir ?? comfyModelsDir());
  if (!file) return { available: false, reason: "LTX's text encoder is not on this machine, so the split cannot be read." };
  const candidates = name ? triggerCandidates(name).filter((candidate) => candidate !== trigger).slice(0, MAX_TRIGGERS - 1) : [];
  const wanted = [trigger, ...candidates];
  const missing = wanted.filter((entry) => !cache.has(`${file}\0${entry}`));
  if (missing.length) {
    const run = dependencies.run ?? ((args: string[]) => execCockpitPython(args, { timeout: 60_000, maxBuffer: 1024 * 1024, niceness: 10, killSignal: "SIGKILL" }));
    let stdout: string;
    try {
      ({ stdout } = await run([path.join(process.cwd(), "lib", "qa", "trigger_tokens.py"), file, ...missing]));
    } catch (error) {
      return { available: false, reason: `The tokenizer could not be read: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}` };
    }
    const parsed = JSON.parse(stdout.trim().split("\n").pop() ?? "{}") as { ok?: boolean; error?: string; results?: TriggerTokens[] };
    if (!parsed.ok || !Array.isArray(parsed.results)) return { available: false, reason: parsed.error ?? "The tokenizer answered nothing readable." };
    for (const result of parsed.results) cache.set(`${file}\0${result.trigger}`, result);
  }
  const tokens = cache.get(`${file}\0${trigger}`);
  if (!tokens) return { available: false, reason: "The tokenizer did not answer for this trigger." };
  const suggestions = candidates
    .map((candidate) => cache.get(`${file}\0${candidate}`))
    .filter((entry): entry is TriggerTokens => Boolean(entry))
    .map(triggerFinding)
    .filter((finding) => finding.verdict === "clean")
    .slice(0, 4);
  return { available: true, encoder: path.basename(file), finding: triggerFinding(tokens), tokens, suggestions };
}
