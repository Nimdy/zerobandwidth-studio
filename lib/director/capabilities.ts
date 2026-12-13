import { LTX_PACKAGE_IDS } from "@/lib/comfy/ltx-package-selection";
/**
 * The Director's GROUNDING layer — the single source of truth for what the
 * Director is actually allowed to recommend.
 *
 * Why this exists: the deterministic flight-check (service.ts) is grounded in
 * real telemetry, but when the local 4B brain narrates findings it will happily
 * invent capabilities that do not exist ("face-anchors: true",
 * "eye-orientation: strict", "face-framing constraints enabled in the engine").
 * Those are pattern-completions from its training data, not real knobs. A user
 * who acts on them is chasing ghosts, and the whole Director reads as fake.
 *
 * This module gives us three things, all pure (no DB, no server-only) so they
 * run identically online and offline and are unit-testable:
 *   1. mapComplaint()  — deterministic free-text complaint → REAL actions.
 *   2. detectInventions() — catch fabricated config knobs in generated text.
 *   3. capabilityVocabularyText() — the exact menu we hand the brain to narrate.
 *
 * During baseline recovery, recommendations are deliberately limited to
 * inspection. Quality-changing advice returns only after a fixed-seed receipt
 * proves it. The Director itself cannot execute anything.
 */

/** A grounded inspection the Director may recommend. */
export interface RealAction {
  /** stable key (for tests / dedup) */
  key: string;
  /** what to do, imperative */
  label: string;
  /** how it actually happens in the cockpit — the real lever */
  how: string;
}

const A = {
  inspectReceipt: {
    key: "inspect-generation-evidence",
    label: "Inspect the available generation evidence",
    how: "Open the Run's Generation Receipt and check which source workflow, declared inputs, submitted graph, executed graph, artifact, and measurements were actually recorded. Use Logs / Telemetry only for anomaly context. Missing receipt evidence means unverified; never fill the gap with a causal story.",
  },
  inspectDeclaredInputs: {
    key: "inspect-declared-inputs",
    label: "Inspect the exact user-controlled inputs",
    how: "Open Shot Configuration and read the exact prompt, seed, engine, and other visible controls. The Director may discuss those values, but it does not rewrite them or claim that it changed them.",
  },
} as const satisfies Record<string, RealAction>;

/** Real config keys that MAY appear as `key: value` in Director text. Anything
 *  shaped like a setting whose key isn't here is treated as invented. */
export const REAL_KNOB_KEYS = new Set<string>([
  "steps",
  "shift",
  "cfg",
  "denoise",
  "strength",
  "strength_model",
  "seed",
  "method",
  "keyframeengine", // matched lowercased
  "motionengine",
  "continuity",
  "aspect",
  "fps",
  "batch_size",
  "width",
  "height",
  "img_compression",
  /*
   * THE MEASUREMENT COLUMNS, added 2026-08-30 because this guard had begun
   * refusing the truth.
   *
   * The allowlist was a snapshot of the 2.3 era and the vocabulary moved past
   * it. Run through `detectInventions` before this: `identity_anchor: 0.55`,
   * `identity_self: 0.5479`, `motion_mean: 8.53`, `dead_seconds: 0`,
   * `face_motion_mean: 12.73`, `hostPeakMb: 40960` were every one of them
   * flagged as fabricated -- and a single hit WITHHOLDS THE WHOLE REPLY. So the
   * Director could not answer "did that face hold?" at all: the moment it
   * quoted a real number from `telemetry_clip_metrics`, it went silent.
   *
   * `tests/director-capabilities.test.mjs` reads the live sqlite schema and
   * asserts every measurement column here, so this cannot rot again quietly.
   */
  "identity_self",
  "identity_anchor",
  "motion_mean",
  "face_motion_mean",
  "dead_seconds",
  "color_spread",
  "color_jump_max",
  "frames",
  "seconds",
  /* VRAM and host RAM, from telemetry_render_attempts.context_json.gpu. */
  "vrampeakmb",
  "hostpeakmb",
  /* Shot and Project fields a producer can actually set. */
  "ltxkeyframestrength",
  "ltxinputcompression",
  "ltxpackageid",
  "ltxrenderbudgetid",
  "ltxaudio",
  "durationseconds",
  "targetdurationseconds",
  "castpolicy",
  "shotsize",
  "subjectplacement",
  "subjectposture",
  "sketchmedium",
  "sketchfidelity",
  "renderquality",
  "promptenhance",
  "includecharacter",
  "castexcluded",
]);

