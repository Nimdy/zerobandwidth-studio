import "server-only";
import { cockpitDb } from "@/lib/server/sqlite";
import { listProjectsReadOnly } from "@/lib/projects/store";
import { listLocations } from "@/lib/projects/location-store";
import { listCharacters } from "@/lib/projects/character-store";
import type { Project } from "@/lib/projects/types";
import { chosenPitch, lookProseFields, type LookV1 } from "./look-types";
import type { LeakSource } from "./leak-check";
import { EXEMPLAR_SONG_TITLE, SPECTACLE_SONG_TITLE, exemplarTexts } from "./prompts/exemplar";
import { planningSongDigest, planningWordsDigest } from "./sources";

/**
 * WHAT A PASS'S WORDS ARE HELD AGAINST (NO BLEED 3; `leak-check.ts`): the
 * prompt's synthetic example, and every OTHER project's accepted pitch,
 * style, presence, places and props, and its board's panel text and style
 * contract, on this install.
 *
 * Only projects that still exist: a deleted project's rows stay in the
 * append-only store as evidence, but its piece is no longer on the install.
 *
 * READ FOR THE CHECK, NEVER FOR THE PROMPT. Nothing here reaches a planning
 * prompt; it is what an answer is compared with after it is written, and the
 * finding names the other project so the artist can see what was borrowed.
 */

/*
 * The style (finish sentences, world, light law, grade) and the presence (what
 * each voice is drawn as) are where a piece's finish wording lives, so they
 * are compared too; a borrowed finish sentence went uncaught while only the
 * pitch, places and props were read (review 2026-09-24).
 */
const LEAK_KINDS = ["look", "design.style", "design.presence", "design.place", "design.props"] as const;

function projectLabel(project: Pick<Project, "id" | "name"> | undefined, id: string): string {
  return `project "${project?.name ?? "unknown"}" (${id.slice(0, 8)})`;
}

function stringsOf(node: unknown, out: string[] = []): string[] {
  if (typeof node === "string") out.push(node);
  else if (Array.isArray(node)) node.forEach((entry) => stringsOf(entry, out));
  else if (node && typeof node === "object") Object.values(node).forEach((entry) => stringsOf(entry, out));
  return out;
}

export function exemplarLeakSource(): LeakSource {
  return { label: `the prompt's examples ("${EXEMPLAR_SONG_TITLE}" and "${SPECTACLE_SONG_TITLE}", made-up songs)`, kind: "exemplar", texts: exemplarTexts() };
}

/** Every other project's accepted planning words and board panels, one source each. */
export async function otherProjectLeakSources(projectId: string): Promise<LeakSource[]> {
  const projects = await listProjectsReadOnly();
  const byId = new Map(projects.map((project) => [project.id, project]));
  const rows = cockpitDb()
    .prepare(
      `SELECT project_id, kind, key, content_json FROM planning_artifacts
       WHERE status = 'accepted' AND project_id != ? AND kind IN (${LEAK_KINDS.map(() => "?").join(", ")})
       ORDER BY project_id, kind, key`,
    )
    .all(projectId, ...LEAK_KINDS) as { project_id: string; kind: string; key: string; content_json: string }[];
  const sources: LeakSource[] = [];
  for (const row of rows) {
    /* A deleted project's words are no longer on this install. */
    if (!byId.has(row.project_id)) continue;
    let content: unknown;
    try {
      content = JSON.parse(row.content_json);
    } catch {
      continue;
    }
    const label = `${projectLabel(byId.get(row.project_id), row.project_id)} ${row.kind}${row.key ? `:${row.key}` : ""}`;
    if (row.kind === "look") {
      /* Only the pitch that project's artist chose is theirs; the two they passed over were never accepted. */
      const pitch = chosenPitch(content);
      if (!pitch) continue;
      const look: LookV1 = { version: 1, pitches: [pitch], chosen: pitch.letter };
      sources.push({ label: `${label} (pitch ${pitch.letter})`, kind: "project", texts: lookProseFields(look).map((field) => field.text) });
    } else {
      sources.push({ label, kind: "project", texts: stringsOf(content) });
    }
  }
  for (const project of projects) {
    if (project.id === projectId) continue;
    const panels = project.storyboardBoard?.panels ?? [];
    const texts = panels.map((panel) => panel.sketchPrompt).filter((text): text is string => typeof text === "string" && text.trim().length > 0);
    if (texts.length) sources.push({ label: `${projectLabel(project, project.id)} storyboard panels`, kind: "project", texts });
    /* The board's own style contract: its world, light, film look and staging compose into every one of its sketches. */
    const contract = project.storyboardBoard?.styleContract ?? null;
    const contractTexts = contract
      ? [contract.world, contract.light, contract.filmLook, contract.staging, contract.styleTags].filter((text): text is string => typeof text === "string" && text.trim().length > 0)
      : [];
    if (contractTexts.length) sources.push({ label: `${projectLabel(project, project.id)} storyboard style contract`, kind: "project", texts: contractTexts });
  }
  return sources;
}

/** This project's own words: quoting them is not a leak (`LeakIndex.own`). */
export function ownWordTexts(project: Project): string[] {
  const words = planningWordsDigest(project);
  const song = planningSongDigest(project);
  return [
    words.treatment,
    words.brief,
    ...(song?.tag.preamble ?? []),
    ...(song?.tag.sections ?? []).flatMap((section) => [section.header, ...section.notes, ...section.lyrics]),
  ].filter((text): text is string => typeof text === "string" && text.trim().length > 0);
}

/**
 * THE LIBRARY IS SHARED MATERIAL, NOT ANOTHER PIECE (Four Seasons take 4, 2026-11-20). A Film reuses a library place on
 * purpose ("Use this location"), and its design quotes that place's own description, as every other piece that used it
 * did. Take 4's farmhouse was refused LEAK-PROJECT three times in a row against take 3's panels, each Fix rewording one
 * run of the library's words and the next run tripping, so it could never converge. Words a library location or
 * character holds are the install's shared material: quoting them is not a leak, like this project's own treatment.
 * A run of another piece's own writing still is.
 */
export async function libraryWordTexts(): Promise<string[]> {
  const [locations, characters] = await Promise.all([listLocations(), listCharacters()]);
  return [
    ...locations.flatMap((location) => [location.name, location.description, location.worldLook ?? ""]),
    ...characters.flatMap((character) => [character.name, character.description]),
  ].filter((text): text is string => typeof text === "string" && text.trim().length > 0);
}
