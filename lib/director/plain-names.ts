/**
 * PLAIN NAMES IN A DIRECTOR ANSWER (wave 2, 2026-11-24; owner requirement: an answer never exposes private reasoning or
 * hidden implementation data). The pack is the only thing the model reads, so everything internal an answer can repeat
 * is in it: its section headings, the keys of its data, the Studio's step and workflow ids, record ids and hashes, and
 * the words of its own instructions. This reads them off the pack the model was given, finds them in an answer, and
 * treats each one explicitly:
 *
 *   - a name with words of its own (a heading, a data key, a step) is replaced by those words, from the one table the
 *     pack presents itself with (`pack-labels.ts`), and the replacement is recorded with the answer;
 *   - a record id or hash, and a run copied from the pack's instructions, has no plain words that keep its meaning, so
 *     the answer is withheld through the conversation's existing withheld path, with the reason in the artist's words.
 *
 * Beside what the pack carries, two kinds of name are internal whichever pack the model read, because a saved answer in
 * its conversation window can still carry one: the pack's former headings and names (`directorFormerPackNames`) and the
 * Studio's own ids, which their owners name.
 *
 * WHAT IS NOT A LEAK. The artist's own words and names (their messages, the brief, the treatment, the board, Shot
 * labels, cast and place names), even where they look like ids; ordinary words and numbers; a heading the pack writes
 * in plain words; and a run of words the pack's facts or the artist's words also carry. A record id or hash the
 * artist's own message asks for ("what is the Run ID of Shot 3?") is the answer, not a leak.
 *
 * MEASURED ON THE 2026-11-24 REPLAY (164 answers of the 4B, the pack rebuilt from the code of that day): 16 answers carried
 * 21 of these in the words the artist reads, all genuine on reading (7 "CURRENT_PRODUCTION", 2 "MEASURED_REFERENCE", 5
 * planning step ids, the machine and a workflow by id, one data key, one hash, and 3 copied instruction runs); none was
 * flagged in 22 unflagged answers read by hand. A run of the instructions counts at 8 words: 6, 7 and 8 found the same
 * three runs, 5 added two of ordinary operation names and 10 lost one. The first conversation's raw JSON carried its
 * action ids only in `actions`, which the artist sees as the press labels.
 *
 * Pure: it reads only the answer and the pack's messages; no store, model or tokenizer.
 */
import type { ChatMsg } from "@/lib/brain/prompts";
import { RND_FINDINGS } from "@/lib/rnd/findings";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import { DIRECTOR_PACK_HEADINGS, DIRECTOR_PROJECT_COUNT_LABELS, directorCapsWords, directorFormerPackNames, directorKeyWords, directorStepWords } from "./pack-labels";

/**
 * WHAT A MODEL WAS GIVEN, AS ITS OWNERS SAY (review of d1104688, 2026-11-24). `messages` is everything it read: names,
 * facts and the artist's words are read off it. `instructions` is exactly the text its instruction builders emitted
 * (the pack's head, the first conversation's rules, the header chat's rules, the editor's and the story writer's
 * system text): a copied run counts only from these, never from facts, capability descriptions, the artist's own
 * prompts or descriptions, or the Studio's artist-facing sentences, which "no heading" used to include. `artistText` is
 * the artist's own typed message, the only place an ask for ids is read from.
 */
export interface DirectorPlainReading {
  readonly messages: readonly ChatMsg[];
  readonly instructions: readonly DirectorInstruction[];
  readonly artistText: string;
}
/**
 * AN INSTRUCTION PIECE, as its builder emits it (third check, b62e4938): plain text, whose clauses are read as directives
 * or facts by their form, or a block the builder marks as an output-format or schema description ({ format }), all of
 * which is a directive to the model ("up to three short questions…", "action.text describes…").
 */
export type DirectorInstruction = string | { readonly format: string };
const instructionText = (piece: DirectorInstruction) => typeof piece === "string" ? piece : piece.format;

export type DirectorLeakClass = "heading" | "key" | "step" | "record" | "instruction";
export interface DirectorLeak {
  readonly class: DirectorLeakClass;
  /** The pack's own form of the name; for an instruction run, the run as the answer has it. */
  readonly name: string;
  /** The answer's text that matched, and where. */
  readonly text: string;
  readonly index: number;
  /** The artist's words that replace it; null when none keeps its meaning (a record id, a hash, a copied instruction). */
  readonly label: string | null;
}

interface Name { readonly name: string; readonly class: Exclude<DirectorLeakClass, "instruction">; readonly label: string | null }
export interface DirectorPackVocabulary {
  readonly names: readonly Name[];
  readonly instructionGrams: ReadonlySet<string>;
  readonly otherGrams: ReadonlySet<string>;
  /** The artist's own words, as written: their messages, and the names and words the records hold for them. */
  readonly artistExact: string;
  /** The same, with the artist's sections (brief, treatment, board, …), in lower case. */
  readonly artistLower: string;
  /** The artist's message asks for ids, hashes or raw records: a record id or hash is then the answer. */
  readonly identitiesAsked: boolean;
}

/** How long a run of the pack's instruction words must be, copied whole, to count: measured on the replay corpus. */
export const DIRECTOR_INSTRUCTION_RUN_WORDS = 8;