/** Real engines/methods/values the Director may name (lowercased). */
export const REAL_TERMS = new Set<string>([
  "z-image",
  "qwen-edit",
  "qwen-image-edit",
  "ltx",
  "ltx-ingredients",
  "ingredients",
  "retake",
  "z-image-turbo",
  "motion",
  /*
   * THE LANE IDS ARE DERIVED, not typed, so a new package cannot be flagged as
   * a fabrication the day it ships. `ltx25-i2v-two-stage` -- the DEFAULT lane
   * -- was missing from the hand-written list and was being refused.
   */
  ...LTX_PACKAGE_IDS,
  /*
   * The keyframe packages are named rather than derived: the workflow catalog
   * is `server-only`, and importing it here would make this module
   * server-only too -- it is reached from a client component. Held to the
   * catalog by a test instead of by an import.
   */
  "qwen-image-edit-2511-project-keyframe",
  "qwen-image-edit-2511-project-keyframe-two-reference",
  "z-image-turbo",
  /*
   * REMOVED 2026-08-30: wan22-ti2v-5b, wan22-s2v, wan-ti2v, wan-s2v, lipsync,
   * ltx-water, ltx-deblur, z-image-pose, z-image-inpaint, journey.
   *
   * Every one is DELETED, not paused -- AGENTS.md section 10 -- so the brain
   * naming any of them is exactly the fabrication this guard exists to catch.
   * Whitelisting them meant the guard was blind to the most likely
   * hallucination of all: a lane that used to exist and is gone.
   */
].map((term) => term.toLowerCase()));

/** Phrases the brain has fabricated before — hard denylist (lowercased). */
const INVENTED_PHRASES = [
  "face-anchor",
  "face anchor",
  "face anchoring",
  "eye-orientation",
  "eye orientation",
  "face-framing constraint",
  "face framing constraint",
  "eye-lock",
  "identity-lock:",
  "facial alignment overlay",
];

export type DirectorSuppliedValue = string | number | boolean | null;
/** Only values read from the current authoritative records belong here. */
export type DirectorSuppliedValues = Readonly<Record<string, readonly DirectorSuppliedValue[]>>;

