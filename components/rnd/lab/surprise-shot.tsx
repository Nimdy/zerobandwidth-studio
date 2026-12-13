"use client";

import { useState } from "react";
import type { AdapterRecord } from "@/lib/adapters/adapter-registry";
import {
  parseShotInvention,
  parseShotRepair,
  rollShotSparks,
  shotHasPerson,
  shotInventionInput,
  shotPromptProblems,
  shotRepairInput,
  type ShotPromptProblem,
  type ShotSparks,
  type ShotWho,
} from "@/lib/lab/lab-shot-invention";
import { LAB_TEXT_ENGINE_LABELS, labPromptPreset, type LabTextEngine } from "@/lib/lab/prompt-presets";
import { JSON_HEADERS, NO_STORE, answer, errorText, type Character } from "@/components/rnd/lab/train/use-train-data";
import { HelpTip, Notice } from "@/components/ui/workbench";

/**
 * SURPRISE ME on Text → Video (owner, 2026-11-14): one press invents a shot and puts it in the prompt box.
 *
 * The page rolls the sparks (lib/lab/lab-shot-invention.ts), asks the Lab Prompt route for three ideas and the most
 * original one written up (preset invent-shot), checks the words against the measured rules, and sends only what
 * failed to repair-shot, once. Both calls are ordinary Lab text runs (POST /api/lab/prompt, recorded with their
 * instruction SHA in lab_text_runs): no GPU job, nothing bound. The box takes the answer as any typed words; the
 * words it replaced come back with Undo; Render is still the artist's press.
 *
 * WHICH BRAIN: the 35B planner while it is loaded (about ten seconds, and the better writer by a distance on
 * 2026-11-14), otherwise the 4B, and the notice names which one wrote it. The planner is released for every still
 * and clip; "Load the planner" asks POST /api/system/service, whose own guard refuses while anything is rendering or
 * queued. Nothing loads it on its own.
 */

interface LabTextRunAnswer {
  readonly run: { readonly textRunId: string; readonly status: string; readonly output: string | null; readonly model: string | null };
}

export interface SurpriseShotResult {
  readonly engine: LabTextEngine;
  readonly model: string | null;
  readonly sparks: ShotSparks;
  readonly ideas: readonly string[];
  readonly chosen: number | null;
  readonly inventRunId: string;
  readonly repairRunId: string | null;
  /** What the checks found in the first answer and the fix call cleared. */
  readonly fixed: readonly ShotPromptProblem[];
  readonly context: { readonly trigger: string | null; readonly person: boolean; readonly pronoun: string | null };
  /** The words the shot replaced, for Undo. */
  readonly previous: string;
}

const RULE_WORDS: Readonly<Record<ShotPromptProblem["rule"], string>> = Object.freeze({
  framing: "the framing",
  trigger: "the trigger word",
  subject: "who the shot is about",
  text: "written words",
  camera: "camera equipment",
  simile: "a comparison",
  negation: "a negation",
  double: "a copy of someone",
  praise: "a praise word",
  length: "the length",
});

async function askBrain(presetId: string, text: string, engine: LabTextEngine): Promise<LabTextRunAnswer["run"]> {
  const preset = labPromptPreset(presetId, 1);
  if (!preset) throw new Error(`The ${presetId} instruction is missing from this build.`);
  const body = await answer<LabTextRunAnswer>(fetch("/api/lab/prompt", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ task: preset.task, presetId: preset.id, presetVersion: preset.version, instruction: preset.instruction, engine, input: { kind: "text", text }, temperature: preset.temperature, maxTokens: preset.maxTokens, seed: Math.floor(Math.random() * 2_147_483_647) }),
  }));
  return body.run;
}

