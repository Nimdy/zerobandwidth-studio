"use client";

import { useRef, useState } from "react";
import { parseShotInvention, parseShotRepair } from "@/lib/lab/lab-shot-invention";
import {
  STILL_RULE_WORDS,
  parseStillLook,
  rollStillSparks,
  stillInventionInput,
  stillKind,
  stillPromptProblems,
  stillRepairInput,
  stillWordsHavePerson,
  type StillCheckContext,
  type StillKind,
  type StillLook,
  type StillPromptProblem,
  type StillSpark,
} from "@/lib/lab/lab-still-invention";
import { LAB_TEXT_ENGINE_LABELS, labPromptPreset, type LabTextEngine } from "@/lib/lab/prompt-presets";
import { HelpTip, Notice } from "@/components/ui/workbench";

/**
 * ✦ SUGGEST ON THE IMAGE TAB (owner, 2026-11-15): "real suggestion not [filler] the AI suggestion should think about
 * it". Text → Video's Surprise me is the model (components/rnd/lab/surprise-shot.tsx); what differs is said here.
 *
 * It reads the form: how many pictures are in, in order (none: a new picture; one: a change to image 1; two or three:
 * image 2's and image 3's subjects brought into image 1, in the house form). It LOOKS at each picture first with the
 * CPU vision model (preset look-at-picture, once per picture per page: "Another" reuses what it saw), so a suggested
 * placement names a floor or a thing that is in image 1. Then the page rolls the sparks, asks invent-still (or
 * improve-still, when the box already holds the artist's words: their idea, sharpened, never replaced), checks the
 * PROMPT against the measured rules, and sends only what failed to repair-still, once, keeping the fix only when it
 * leaves fewer problems.
 *
 * UNLIKE Surprise me, the suggestion does NOT go into the box by itself. It is shown with what it was built from, what
 * the vision model saw, the ideas it weighed and what the checks still say, and it reaches the box only when the
 * artist presses "Use these words"; "Put my words back" restores what the box held before the first Use. Every call
 * is an ordinary Lab text run (POST /api/lab/prompt, recorded with its instruction SHA in lab_text_runs): no GPU job,
 * nothing bound, and Render still sends exactly the box.
 *
 * WHICH BRAIN: the 35B planner while it is loaded, otherwise the 4B, named on the page, with the same guarded "Load
 * the 35B planner" as Surprise me (POST /api/system/service refuses while anything renders or is queued).
 */

interface LabTextRun {
  readonly textRunId: string;
  readonly status: string;
  readonly output: string | null;
  readonly model: string | null;
}

type TextInput = { readonly kind: "text"; readonly text: string } | { readonly kind: "image"; readonly sha256: string };

export type SuggestStillMode = "new" | "improve";

export interface SuggestStillResult {
  readonly mode: SuggestStillMode;
  /** The artist's words it improved; null for a new idea. */
  readonly basis: string | null;
  readonly engine: LabTextEngine;
  readonly model: string | null;
  readonly kind: StillKind;
  readonly sparks: readonly StillSpark[];
  /** What the vision model saw, per picture in order; null where it did not look. */
  readonly looks: readonly (StillLook | null)[];
  /** Why it wrote without seeing a picture, when it did. */
  readonly lookNote: string | null;
  readonly lookRunIds: readonly string[];
  readonly ideas: readonly string[];
  readonly chosen: number | null;
  /** The suggested words. */
  readonly words: string;
  readonly inventRunId: string;
  readonly repairRunId: string | null;
  /** What the checks found in the first answer and the fix cleared. */
  readonly fixed: readonly StillPromptProblem[];
  readonly context: StillCheckContext;
}

const JSON_HEADERS = { "content-type": "application/json" };

async function answer<T>(pending: Promise<Response>): Promise<T> {
  const response = await pending;
  const body = (await response.json().catch(() => ({}))) as T & { error?: unknown };
  if (!response.ok) throw new Error(typeof body.error === "string" ? body.error : `The request answered ${response.status}.`);
  return body;
}

function errorText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

async function ask(presetId: string, input: TextInput, engine: LabTextEngine): Promise<LabTextRun> {
  const preset = labPromptPreset(presetId, 1);
  if (!preset) throw new Error(`The ${presetId} instruction is missing from this build.`);
  const body = await answer<{ run: LabTextRun }>(fetch("/api/lab/prompt", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ task: preset.task, presetId: preset.id, presetVersion: preset.version, instruction: preset.instruction, engine, input, temperature: preset.temperature, maxTokens: preset.maxTokens, seed: Math.floor(Math.random() * 2_147_483_647) }),
  }));
  return body.run;
}