function recordLiteral(raw: string): DirectorSuppliedValue | undefined {
  if (raw.startsWith('"')) {
    try {
      const value: unknown = JSON.parse(raw);
      return typeof value === "string" ? value : undefined;
    } catch { return undefined; }
  }
  if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1).replace(/\\(['\\])/g, "$1");
  const value = raw.replace(/\.+$/, ""); // A sentence's closing period is not its field value.
  if (/^true$/i.test(value)) return true;
  if (/^false$/i.test(value)) return false;
  if (/^null$/i.test(value)) return null;
  if (/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) {
    const number = Number(value);
    return Number.isFinite(number) ? number : undefined;
  }
  return value;
}

/**
 * Scan generated Director text for FABRICATED capabilities. Returns the list of
 * offending tokens (empty = clean). Conservative: only flags things clearly
 * shaped like a config knob or matching the known-invented denylist, so normal
 * prose ("Fix: re-render", "why: …") is never flagged.
 */
export function detectInventions(text: string, suppliedValues: DirectorSuppliedValues = {}): string[] {
  const hits = new Set<string>();
  const lower = text.toLowerCase();

  for (const phrase of INVENTED_PHRASES) {
    if (lower.includes(phrase)) hits.add(phrase.replace(/:$/, ""));
  }

  // A config literal value (true/strict/0.4/…) — the tell of a fake knob chip.
  const LIT = "true|false|on|off|strict|loose|enabled|disabled|high|low|auto|none|\\d+(?:\\.\\d+)?";
  const supplied = new Map(Object.entries(suppliedValues).map(([key, values]) => [key.toLowerCase(), values] as const));
  const matchesRecord = (key: string, value: string) => supplied.get(key)?.some(expected => Object.is(expected, recordLiteral(value))) ?? false;
  const allowed = (key: string, value: string) => supplied.has(key)
    ? matchesRecord(key, value) : REAL_KNOB_KEYS.has(key) || REAL_TERMS.has(key);

  // A supplied field is not a key-only exemption. Inspect every occurrence,
  // including quoted JSON keys and values, before the general setting checks.
  const valuePattern = '"(?:\\\\.|[^"\\\\])*"|\'(?:\\\\.|[^\'\\\\])*\'|[^\\s,;!?)}\\]`]+';
  for (const key of supplied.keys()) {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const field = new RegExp("\\b(" + escaped + ")\\b[\"'`]?\\s*[:=]\\s*(" + valuePattern + ")", "gi");
    for (const match of text.matchAll(field)) {
      if (!matchesRecord(key, match[2])) hits.add(`${match[1]}: ${match[2]}`);
    }
  }

  // `some-setting: value` / `some_setting: true` — compound key (has - or _). A
  // real engine/template term like `qwen-edit:` or a real knob is exempt, so we
  // don't nuke a legit reply that names them.
  const knobRe = new RegExp("`?\\b([a-z][a-z0-9]*[_-][a-z0-9_-]+)\\s*[:=]\\s*(" + LIT + ")\\b`?", "gi");
  for (const m of text.matchAll(knobRe)) {
    if (!allowed(m[1].toLowerCase(), m[2])) hits.add(`${m[1]}: ${m[2]}`);
  }
  // camelCase evasion: `faceAnchor: true`, `eyeOrientation: strict` — the anti-
  // invention prompt itself steers a clever model toward no-separator keys.
  const camelRe = new RegExp("`?\\b([a-z]+[A-Z][a-zA-Z]*)\\s*[:=]\\s*(" + LIT + ")\\b`?", "g");
  for (const m of text.matchAll(camelRe)) {
    if (!allowed(m[1].toLowerCase(), m[2])) hits.add(`${m[1]}: ${m[2]}`);
  }

  return [...hits];
}

/** What the complaint is about (for the header) + the real actions for it. */
export interface ComplaintMapping {
  region: string | null;
  issue: string | null;
  actions: RealAction[];
}

interface Rule {
  issue: string;
  region?: string;
  test: RegExp;
  actions: RealAction[];
}

const INSPECT = [A.inspectReceipt, A.inspectDeclaredInputs];

// Complaint classification is descriptive only. Every matched class routes to
// the same fail-closed evidence inspection until a specific remedy is proven.
const RULES: Rule[] = [
  {
    issue: "identity / face",
    region: "eyes",
    test: /\beyes?\b|\beyeball|\bgaze\b|\bpupil/,
    actions: INSPECT,
  },
  {
    issue: "identity / face",
    region: "face",
    // "looks like" only counts as an identity signal when it's "looks like a
    // different/another person" — not "looks like a cartoon" (that's its own rule).
    test: /\bface|facial|\bnose\b|\bjaw\b|\bcheek|\bskin\b|looks?\s+like\s+(a\s+)?(different|another|someone)|doesn'?t\s+look\s+like|different\s+(person|char)|resembl|identity|\bmorph/,
    actions: INSPECT,
  },
  {
    issue: "sharpness / detail",
    test: /\bblur|blurry|\bsoft\b|out of focus|low[- ]?detail|not sharp|\bsharp|\bmushy|\bmuddy|\bgrainy|low[- ]?(quality|res)/,
    actions: INSPECT,
  },
  {
    issue: "cartoon / not photoreal",
    test: /cartoon|\bcgi\b|\bfake\b|plastic|waxy|not\s+real|unreal|render(ed)?\s+look|video\s?game|\banime\b/,
    actions: INSPECT,
  },
  {
    issue: "color / grade",
    test: /\bcolou?r|\bgrade|\btint|\bhue\b|flicker|inconsistent\s+colou?r|washed|saturat|white\s?balance/,
    actions: INSPECT,
  },
  {
    issue: "hands / anatomy",
    region: "hands",
    test: /\bhands?\b|\bfingers?\b|\blimb|\barm\b|\barms\b|\bleg\b|\blegs\b|anatomy|extra\s+(finger|limb)/,
    actions: INSPECT,
  },
  {
    issue: "pose / framing",
    test: /\bpose\b|\bblocking\b|\bposition|\bframing|\bangle\b|\bcrop|too\s+(far|small|wide)/,
    actions: INSPECT,
  },
  {
    issue: "lips / mouth sync",
    test: /\blips?\b|lip[- ]?sync|\bmouth|talking|singing|\bsync\b/,
    actions: INSPECT,
  },
  {
    issue: "on-screen text",
    test: /\btext\b|caption|subtitle|\bwords?\b|\bletters?\b|writing\s+on/,
    actions: INSPECT,
  },
  {
    issue: "cuts / transitions",
    test: /\bcut\b|jump[- ]?cut|transition|teleport|\bhop\b|scene\s?change/,
    actions: INSPECT,
  },
];

/**
 * Deterministic complaint → evidence inspections. This remains useful with no
 * brain while refusing to promote an unmeasured quality recipe into doctrine.
 */
export function mapComplaint(message: string): ComplaintMapping {
  const text = message.toLowerCase();
  const matched = RULES.filter((r) => r.test.test(text));
  if (!matched.length) {
    return { region: null, issue: null, actions: [] };
  }
  const seen = new Set<string>();
  const actions: RealAction[] = [];
  for (const r of matched) {
    for (const a of r.actions) {
      if (!seen.has(a.key)) {
        seen.add(a.key);
        actions.push(a);
      }
    }
  }
  const first = matched[0];
  return { region: first.region ?? null, issue: first.issue, actions };
}

/** Render mapped actions as markdown bullets for a deterministic reply. */
export function renderActions(actions: RealAction[]): string {
  return actions.map((a) => `- **${a.label}**: ${a.how}`).join("\n");
}

/**
 * The fail-closed menu handed to the brain. No quality-changing lever appears
 * here during baseline recovery.
 */
export function capabilityVocabularyText(): string {
  const all = Object.values(A);
  return [
    "ADVISOR-ONLY INSPECTIONS YOU MAY RECOMMEND (never claim you changed, fixed, queued, trained, activated, or rendered anything):",
    ...all.map((a) => `- ${a.label}: ${a.how}`),
    "No quality-changing setting is approved as a general remedy in this baseline.",
  ].join("\n");
}