export function useSurpriseShot(input: {
  readonly adapter: AdapterRecord | null;
  readonly durationSeconds: number;
  readonly prompt: string;
  readonly apply: (prompt: string) => void;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<SurpriseShotResult | null>(null);
  const [plannerNote, setPlannerNote] = useState<string | null>(null);

  const run = async () => {
    if (pending) return;
    setPending("Rolling the sparks…");
    setError(null);
    setPlannerNote(null);
    try {
      const state = await answer<{ health: Readonly<Record<LabTextEngine, boolean>> }>(fetch("/api/lab/prompt", NO_STORE));
      const engine: LabTextEngine | null = state.health.planner ? "planner" : state.health.chat ? "chat" : null;
      if (!engine) throw new Error("No text brain is answering: the 4B brain (:8090) is down and the 35B planner is not loaded. Start the 4B from the System page.");
      let who: ShotWho | null = null;
      if (input.adapter) {
        /* A made-up trigger carries no gender: the subject's recorded pronoun goes with it (LTX_2_5_REFERENCE §6). */
        const { characters } = await answer<{ characters: readonly Character[] }>(fetch("/api/characters", NO_STORE));
        const subject = input.adapter.subject.trim().toLowerCase();
        const character = characters.find((entry) => entry.name.trim().toLowerCase() === subject) ?? null;
        who = { kind: "adapter", trigger: input.adapter.trigger, pronoun: character?.castForm?.pronoun ?? null, faceless: character?.castForm?.embodiment === "light-being" };
      }
      const sparks = rollShotSparks({ who, durationSeconds: input.durationSeconds });
      /* The character's pronoun goes to the checks too: a trained character's shot is written about them (MEASURED_REFERENCE §8co). */
      const context = { trigger: input.adapter?.trigger ?? null, person: shotHasPerson(sparks.who), pronoun: sparks.who.kind === "adapter" ? sparks.who.pronoun : null };
      setPending(engine === "planner" ? "The 35B planner is weighing three ideas… (about 10 s)" : "The 4B brain is weighing three ideas… (about 30 s)");
      const invented = await askBrain("invent-shot", shotInventionInput(sparks), engine);
      const parsed = parseShotInvention(invented.output ?? "");
      if (!parsed) throw new Error(`The answer had no PROMPT: line, so nothing was put in the box (Lab text run ${invented.textRunId.slice(0, 8)}). Press again.`);
      let prompt = parsed.prompt;
      let repairRunId: string | null = null;
      let fixed: readonly ShotPromptProblem[] = [];
      const found = shotPromptProblems(prompt, context);
      if (found.length) {
        setPending(`Fixing ${found.length === 1 ? "one thing" : `${found.length} things`} the checks found…`);
        try {
          const repaired = await askBrain("repair-shot", shotRepairInput(prompt, found), engine);
          repairRunId = repaired.textRunId;
          const text = parseShotRepair(repaired.output);
          const left = text ? shotPromptProblems(text, context) : found;
          /* The fix is kept only when it leaves fewer problems; otherwise the first answer stands, with its advice. */
          if (text && left.length < found.length) {
            fixed = found.filter((problem) => !left.some((rest) => rest.rule === problem.rule && rest.phrase === problem.phrase));
            prompt = text;
          }
        } catch {
          /* A second chance, not a requirement: the first answer stands and the page says what is still wrong. */
        }
      }
      const previous = input.prompt;
      input.apply(prompt);
      setResult({ engine, model: invented.model, sparks, ideas: parsed.ideas, chosen: parsed.chosen, inventRunId: invented.textRunId, repairRunId, fixed, context, previous });
    } catch (cause) {
      setError(errorText(cause));
    } finally {
      setPending(null);
    }
  };

  const undo = () => {
    if (!result) return;
    input.apply(result.previous);
    setResult(null);
  };

  const loadPlanner = async () => {
    setPlannerNote("Loading the 35B planner…");
    try {
      await answer(fetch("/api/system/service", { method: "POST", headers: JSON_HEADERS, body: JSON.stringify({ id: "planner", action: "start" }) }));
      setPlannerNote("The 35B planner is loaded. Press Surprise me again; it is released before the next render.");
    } catch (cause) {
      setPlannerNote(errorText(cause));
    }
  };

  return { pending, error, result, run, undo, dismiss: () => { setResult(null); setError(null); setPlannerNote(null); }, loadPlanner, plannerNote };
}

export type SurpriseShot = ReturnType<typeof useSurpriseShot>;

/** The press, beside the prompt label. */
export function SurpriseShotButton({ surprise }: { surprise: SurpriseShot }) {
  return (
    <span className="ml-auto flex items-center gap-1">
      <button type="button" onClick={() => void surprise.run()} disabled={surprise.pending !== null} className="focusable rounded-md border border-accent/50 px-2 py-0.5 text-meta font-semibold text-accent hover:bg-accent/10 disabled:opacity-50">
        {surprise.pending ? "Inventing…" : "✦ Surprise me"}
      </button>
      <HelpTip label="Surprise me">Rolls a place, a light, a moment, a mood and a move of the view (and who, when nobody is chosen), asks the AI for three ideas built on them, and writes the most original one into the box. The words are checked against what has been measured about this model, and anything that fails goes back once to be fixed. Nothing renders until you press Render; Undo puts your words back.</HelpTip>
    </span>
  );
}

function whoWords(who: ShotWho): string {
  return who.kind === "adapter" ? who.trigger : who.words;
}

/** What it was built from, what it weighed, and what the checks still say about the words in the box now. */
export function SurpriseShotNotice({ surprise, prompt }: { surprise: SurpriseShot; prompt: string }) {
  const { result, pending, error, plannerNote } = surprise;
  if (!result && !pending && !error) return null;
  if (!result) {
    return pending
      ? <Notice tone="info" announce="polite">{pending}</Notice>
      : <Notice tone="error" title="Surprise me did not change your words">{error}</Notice>;
  }
  /* Read from the words in the box NOW, so an edit that fixes one clears it and an edit that breaks one shows it. */
  const problems = shotPromptProblems(prompt, result.context);
  const { sparks } = result;
  return (
    <Notice tone="good" announce="polite" title={`✦ Invented by ${LAB_TEXT_ENGINE_LABELS[result.engine]}`}>
      <span className="block text-fg/90">{`From ${[whoWords(sparks.who), sparks.place, sparks.light, sparks.moment, sparks.mood, sparks.move].join(" · ")}.`}</span>
      {result.fixed.length > 0 && <span className="mt-1 block text-muted">{`The checks found ${result.fixed.map((problem) => RULE_WORDS[problem.rule]).filter((word, index, all) => all.indexOf(word) === index).join(", ")}, and it was fixed.`}</span>}
      {result.ideas.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer text-muted">The ideas it weighed</summary>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            {result.ideas.map((idea, index) => <li key={index} className={index + 1 === result.chosen ? "text-fg" : "text-muted"}>{index + 1 === result.chosen ? `★ ${idea}` : idea}</li>)}
          </ol>
        </details>
      )}
      {problems.map((problem) => <span key={`${problem.rule}:${problem.phrase}`} className="mt-1 block text-warm">{`⚠ ${problem.words}`}</span>)}
      {result.engine === "chat" && (
        <span className="mt-1 block text-muted">The 35B planner writes richer, more believable shots in about ten seconds. It is released while anything renders, and loads only while nothing is rendering or queued.</span>
      )}
      {plannerNote && <span className="mt-1 block text-fg/90">{plannerNote}</span>}
      <span className="mt-1 block font-mono text-2xs text-muted">{`Lab text run ${result.inventRunId.slice(0, 8)}${result.repairRunId ? `, fix ${result.repairRunId.slice(0, 8)}` : ""}${result.model ? ` · ${result.model}` : ""}`}</span>
      <span className="mt-1.5 flex flex-wrap gap-2">
        <button type="button" onClick={() => void surprise.run()} disabled={pending !== null} className="focusable rounded-md border border-line px-2 py-0.5 text-meta font-semibold text-fg hover:border-line-strong disabled:opacity-50">{pending ? "Inventing…" : "Another"}</button>
        <button type="button" onClick={surprise.undo} className="focusable rounded-md border border-line px-2 py-0.5 text-meta text-fg hover:border-line-strong">Undo</button>
        {result.engine === "chat" && <button type="button" onClick={() => void surprise.loadPlanner()} className="focusable rounded-md border border-line px-2 py-0.5 text-meta text-fg hover:border-line-strong">Load the 35B planner</button>}
        <button type="button" onClick={surprise.dismiss} className="focusable rounded-md px-1.5 py-0.5 text-meta text-muted hover:text-fg">Dismiss</button>
      </span>
      {pending && <span className="mt-1 block text-muted">{pending}</span>}
    </Notice>
  );
}