export function useSuggestStill(input: {
  /** The pictures Render would send, as their SHA-256 in order (a varied Run's own when one is chosen). */
  readonly pictures: readonly string[];
  /** The words in the box now. */
  readonly prompt: string;
  readonly apply: (prompt: string) => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SuggestStillResult | null>(null);
  /* The box's words before the first Use, for "Put my words back"; null while nothing was used. */
  const [restore, setRestore] = useState<string | null>(null);
  const [plannerNote, setPlannerNote] = useState<string | null>(null);
  /* What the vision model saw, by picture digest: looked at once per page, so Another is only the writer's time. */
  const looked = useRef(new Map<string, { look: StillLook; runId: string }>());

  const run = async (requested: SuggestStillMode, words: string = input.prompt) => {
    if (pending) return;
    const mode: SuggestStillMode = requested === "improve" && words.trim().length > 0 ? "improve" : "new";
    const pictures = input.pictures.slice(0, 3);
    setPending("Asking which AI is free…");
    setError(null);
    setPlannerNote(null);
    try {
      const state = await answer<{ health: Readonly<Record<LabTextEngine, boolean>> }>(fetch("/api/lab/prompt", { cache: "no-store" }));
      const engine: LabTextEngine | null = state.health.planner ? "planner" : state.health.chat ? "chat" : null;
      if (!engine) throw new Error("No text brain is answering: the 4B brain (:8090) is down and the 35B planner is not loaded. Start the 4B from the System page.");
      const kind = stillKind(pictures.length);

      const looks: (StillLook | null)[] = [];
      const lookRunIds: string[] = [];
      let lookNote: string | null = null;
      if (pictures.length > 0 && !state.health.vlm) {
        lookNote = "The vision model (:8091) is not answering, so it wrote without seeing your pictures and names nothing in them but image 1's floor.";
      }
      for (const [index, sha256] of pictures.entries()) {
        if (!state.health.vlm) { looks.push(null); continue; }
        const seen = looked.current.get(sha256);
        if (seen) { looks.push(seen.look); lookRunIds.push(seen.runId); continue; }
        setPending(`The vision model is looking at image ${index + 1} of ${pictures.length}… (on the CPU)`);
        try {
          const look = await ask("look-at-picture", { kind: "image", sha256 }, "vlm");
          const parsed = parseStillLook(look.output);
          looks.push(parsed);
          lookRunIds.push(look.textRunId);
          if (parsed) looked.current.set(sha256, { look: parsed, runId: look.textRunId });
        } catch (cause) {
          looks.push(null);
          lookNote = `The vision model could not look at image ${index + 1} (${errorText(cause)}), so it wrote without seeing it.`;
        }
      }

      const roll = rollStillSparks({ pictures: pictures.length, improving: mode === "improve" });
      const context: StillCheckContext = {
        kind,
        person: kind === "words" && (roll.person ?? stillWordsHavePerson(words)),
        typed: mode === "improve" ? words : null,
      };
      setPending(`${engine === "planner" ? "The 35B planner" : "The 4B brain"} is weighing three ideas${mode === "improve" ? " for your words" : ""}… (${engine === "planner" ? "about 10 s" : "about 30 s"})`);
      const invented = await ask(mode === "improve" ? "improve-still" : "invent-still", {
        kind: "text",
        text: stillInventionInput({ kind, words: mode === "improve" ? words : null, pictures: pictures.length, looks, sparks: roll.sparks }),
      }, engine);
      const parsed = parseShotInvention(invented.output ?? "");
      if (!parsed) throw new Error(`The answer had no PROMPT: line, so there is nothing to suggest (Lab text run ${invented.textRunId.slice(0, 8)}). Press again.`);

      let suggestion = parsed.prompt;
      let repairRunId: string | null = null;
      let fixed: readonly StillPromptProblem[] = [];
      const found = stillPromptProblems(suggestion, context);
      if (found.length) {
        setPending(`Fixing ${found.length === 1 ? "one thing" : `${found.length} things`} the checks found…`);
        try {
          const repaired = await ask("repair-still", { kind: "text", text: stillRepairInput(suggestion, found) }, engine);
          repairRunId = repaired.textRunId;
          const text = parseShotRepair(repaired.output);
          const left = text ? stillPromptProblems(text, context) : found;
          /* The fix is kept only when it leaves fewer problems; otherwise the first answer stands, with its advice. */
          if (text && left.length < found.length) {
            fixed = found.filter((problem) => !left.some((rest) => rest.rule === problem.rule && rest.phrase === problem.phrase));
            suggestion = text;
          }
        } catch {
          /* A second chance, not a requirement: the first answer stands and the page says what is still wrong. */
        }
      }
      setResult({
        mode, basis: mode === "improve" ? words : null, engine, model: invented.model, kind, sparks: roll.sparks, looks, lookNote, lookRunIds,
        ideas: parsed.ideas, chosen: parsed.chosen, words: suggestion, inventRunId: invented.textRunId, repairRunId, fixed, context,
      });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(null);
    }
  };

  /** The suggestion into the box, as typed words; the words it replaces are kept for "Put my words back". */
  const use = () => {
    if (!result) return;
    if (restore === null) setRestore(input.prompt);
    input.apply(result.words);
  };

  const putBack = () => {
    if (restore === null) return;
    input.apply(restore);
    setRestore(null);
  };

  const loadPlanner = async () => {
    setPlannerNote("Loading the 35B planner…");
    try {
      await answer(fetch("/api/system/service", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ id: "planner", action: "start" }) }));
      setPlannerNote("The 35B planner is loaded. Press Another; it is released before the next render.");
    } catch (cause) {
      setPlannerNote(errorText(cause));
    }
  };

  return {
    pending,
    error,
    result,
    restore,
    plannerNote,
    run,
    another: () => (result ? run(result.mode, result.basis ?? "") : Promise.resolve()),
    use,
    putBack,
    loadPlanner,
    dismiss: () => { setResult(null); setError(null); setPlannerNote(null); setRestore(null); },
  };
}