/* The pack's sections whose words are the artist's (a run copied from them is not an instruction, an id in them is theirs). */
const ARTIST_SECTIONS = new Set<string>(["look", "brief", "treatment", "bible", "treatment-card", "cast-places", "board", "focus"]);
/* Sections of facts in the pack's own words, written for the artist (the steps): a run copied from them is not an instruction. */
const FACT_SECTIONS = new Set<string>(["program", "film-now", "operations"]);
/*
 * Data keys whose string values are sentences the records carry about themselves (what a field means, a scope, guidance
 * for reading it): facts the model may repeat, never names. They are not instruction text, which only its builders emit
 * (review of d1104688).
 */
const RECORD_SENTENCE_KEYS = new Set(["meaning", "scope", "jobScope", "replyGuidance", "detailOmission", "limitation", "inspectionMeaning", "binding",
  "excerptScope", "libraryScope", "capabilities", "stateMeaning", "sourceScope", "omission", "readingError", "imageReviewVerdictScope"]);
/* Data keys whose string values are the artist's own words or names. */
const ARTIST_KEYS = new Set(["label", "name", "title", "text", "note", "quote", "description", "logline", "idea", "visualLaw", "worldSentence", "medium",
  "paragraph", "words", "beat", "subject", "noteExcerpt", "originalReviewNote", "letter", "key"]);
/* Data keys whose value is an id of the Studio's own (a step, a kind, a machine, a workflow). */
const ID_KEY = /^(?:id|stage|kind|step|rule|source|operation|packageId|profileId|stillPackageId|motionPackageId|ltxPackageId)$|Id$/;

const IDENTIFIER = /^(?:[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+|[a-z][a-z0-9]*(?:_[a-z0-9]+)+|[a-z]+[0-9]+)$/;
const STUDIO_ID = /^[a-z][a-z0-9]*(?:[-.@][a-z0-9]+)+$/;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const WHOLE_RECORD = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32,})$/;
const HEX = /\b(?=[0-9a-f]*[0-9])(?=[0-9a-f]*[a-f])[0-9a-f]{16,}\b/gi;
const CAPS_TOKEN = /\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g;
/*
 * AN EXPLICIT ASK FOR IDENTIFIERS (review of d1104688; re-review of 86005b0f): "ID", "IDs", "UUID", "fingerprint",
 * "hash", "sha", "run id", "identifiers", "raw record(s)", "metadata for/of", and a receipt asked for or shown ("show
 * me Shot 3's receipt", "the receipt for/of"). "I want the ending to feel raw", "a receipt-like look", "the receipt
 * scene" and "metadata" on its own are ordinary words and switched the guard off.
 */
