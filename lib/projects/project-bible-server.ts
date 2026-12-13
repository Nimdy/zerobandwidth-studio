import "server-only";
import { brainChat, type BrainChatOptions, type ChatMsg } from "@/lib/brain/client";
import { extractJson, projectBibleReadMessages } from "@/lib/brain/prompts";
import { startRoomPass } from "@/lib/brain/room-pass";
import { getProject, setProjectBibleEntry } from "@/lib/projects/store";
import {
  parseProjectBibleDigest,
  projectBibleSections,
  projectBibleSource,
  projectBibleView,
  type ProjectBibleView,
} from "@/lib/projects/project-bible";

/** Room for the index of a dense section; the section itself is at most about 1,500 tokens. */
export const PROJECT_BIBLE_ANSWER_TOKENS = 1_400;

export class ProjectBibleError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface ProjectBibleReadDependencies {
  readonly brain: (messages: ChatMsg[], options?: BrainChatOptions) => Promise<string>;
}

export async function projectBibleProjection(projectId: string): Promise<ProjectBibleView> {
  const project = await getProject(projectId);
  if (!project) throw new ProjectBibleError("Project not found.", 404);
  return projectBibleView(projectBibleSource(project), project.bible);
}

/**
 * Read ONE section: the one named, else the first not read yet. One brain
 * call, retried once when the answer is not JSON; the section counts as read
 * only when an index was written. With everything read it returns the view
 * and reads nothing.
 */
export async function readProjectBibleSection(
  projectId: string,
  request: { readonly sectionIndex?: number },
  dependencies: ProjectBibleReadDependencies = { brain: brainChat },
): Promise<{ readonly view: ProjectBibleView; readonly readSection: number | null }> {
  const project = await getProject(projectId);
  if (!project) throw new ProjectBibleError("Project not found.", 404);
  const source = projectBibleSource(project);
  const sections = projectBibleSections(source);
  if (sections.length === 0) throw new ProjectBibleError("There is nothing to read yet: paste the treatment or write the brief first.", 400);
  const view = projectBibleView(source, project.bible);
  const index = request.sectionIndex ?? view.sections.find((section) => !section.read)?.index;
  if (index === undefined) return { view, readSection: null };
  const section = sections.find((candidate) => candidate.index === index);
  if (!section) throw new ProjectBibleError(`There is no section ${index}; the manifest has ${sections.length}.`, 400);

  const pass = startRoomPass({ pass: "bible", projectId }, { brain: dependencies.brain });
  const messages = projectBibleReadMessages({
    piece: { name: project.name, songTitle: project.songTitle, genre: project.genre },
    section: {
      index: section.index,
      total: sections.length,
      path: section.path,
      text: section.text,
      tableColumns: section.table?.columns ?? null,
      tableRows: section.table?.rows.length ?? 0,
    },
  });
  let parsed: ReturnType<typeof parseProjectBibleDigest> | null = null;
  const failures: string[] = [];
  for (let attempt = 1; attempt <= 2 && !parsed; attempt += 1) {
    pass.attempt(attempt);
    try {
      const answer = await pass.chat(messages, { json: true, temperature: 0.2, maxTokens: PROJECT_BIBLE_ANSWER_TOKENS, timeoutMs: 600_000 });
      parsed = parseProjectBibleDigest(extractJson<Record<string, unknown>>(answer), section.text);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
  }
  if (!parsed) {
    pass.finish({ status: "thin", summary: `section ${section.index} not read`, result: { section: section.index, title: section.title }, dropped: failures.map((reason, i) => ({ what: `attempt ${i + 1}`, reason })) });
    throw new ProjectBibleError(`The Director could not read section ${section.index} (${section.title}) just now: ${failures.at(-1) ?? "no answer"}. Nothing was marked read.`, 502);
  }
  const counts = parsed.digest;
  pass.finish({
    status: "ok",
    summary: `section ${section.index}: ${counts.characters.length} characters, ${counts.places.length} places, ${counts.rules.length} rules, ${counts.look.length} look, ${counts.timing.length} timing, ${counts.music.length} music`,
    result: { section: section.index, title: section.title, sha256: section.sha256 },
    dropped: parsed.dropped,
  });
  const saved = await setProjectBibleEntry(projectId, {
    sectionSha256: section.sha256,
    title: section.title,
    digest: parsed.digest,
    dropped: parsed.dropped,
    passId: pass.id,
  });
  if (saved.outcome === "no-project") throw new ProjectBibleError("Project not found.", 404);
  if (saved.outcome === "section-changed") {
    throw new ProjectBibleError(`Section ${section.index} (${section.title}) changed while it was being read; read it again.`, 409);
  }
  return { view: projectBibleView(projectBibleSource(saved.project!), saved.project!.bible), readSection: section.index };
}