export type SuggestStill = ReturnType<typeof useSuggestStill>;

/** The presses beside the box's label: one with an empty box, "improve mine" or "something new" once it has words. */
export function SuggestStillButtons({ suggest, hasWords }: { suggest: SuggestStill; hasWords: boolean }) {
  const busy = suggest.pending !== null;
  const lit = "focusable rounded-md border border-accent/50 px-2 py-0.5 text-meta font-semibold text-accent hover:bg-accent/10 disabled:opacity-50";
  return (
    <span className="ml-auto flex flex-wrap items-center justify-end gap-1">
      {hasWords ? (
        <>
          <button type="button" onClick={() => void suggest.run("improve")} disabled={busy} className={lit}>{busy ? "Thinking…" : "✦ Improve my words"}</button>
          <button type="button" onClick={() => void suggest.run("new")} disabled={busy} className="focusable rounded-md border border-line px-2 py-0.5 text-meta text-muted hover:text-fg disabled:opacity-50">✦ Something new</button>
        </>
      ) : (
        <button type="button" onClick={() => void suggest.run("new")} disabled={busy} className={lit}>{busy ? "Thinking…" : "✦ Suggest"}</button>
      )}
      <HelpTip label="Suggest">The AI proposes words for this form, and you decide. With pictures in, the vision model looks at each one first, so it can say where someone stands in image 1. It weighs three ideas, picks one, and the words are checked against what has been measured about these models (written words become lettering, a negation draws the thing, and so on); anything that fails goes back once to be fixed. With words already in the box it sharpens your idea instead of replacing it. Nothing changes in the box until you press Use these words, and nothing renders until you press Render.</HelpTip>
    </span>
  );
}

const KIND_WORDS: Readonly<Record<StillKind, string>> = Object.freeze({
  words: "a new picture",
  edit: "a change to image 1",
  "bring-one": "image 2 brought into image 1",
  "bring-two": "images 2 and 3 brought into image 1",
});

