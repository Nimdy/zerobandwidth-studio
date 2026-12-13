/**
 * Client-safe text boundary shared by authoring, persistence, and execution.
 * Validation is observational only: accepted strings are never trimmed,
 * normalized, truncated, or otherwise rewritten.
 */
/**
 * 8,000 SINCE 2026-09-02, FROM 2,000. The owner's first pasted treatment
 * composed keyframe prompts of 2,004 to 2,117 characters -- the beat, the
 * board's contract and the framing clause -- and the build refused the whole
 * board over four to 117 characters. "We have to greatly increase that limit
 * and to whatever max size the local llm can handle for context."
 *
 * The bound is ours, not the models': every text encoder on this rig takes
 * any length (`max_length=99999999` in ComfyUI's z_image.py, qwen_image.py
 * and lt.py; the LTX 2.5 encoder pads to a MINIMUM of 1,024 tokens). Eight
 * thousand characters is about two thousand tokens, room for a contract at
 * its cap plus a long beat, and still a prompt rather than a document.
 *
 * Every reader derives from this constant: the shot validators, the exact
 * prompt authorship, the project keyframe contract's ceiling, the shot plan's
 * advisory, and the LTX 2.5 graph contract's `promptMaxCharacters`.
 */
export const PROMPT_TEXT_MAX_LENGTH = 8_000;

export type PromptTextUse = "draft" | "executable";

const FORBIDDEN_PROMPT_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Return a user-facing error, or null when the exact string is safe. */
export function validatePromptText(
  value: unknown,
  use: PromptTextUse = "draft",
): string | null {
  if (typeof value !== "string") {
    return "Prompt text must be a string.";
  }
  if (value.length > PROMPT_TEXT_MAX_LENGTH) {
    return `Prompt text must be at most ${PROMPT_TEXT_MAX_LENGTH} characters.`;
  }
  if (FORBIDDEN_PROMPT_CONTROL.test(value)) {
    return "Prompt text contains an unsupported control character.";
  }
  if (use === "executable" && value.trim().length === 0) {
    return "Executable prompt text must contain a non-whitespace character.";
  }
  return null;
}