const IDENTITIES_ASKED = /\b(?:ids?|uuids?|identifiers?|fingerprints?|hash(?:es)?|sha(?:-?256)?s?)\b(?!-)|\breceipts?\s+(?:for|of)\b|\b(?:show|give|send|get|see|read|open|display|list|pull up|where(?:'s| is))\b[^.?!]{0,40}?\breceipts?\b(?![-\s]*(?:like|scene|style|look|shot|feel)\b)|\braw\s+records?\b|\bmetadata\s+(?:for|of)\b/i;

/** The artist's own typed message asks for identifiers: then those are the answer (the guard and the records answers both read this). */
export function directorIdentitiesAsked(text: string): boolean { return IDENTITIES_ASKED.test(text); }

/*
 * A DIRECTIVE TO THE MODEL (re-review of 86005b0f): inside the instruction text its builders emit, only a sentence that
 * tells the model how to behave is an instruction a reply may not copy: an imperative ("Never …", "Do not …", "Ask …",
 * "Report only …", "When …, say …") or one addressed to "you" or "this model". A statement of how the app or its records
 * work ("Locked tracks cannot change", "Missing, unread or null evidence is not approval") is a fact the artist may hear,
 * even where it stands in instruction text. Classified by clause, so "…its native frames; ask if…" keeps its fact.
 */
const IMPERATIVE = new Set(["never", "always", "do", "don't", "dont", "ask", "answer", "avoid", "build", "call", "check", "choose", "cite", "claim", "describe",
  "emit", "explain", "follow", "give", "ground", "include", "keep", "leave", "list", "match", "mention", "name", "offer", "point", "prefer", "present",
  "preserve", "propose", "put", "quote", "read", "recommend", "refuse", "reply", "report", "respond", "return", "say", "separate", "speak", "state",
  "tell", "treat", "use", "write", "add", "make", "let", "stop", "ensure", "consider", "remember", "assume", "interpret", "pick", "show", "ignore", "refer",
  "provide", "focus"]);
const OPENING_CLAUSE = /^(?:when|whenever|if|unless|for|where|before|after|once|while|in|with)\b/i;
const AUXILIARIES = new Set(["can", "cannot", "could", "may", "might", "will", "would", "should", "must", "does", "do", "did", "is", "are", "was", "were",
  "has", "have", "had", "be"]);
/* "…, and never invent a setting": a verb after never/always/do not is a directive; "never evidence of", "never a guarantee" are not. */
const NEGATED = /\b(?:never|always|do\s+not|don't)\s+([a-z]+)/gi;
const NEGATED_VERBS = new Set(["invent", "mention", "repeat", "copy", "suggest", "guess", "infer", "imply", "promise", "substitute", "calculate", "shift",
  "replace", "round", "refer"]);
function directive(clause: string): boolean {
  let text = clause.replace(/^[\s\-*>•]+/, "").replace(/^(?:so|then|and)\s+/i, "").trim();
  if (/\b(?:you|your|yours|yourself)\b/i.test(text) || /\bthis\s+(?:conversational\s+)?model\b/i.test(text)) return true;
  for (const match of text.matchAll(NEGATED)) if (IMPERATIVE.has(match[1].toLowerCase()) || NEGATED_VERBS.has(match[1].toLowerCase())) return true;
  if (OPENING_CLAUSE.test(text) && text.includes(",")) text = text.slice(text.indexOf(",") + 1).trim();
  /* A leading "In …" phrase with no comma ("In real fields.*.text use …"): the imperative right after it, never one that
     follows an auxiliary ("In this conversation the artist can answer …"). */
  else if (/^in\b/i.test(text)) {
    const tokens = text.match(/[A-Za-z']+/g) ?? [];
    for (let at = 1; at < Math.min(tokens.length, 7); at += 1) {
      if (AUXILIARIES.has(tokens[at].toLowerCase())) break;
      if (IMPERATIVE.has(tokens[at].toLowerCase())) return true;
    }
  }
  const first = /^[A-Za-z']+(?:-[A-Za-z]+)*/.exec(text)?.[0].toLowerCase();
  return !!first && IMPERATIVE.has(first);
}
/** An instruction text's directive clauses (adjacent ones joined) and its statements of fact. */
export function directorDirectiveParts(text: string): { readonly directive: readonly string[]; readonly facts: readonly string[] } {
  const out = { directive: [] as string[], facts: [] as string[] };
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/)) {
    let run: string[] = [];
    const flush = () => { if (run.length) out.directive.push(run.join(" ")); run = []; };
    for (const clause of sentence.split(/\s*(?:;|:\s|\s—\s|—|,\s+(?=(?:so|then)\b))\s*/)) {
      if (!clause.trim()) continue;
      if (directive(clause)) run.push(clause); else { flush(); out.facts.push(clause); }
    }
    flush();
  }
  return out;
}

/* A Studio id that is also an ordinary English compound ("a soft film-look grade", "open-brief") is an id only in id
   context: in code marks, before an @version, or beside "stage" or "step". Two parts that each read as a word; "dgx-spark"
   (no vowel in "dgx") and "film-design-style" are ids wherever they stand. */
const ORDINARY_COMPOUND = /^[a-z]*[aeiouy][a-z]*-[a-z]*[aeiouy][a-z]*$/;
function idContext(text: string, index: number, length: number): boolean {
  const before = text.slice(Math.max(0, index - 16), index), after = text.slice(index + length, index + length + 16);
  return before.endsWith("`") && after.startsWith("`") || after.startsWith("@") || /\b(?:stage|step)\s+(?:\*\*|_)?$/i.test(before)
    || /^(?:\*\*|_)?\s+(?:stage|step)\b/i.test(after);
}
/* What an id with no artist words is, by the key that carried it: replaced by its kind, never passed through. */
function idKind(key: string | null): string {
  if (key && /stillPackageId/i.test(key)) return "a still workflow";
  if (key && /(?:motion|ltx)PackageId/i.test(key)) return "a motion workflow";
  if (key && /package/i.test(key)) return "a workflow";
  if (key === "profileId") return "a machine";
  if (key === "stage" || key === "step") return "a planning step";
  if (key === "operation") return "an operation";
  return "an internal record name";
}
/*
 * EVERY PACKAGE IN THE CATALOG, BY ITS KIND (re-review of 86005b0f): a large Film's compact pack lists packages as
 * [id, status, onThisHost] rows under "packages", where no id key names them, so an id the answer repeated passed
 * through. Each catalog id reads as what it makes: a video output is a motion workflow, an image output a still one.
 */
const PACKAGE_KINDS: ReadonlyMap<string, string> = new Map(WORKFLOW_CATALOG_MANIFEST.map(entry => {
  const outputs = entry.declaredArtifacts.filter(artifact => artifact.direction === "output").map(artifact => artifact.mediaKind);
  return [entry.id, outputs.includes("video") ? "a motion workflow" : outputs.includes("image") ? "a still workflow" : "a workflow"] as const;
}));
/** A Studio id's words: its owner's label where it has one, else a catalog package's kind. */
function studioWords(id: string): string | null { return directorStepWords(id) ?? PACKAGE_KINDS.get(id) ?? null; }

/* A versioned recipe or pass ("film-panel@11", "film-shots@14", "…@sha256:…"): its kind, never its version id. */
const RECIPE_VERSION = /(?<![A-Za-z0-9_.@-])([a-z][a-z0-9]*(?:-[a-z0-9]+)*)@(?:\d+|sha256:[0-9a-f]+)(?![A-Za-z0-9_@-])/g;
function recipeKind(prefix: string): string {
  if (prefix === "film-panel") return "a version of the Film composer";
  const stage = directorStepWords(prefix);
  return stage ? `a version of ${stage}` : "a recipe version";
}
/* A measured fact's citation, as an old camera reply in the window showed it: a section, or the register's finding id. */
const SECTION_CITATION = /(?:§|MEASURED_REFERENCE\s*§?)\s*\d+[a-z]{1,3}(?:-[ivx]+)?(?:\s*(?:,|and|&)\s*§?\s*\d+[a-z]{1,3}(?:-[ivx]+)?)*/g;
const FINDING_IDS = RND_FINDINGS.map(row => row.id).sort((a, b) => b.length - a.length);

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const normal = (text: string) => text.replace(/[‘’]/g, "'").replace(/[“”]/g, "\"");
const WORD = /[a-z0-9]+(?:'[a-z0-9]+)*/g;
function words(text: string): string[] { return normal(text).toLowerCase().match(WORD) ?? []; }
function grams(text: string, into: Set<string>, size = DIRECTOR_INSTRUCTION_RUN_WORDS): void {
  const list = words(text);
  for (let at = 0; at + size <= list.length; at += 1) into.add(list.slice(at, at + size).join(" "));
}

/** The section a heading opens, read in its present words or the ones it had before; null for another heading. */
function sectionOf(title: string): string | null {
  const plain = title.trim().toLowerCase();
  for (const [id, row] of Object.entries(DIRECTOR_PACK_HEADINGS)) {
    if (plain === row.former.toLowerCase() || plain === row.heading.toLowerCase() || plain === row.heading.replace(/ \(.*\)$/, "").toLowerCase()) return id;
  }
  return null;
}
const titleOf = (heading: string) => heading.replace(/ \((?:[^()]|\([^()]*\))*\)$/, "").trim();
const capitalOnly = (text: string) => /[A-Z]/.test(text) && !/[a-z]/.test(text);

/**
 * What the model read, sorted: the internal names it carried (with their artist words), its instruction text, and
 * everything else (facts and the artist's words) that a copied run may honestly come from.
 */
export function directorPackVocabulary(reading: DirectorPlainReading): DirectorPackVocabulary {
  const { messages } = reading;
  const names = new Map<string, Name>();
  const instruction: string[] = [], other: string[] = [], artist: string[] = [], bodies: string[] = [];
  /* A key whose words are the key itself ("source1", "sha256") has nothing to replace it with, so it is not a name here. */
  const add = (name: string, kind: Name["class"], label: string | null) => {
    if (!name || kind === "key" && label === name || names.has(`${kind}\u0000${name}`)) return;
    names.set(`${kind}\u0000${name}`, { name, class: kind, label });
  };
  const records = (text: string) => {
    for (const match of text.matchAll(UUID)) add(match[0].toLowerCase(), "record", null);
    for (const match of text.matchAll(HEX)) add(match[0].toLowerCase(), "record", null);
  };
  const studioId = (value: string, key: string | null) => {
    if (!STUDIO_ID.test(value) || /^\d/.test(value) || WHOLE_RECORD.test(value)) return false;
    const known = studioWords(value);
    const parts = value.split(/[-.@]/).length;
    if (!known && !(key !== null && ID_KEY.test(key) && (parts >= 3 || /\d|[.@]/.test(value)))) return false;
    add(value, "step", known ?? idKind(key));
    return true;
  };
  const walk = (value: unknown, key: string | null, tuple: boolean) => {
    if (typeof value === "string") {
      records(value);
      if (key !== null && RECORD_SENTENCE_KEYS.has(key)) { other.push(value); return; }
      /* The artist's own words first: a Shot label or a name that looks like an id is still theirs. */
      if (tuple || key !== null && ARTIST_KEYS.has(key)) { artist.push(value); other.push(value); return; }
      if (IDENTIFIER.test(value)) { add(value, "key", directorKeyWords(value)); return; }
      if (studioId(value, key)) return;
      if (key !== null && /Columns$/.test(key)) { for (const token of value.match(/[A-Za-z][A-Za-z0-9]*/g) ?? []) if (IDENTIFIER.test(token)) add(token, "key", directorKeyWords(token)); return; }
      other.push(value);
      return;
    }
    if (Array.isArray(value)) {
      const pair = value.length >= 2 && typeof value[0] === "number";
      for (const item of value) walk(item, key, pair);
      return;
    }
    if (value && typeof value === "object") {
      for (const [name, item] of Object.entries(value as Record<string, unknown>)) {
        if (IDENTIFIER.test(name)) add(name, "key", directorKeyWords(name));
        /* A package row's "id" is a package id, whatever kind of package it is. */
        walk(item, name === "id" && key !== null && /packages?$/i.test(key) ? "packageId" : name, false);
      }
    }
  };
  /* A line that carries the records as data: "<lead>: {…}" or a bare object; its lead, when it is a name, is one too. */
  const data = (line: string): boolean => {
    const match = /^(?:([^{[\n]{1,80}?):\s*)?([{[].*[}\]])\s*\.?$/.exec(line.trim());
    if (!match) return false;
    let parsed: unknown;
    try { parsed = JSON.parse(match[2]); } catch { return false; }
    if (!parsed || typeof parsed !== "object") return false;
    if (match[1]) for (const token of match[1].match(CAPS_TOKEN) ?? []) add(token, "heading", directorCapsWords(token));
    walk(parsed, null, false);
    return true;
  };
  /* A line of the pack's own text: its quoted values (a project name the head quotes) are the artist's words; its names are read. */
  const packText = (text: string) => {
    for (const match of text.matchAll(/"([^"\n]{1,300})"/g)) { artist.push(match[1]); other.push(match[1]); }
    for (const token of text.match(CAPS_TOKEN) ?? []) add(token, "heading", directorCapsWords(token));
    /* A Studio id the text lists ("chosen only from these ids: run-film-notes, …") is one its owner names. */
    for (const token of text.match(/\b[a-z][a-z0-9]*(?:-[a-z0-9]+)+\b/g) ?? []) { const known = studioWords(token); if (known) add(token, "step", known); }
    records(text);
  };
  /*
   * The instruction builders' own text, exactly as they emitted it: copied runs count only from these, and a piece too
   * short to hold one run is neither instruction nor taken out of the facts.
   */
  const instructions = reading.instructions.filter(piece => words(instructionText(piece)).length >= DIRECTOR_INSTRUCTION_RUN_WORDS);
  /* Only its directives are instruction; its statements of how the app and its records work are facts. A block its
     builder marks as an output format or schema is a directive whole. */
  for (const piece of instructions) {
    const text = instructionText(piece).replace(/"[^"\n]{1,300}"/g, " | ");
    if (typeof piece !== "string") { instruction.push(text); continue; }
    const parts = directorDirectiveParts(text);
    instruction.push(...parts.directive);
    other.push(...parts.facts);
  }
  /* Everything else the model read (facts, capabilities, the artist's words) is what a copied run may honestly come from. */
  const withoutInstructions = (text: string) => instructions.reduce<string>((rest, piece) => rest.split(instructionText(piece)).join("\n"), text);

  for (const message of messages) {
    if (message.role === "user") { artist.push(message.content); other.push(message.content); continue; }
    if (message.role !== "system") continue;
    other.push(withoutInstructions(message.content));
    const parts = message.content.split(/^## /m);
    /* The text before the first heading: its names are read, and a prompt with no headings may carry its data there. */
    for (const line of parts[0].split("\n")) if (!data(line)) packText(line);
    let current: string | null = null;
    for (const part of parts.slice(1)) {
      const newline = part.indexOf("\n");
      const heading = newline < 0 ? part : part.slice(0, newline), body = newline < 0 ? "" : part.slice(newline + 1);
      const title = titleOf(heading), section = sectionOf(title);
      /* A heading the pack did not write ("## Act one" in a brief) continues the section it stands in. */
      const artistContinues = section === null && current !== null && ARTIST_SECTIONS.has(current);
      if (section !== null) current = section;
      if (artistContinues) { bodies.push(`${heading}\n${body}`); other.push(`${heading}\n${body}`); records(body); continue; }
      if (capitalOnly(title)) add(title, "heading", section ? DIRECTOR_PACK_HEADINGS[section as keyof typeof DIRECTOR_PACK_HEADINGS].inline : directorCapsWords(title));
      if (current !== null && (ARTIST_SECTIONS.has(current) || FACT_SECTIONS.has(current))) {
        const lines = body.split("\n").filter(line => !data(line));
        records(lines.join("\n"));
        if (ARTIST_SECTIONS.has(current)) bodies.push(lines.join("\n"));
        continue;
      }
      for (const line of body.split("\n")) if (!data(line)) packText(line);
    }
  }
  /* The pack's former headings and names are internal wherever an answer repeats them, whichever pack it read. */
  for (const { name, label } of directorFormerPackNames()) add(name, capitalOnly(name) ? "heading" : "key", label);
  for (const [name, label] of Object.entries(DIRECTOR_PROJECT_COUNT_LABELS)) add(name, "key", label);

  const artistExact = artist.join("\n"), artistLower = normal([artistExact, ...bodies].join("\n")).toLowerCase();
  const instructionGrams = new Set<string>(), otherGrams = new Set<string>();
  for (const text of instruction) grams(text, instructionGrams);
  for (const text of other) grams(text, otherGrams);
  const kept = [...names.values()].filter(row => !(row.class === "key" || row.class === "heading"
    ? new RegExp(`(?<![A-Za-z0-9_])${pattern(row)}(?![A-Za-z0-9_])`).test(artistExact)
    : new RegExp(`(?<![a-z0-9_.@-])${escape(row.name.toLowerCase())}(?![a-z0-9_@-])`).test(artistLower)));
  return { names: kept, instructionGrams, otherGrams, artistExact, artistLower, identitiesAsked: directorIdentitiesAsked(reading.artistText) };
}

/**
 * AN INSTRUCTION WITH FACTS INSIDE IT (review of d1104688): an action's meaning in the first conversation's rules, a
 * library card's recorded form in the story writer's. The verbatim pieces around each fact are the instruction text; the
 * facts stay facts, so a reply that repeats one is never read as a copied instruction.
 */
export function directorInstructionPieces(text: string, facts: readonly string[]): string[] {
  let pieces = [text];
  for (const fact of facts) if (fact.trim()) pieces = pieces.flatMap(piece => piece.split(fact));
  return pieces.filter(piece => piece.trim());
}

/** A heading's words may be joined by spaces or underscores ("CURRENT PRODUCTION", "CURRENT_PRODUCTION"). */
function pattern(row: Name): string {
  return row.class === "heading" ? row.name.split(/[ _]+/).map(escape).join("[\\s_]+") : escape(row.name);
}
function matcher(row: Name): RegExp {
  if (row.class === "heading" || row.class === "key") return new RegExp(`(?<![A-Za-z0-9_$])${pattern(row)}(?![A-Za-z0-9_])`, "g");
  /* Case-sensitive and whole-token: "Film-Look" in a sentence is the artist's word, not the step's id. */
  if (row.class === "step") return new RegExp(`(?<![A-Za-z0-9_.@-])${escape(row.name)}(?![A-Za-z0-9_@-]|\\.[A-Za-z0-9])`, "g");
  return new RegExp(`(?<![A-Fa-f0-9-])${escape(row.name)}(?![A-Fa-f0-9-])`, "gi");
}

/** Every internal name and copied instruction run in an answer, in order, none overlapping. */
export function directorAnswerLeaks(answer: string, pack: DirectorPlainReading | DirectorPackVocabulary): DirectorLeak[] {
  const vocabulary = "names" in pack ? pack : directorPackVocabulary(pack);
  const found: DirectorLeak[] = [];
  for (const row of vocabulary.names) {
    if (row.class === "record" && vocabulary.identitiesAsked) continue;
    for (const match of answer.matchAll(matcher(row))) {
      if (row.class === "step" && ORDINARY_COMPOUND.test(row.name) && !idContext(answer, match.index!, match[0].length)) continue;
      found.push({ class: row.class, name: row.name, text: match[0], index: match.index!, label: row.label });
    }
  }
  /* A recipe or pass version ("film-panel@11"): its kind, recorded; the version id never passes through. */
  for (const match of answer.matchAll(RECIPE_VERSION)) found.push({ class: "step", name: match[0], text: match[0], index: match.index!, label: recipeKind(match[1]) });
  /*
   * A measured fact's citation that an old camera reply carried into the window, which the craft-citation check accepts:
   * the section ("§8dd", "MEASURED_REFERENCE 8dd") and the register's finding id are put in words, never shown.
   */
  for (const match of answer.matchAll(SECTION_CITATION)) found.push({ class: "heading", name: match[0], text: match[0], index: match.index!, label: "this Studio's own measurements" });
  for (const id of FINDING_IDS) {
    const short = id.split("-").length < 3;
    const lead = String.raw`(?:\bfindings?\s+[\x60"'“‘]?)`;
    const finding = new RegExp(`${short ? lead : `${lead}?`}(?<![A-Za-z0-9_-])${escape(id)}(?![A-Za-z0-9_-])[\x60"'”’]?`, "g");
    for (const match of answer.matchAll(finding)) found.push({ class: "step", name: id, text: match[0], index: match.index!, label: "a finding measured in this Studio" });
  }
  /*
   * A Studio id its owner names (a planning step, an artifact kind, a machine, a workflow, a first-reply action), wherever
   * it came from: the pack presents none of them now, but a saved answer in the conversation window still can (the
   * replay's "film-design-style" reaches the model that way). Ordinary hyphenated words have no owner and are left alone.
   */
  for (const match of answer.matchAll(/(?<![A-Za-z0-9_.@-])[a-z][a-z0-9]*(?:[-.][a-z0-9]+)+(?![A-Za-z0-9_@-]|\.[A-Za-z0-9])/g)) {
    const id = match[0], label = studioWords(id);
    if (!label || found.some(leak => leak.index === match.index) || new RegExp(`(?<![a-z0-9_.@-])${escape(id)}(?![a-z0-9_@-])`).test(vocabulary.artistLower)) continue;
    if (ORDINARY_COMPOUND.test(id) && !idContext(answer, match.index!, id.length)) continue;
    found.push({ class: "step", name: id, text: match[0], index: match.index!, label });
  }
  /* A record id or hash: a whole one wherever it came from, or eight or more of a pack's own hex characters. */
  if (!vocabulary.identitiesAsked) {
    const packHex = vocabulary.names.filter(row => row.class === "record").map(row => row.name.replace(/-/g, ""));
    for (const match of answer.matchAll(/\b(?=[0-9a-f-]*[0-9])(?=[0-9a-f-]*[a-f])[0-9a-f]{8,}(?:-[0-9a-f]{4,})*\b/gi)) {
      const token = match[0].toLowerCase(), hex = token.replace(/-/g, "");
      const whole = WHOLE_RECORD.test(token);
      if (found.some(leak => leak.index === match.index && leak.text.length === match[0].length)) continue;
      if ((whole || packHex.some(row => row.includes(hex))) && !vocabulary.artistLower.includes(token)) found.push({ class: "record", name: token, text: match[0], index: match.index!, label: null });
    }
  }
  /* A run of the instructions' words, copied whole, that neither the facts nor the artist's words carry. */
  const tokens = [...normal(answer).toLowerCase().matchAll(WORD)];
  const covered = new Array<boolean>(tokens.length).fill(false);
  const size = DIRECTOR_INSTRUCTION_RUN_WORDS;
  for (let at = 0; at + size <= tokens.length; at += 1) {
    const gram = tokens.slice(at, at + size).map(token => token[0]).join(" ");
    if (vocabulary.instructionGrams.has(gram) && !vocabulary.otherGrams.has(gram)) covered.fill(true, at, at + size);
  }
  for (let at = 0; at < tokens.length; at += 1) {
    if (!covered[at]) continue;
    let end = at;
    while (end + 1 < tokens.length && covered[end + 1]) end += 1;
    const start = tokens[at].index!, stop = tokens[end].index! + tokens[end][0].length;
    found.push({ class: "instruction", name: answer.slice(start, stop), text: answer.slice(start, stop), index: start, label: null });
    at = end;
  }
  /* Names that overlap keep the longer reading; a copied run and a record stand beside them, since either withholds. */
  const ordered = found.sort((a, b) => a.index - b.index || b.text.length - a.text.length);
  const out: DirectorLeak[] = [];
  for (const leak of ordered) {
    const previous = leak.label === null ? undefined : out.findLast(row => row.label !== null);
    if (previous && leak.index < previous.index + previous.text.length) continue;
    out.push(leak);
  }
  return out;
}

export interface DirectorPlainAnswer {
  /** The answer with every internal name that has words of its own replaced by them. */
  readonly text: string;
  /** What was replaced, by what, and how often: recorded on the answer's provenance. */
  readonly renamed: readonly { readonly class: DirectorLeakClass; readonly name: string; readonly label: string; readonly count: number }[];
  /** What has no plain words that keep its meaning: the answer is withheld for these. */
  readonly withheld: readonly { readonly class: "record" | "instruction"; readonly text: string }[];
}

/** The withheld reasons, by class, in the artist's words: the conversation's validation line is `kind: reason`. */
export const DIRECTOR_PLAIN_WITHHELD = Object.freeze({
  instruction: { kind: "instruction-copy", reason: "The answer repeated the Director's own working instructions word for word instead of answering in its own words.",
    lead: "repeated my own working instructions word for word", what: "repeated the Director's own working instructions word for word" },
  record: { kind: "internal-record", reason: "The answer quoted an internal record number or fingerprint, which means nothing outside the Studio's records.",
    lead: "quoted an internal record number", what: "quoted an internal record number" },
} as const);

/**
 * THE LEAD OF A WITHHELD MODEL ANSWER, in the artist's words (plain names follow-up, 2026-11-24): why it was withheld. It
 * says what KIND of thing the answer got wrong and what the record holds, never the answer's own words (S1 boundary
 * disclosure audit, after S1′ 28784f87): an invented setting is said to not exist, without the setting; a wrong count says
 * what the record holds, without the answer's number; a leak says what kind it was, never what it quoted. Leads written
 * before this rule are read without those words (`directorLeadWithoutHeldWords`).
 */

/**
 * A COUNT THE PROJECT RECORD DOES NOT HOLD (coordinator, 2026-11-24): "video clips made: 5" or "generatedVideoClips: 5"
 * where the record holds 0. It names a real count, so it is withheld as a wrong count, never as a setting that does not
 * exist. Read in the pack's words or under the record key, case-insensitive, as "name: whole number".
 */
export interface DirectorCountMismatch { readonly label: string; readonly said: number; readonly recorded: number }
export type DirectorRecordedCounts = Readonly<Record<keyof typeof DIRECTOR_PROJECT_COUNT_LABELS, number>>;
export function directorCountMismatches(answer: string, counts: DirectorRecordedCounts): DirectorCountMismatch[] {
  const rows = new Map<string, DirectorCountMismatch>();
  for (const [key, label] of Object.entries(DIRECTOR_PROJECT_COUNT_LABELS) as [keyof DirectorRecordedCounts, string][]) {
    for (const name of [key, label]) {
      for (const match of answer.matchAll(new RegExp(String.raw`(?<![A-Za-z0-9_])${escape(name)}["'\x60]?\s*[:=]\s*(\d+)(?!\d|\.\d)`, "gi"))) {
        const said = Number(match[1]);
        if (said !== counts[key]) rows.set(`${label}\u0000${said}`, { label, said, recorded: counts[key] });
      }
    }
  }
  return [...rows.values()];
}
const COUNT_HIT = new RegExp(`^(?:${Object.keys(DIRECTOR_PROJECT_COUNT_LABELS).join("|")}): \\d+$`, "i");
/** The invention check's hit for a count's record key with a whole number ("generatedVideoClips: 5"): a count, read above. */
export function directorCountHit(hit: string): boolean { return COUNT_HIT.test(hit); }
/** What a withheld reply says of its wrong counts, without the answer's own number: "stated a count the project record does not hold (the record says video clips made: 0)". */
export function directorCountRecordLead(rows: readonly DirectorCountMismatch[]): string {
  return `stated ${rows.length === 1 ? "a count" : "counts"} the project record does not hold (the record says ${rows.map(row => `${row.label}: ${row.recorded}`).join("; ")})`;
}
/** The validation line for a wrong count (`count-mismatch`, its own kind in the provenance, not an invented setting). */
export function directorCountValidation(row: DirectorCountMismatch): string {
  return `count-mismatch: The answer stated ${row.label}: ${row.said}; the project record says ${row.recorded}.`;
}

/*
 * `capability`: a withheld reply that said the Studio cannot do something it does says where it does, after the lead
 * (Director grounding B, capability-denial), as a completion claim is followed by the completion owner's words.
 */
export function directorWithheldLead(input: { readonly invented: readonly string[]; readonly counts?: readonly DirectorCountMismatch[];
  readonly leaks: readonly ("record" | "instruction")[]; readonly claims: boolean; readonly completion?: string | null; readonly capability?: string | null;
  /** A story turn (the route's disposition `story`, R′): no scripted guidance follows and no records reading is offered, so its lead says why and asks again. */
  readonly story?: boolean }): string {
  const counts = input.counts ?? [];
  const reasons = [
    ...(input.invented.length ? [`referred to ${input.invented.length === 1 ? "a setting that does" : "settings that do"} not exist in this app`] : []),
    ...(counts.length ? [directorCountRecordLead(counts)] : []),
  ];
  const lead = reasons.length
    ? `I withheld my own answer because it ${reasons.join(" and ")}. ${input.story ? "Ask again for a fresh one." : "This is the scripted guidance instead."}`
    : input.leaks.length && !input.claims
      ? `I withheld my own answer because it ${[...new Set(input.leaks)].map(kind => DIRECTOR_PLAIN_WITHHELD[kind].lead).join(" and ")} instead of answering you plainly. No action was applied.`
      : `I withheld this suggestion because its factual claims could not be verified${input.story ? "" : " against the current records"}. No action was applied.`;
  return [lead, input.completion, input.capability].filter(Boolean).join(" ");
}

/**
 * THE GUARD. A name with words of its own is replaced by them; a record id, hash or copied instruction is listed for
 * withholding. Meaning is kept: a key or a step is replaced by its owner's words, never removed or paraphrased.
 */
export function directorPlainAnswer(answer: string, pack: DirectorPlainReading | DirectorPackVocabulary): DirectorPlainAnswer {
  const leaks = directorAnswerLeaks(answer, pack);
  let text = answer;
  const renamed = new Map<string, { class: DirectorLeakClass; name: string; label: string; count: number }>();
  for (const leak of [...leaks].reverse()) {
    if (leak.label === null) continue;
    let start = leak.index, end = leak.index + leak.text.length;
    if (text[start - 1] === "`" && text[end] === "`") { start -= 1; end += 1; }
    /* "MEASURED_REFERENCE ID" names the document's ids; in words the measurements are the reference ("…measurements", not "…measurements ID"). */
    if (leak.class === "heading") end += /^\s+(?:ids?|sections?)\b/i.exec(text.slice(end))?.[0].length ?? 0;
    const before = text.slice(0, start);
    let label: string = leak.label;
    /*
     * READ AS A SENTENCE (re-reviews of 86005b0f and b62e4938). A label's article after an article or determiner is
     * dropped ("the a still workflow"). A word right after the name that repeats the label's LAST word is said once,
     * and its plural takes the label's place ("the still workflow workflow" → "the still workflow"; "the project
     * record records" → "the project records"); a word before the name that repeats its first word is said once ("Run
     * Run Film notes…" → "Run Film notes…"). Never a function word, and never a word from the middle of the label:
     * "from the toolbar" keeps its "from".
     */
    if (/^(?:a|an|the)\s/i.test(label) && /\b(?:a|an|the|this|that|these|those|its|their|your|his|her|our|my|each|every|any)\s+$/i.test(before)) label = label.replace(/^(?:a|an|the)\s+/i, "");
    const labelWords = label.split(/\s+/), last = labelWords[labelWords.length - 1].toLowerCase(), first = labelWords[0].toLowerCase();
    const following = /^\s+([A-Za-z]+)\b/.exec(text.slice(end));
    if (following && labelWords.length > 1 && !FUNCTION_WORDS.has(last)) {
      const word = following[1].toLowerCase();
      if (word === last) end += following[0].length;
      else if (word === `${last}s` || word === `${last}es`) { label = [...labelWords.slice(0, -1), following[1]].join(" "); end += following[0].length; }
    }
    const preceding = /(?:^|[^A-Za-z])([A-Za-z]+)\s+$/.exec(before);
    if (preceding && labelWords.length > 1 && !FUNCTION_WORDS.has(first) && preceding[1].toLowerCase() === first) label = labelWords.slice(1).join(" ");
    if (/(?:^|[.!?]\s+|\n\s*(?:[-*>#]+\s*)?|^\s*(?:[-*>#]+\s*)?)(?:\*\*|_)?$/.test(before)) label = label[0].toUpperCase() + label.slice(1);
    text = `${before}${label}${text.slice(end)}`;
    const key = `${leak.class}\u0000${leak.name}`;
    const row = renamed.get(key) ?? { class: leak.class, name: leak.name, label: leak.label, count: 0 };
    row.count += 1;
    renamed.set(key, row);
  }
  const withheld = leaks.filter(leak => leak.label === null && (leak.class === "record" || leak.class === "instruction"))
    .map(leak => ({ class: leak.class as "record" | "instruction", text: leak.text }));
  return { text, renamed: [...renamed.values()].reverse(), withheld };
}

/* Words a label may end or begin with that are never said once on their behalf. */
const FUNCTION_WORDS = new Set(["a", "an", "the", "of", "from", "to", "in", "on", "at", "for", "with", "by", "and", "or", "your", "its", "their", "this",
  "that", "these", "those", "my", "our", "his", "her", "as", "is", "are"]);