/** The suggestion, what it was built from and what the checks say; Use is the only way it reaches the box. */
export function SuggestStillNotice({ suggest, prompt }: { suggest: SuggestStill; prompt: string }) {
  const { result, pending, error, plannerNote, restore } = suggest;
  if (!result && !pending && !error) return null;
  if (!result) {
    return pending
      ? <Notice tone="info" announce="polite">{pending}</Notice>
      : <Notice tone="error" title="No suggestion this time; your words are unchanged">{error}</Notice>;
  }
  const problems = stillPromptProblems(result.words, result.context);
  const inBox = prompt === result.words;
  const seen = result.looks.map((look, index) => (look ? { index, text: look.text } : null)).filter((entry): entry is { index: number; text: string } => entry !== null);
  const runs = [
    `Lab text run ${result.inventRunId.slice(0, 8)}`,
    result.repairRunId ? `fix ${result.repairRunId.slice(0, 8)}` : null,
    result.lookRunIds.length ? `looked ${result.lookRunIds.map((id) => id.slice(0, 8)).join(", ")}` : null,
  ].filter(Boolean).join(", ");
  return (
    <Notice tone="good" announce="polite" title={`✦ Suggested by ${LAB_TEXT_ENGINE_LABELS[result.engine]}: ${KIND_WORDS[result.kind]}`}>
      <span className="block text-fg/90">
        {result.mode === "improve"
          ? `Built on your words${result.sparks.length ? `, with ${result.sparks.map((spark) => spark.value).join(" · ")} where they leave it open` : ""}.`
          : `From ${result.sparks.map((spark) => spark.value).join(" · ")}.`}
      </span>
      {result.lookNote && <span className="mt-1 block text-warm">{result.lookNote}</span>}
      {seen.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-muted">What the vision model saw in your pictures</summary>
          <ul className="mt-1 space-y-0.5 pl-1 text-muted">
            {seen.map((entry) => <li key={entry.index}>{`Image ${entry.index + 1}: ${entry.text}`}</li>)}
          </ul>
        </details>
      )}
      {result.ideas.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-muted">The ideas it weighed</summary>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            {result.ideas.map((idea, index) => <li key={index} className={index + 1 === result.chosen ? "text-fg" : "text-muted"}>{index + 1 === result.chosen ? `★ ${idea}` : idea}</li>)}
          </ol>
        </details>
      )}
      <span data-still-suggestion="" className="mt-1.5 block rounded border border-good/30 bg-bg/50 px-2 py-1.5 text-sm leading-relaxed text-fg">{result.words}</span>
      {result.fixed.length > 0 && <span className="mt-1 block text-muted">{`The checks found ${result.fixed.map((problem) => STILL_RULE_WORDS[problem.rule]).filter((word, index, all) => all.indexOf(word) === index).join(", ")}, and it was fixed.`}</span>}
      {problems.map((problem) => <span key={`${problem.rule}:${problem.phrase}`} className="mt-1 block text-warm">{`⚠ ${problem.words}`}</span>)}
      {result.engine === "chat" && (
        <span className="mt-1 block text-muted">The 35B planner writes richer, more believable suggestions in about ten seconds. It is released while anything renders, and loads only while nothing is rendering or queued.</span>
      )}
      {plannerNote && <span className="mt-1 block text-fg/90">{plannerNote}</span>}
      <span className="mt-1.5 flex flex-wrap items-center gap-2">
        {inBox
          ? <span className="text-meta text-good">In the box: Render sends exactly these words.</span>
          : <button type="button" onClick={suggest.use} className="focusable rounded-md bg-accent px-2.5 py-0.5 text-meta font-semibold text-bg hover:brightness-125">Use these words</button>}
        <button type="button" onClick={() => void suggest.another()} disabled={pending !== null} className="focusable rounded-md border border-line px-2 py-0.5 text-meta font-semibold text-fg hover:border-line-strong disabled:opacity-50">{pending ? "Thinking…" : "Another"}</button>
        {restore !== null && prompt !== restore && <button type="button" onClick={suggest.putBack} className="focusable rounded-md border border-line px-2 py-0.5 text-meta text-fg hover:border-line-strong">Put my words back</button>}
        {result.engine === "chat" && <button type="button" onClick={() => void suggest.loadPlanner()} className="focusable rounded-md border border-line px-2 py-0.5 text-meta text-fg hover:border-line-strong">Load the 35B planner</button>}
        <button type="button" onClick={suggest.dismiss} className="focusable rounded-md px-1.5 py-0.5 text-meta text-muted hover:text-fg">Dismiss</button>
      </span>
      {pending && <span className="mt-1 block text-muted">{pending}</span>}
      <span className="mt-1 block font-mono text-2xs text-muted">{`${runs}${result.model ? ` · ${result.model}` : ""}`}</span>
    </Notice>
  );
}
