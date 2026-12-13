/** Read-only answers from the existing project/planning/proof owners. No store or model. */
import { directorCutVerbOnRecord } from "./change-vocabulary";
import type { Character, Project, Shot } from "@/lib/projects/types";
import type { DirectorConversationReading, DirectorConversationSnapshot, DirectorPitchLetter, DirectorStateRetrieval } from "./conversation-types";
import { parseFilmLookV1 } from "@/lib/projects/planning/film-look-types";
import { parseFilmNotesReading } from "@/lib/projects/planning/film-notes";
import { parseFilmPlaceV1 } from "@/lib/projects/planning/film-design";
import { filmPassageWords } from "@/lib/projects/planning/film-interiors";
import { planningSha } from "@/lib/projects/planning/staleness";
import { projectTargetDurationSeconds } from "@/lib/projects/project-song";
import { filmCompletionReadingWords } from "@/lib/projects/project-cut-state";
import { directorProductionRequest } from "./production-intent";
import { PLANNING_STATUS_WORDS, planningStageName, planningStaleReasonWords } from "@/lib/projects/planning/planning-card-model";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import type { PlanningStageKeyRow } from "@/lib/api-client";
import { FILM_PATH, filmCastNeeds, filmPlaceNames, filmStepWords, type FilmNextStepView } from "./film-next-step";
import { filmPlanClock, filmPlanPreview, filmScenesPlainLines } from "./film-plan-preview";
import { directorStoryDraftStaleWords, directorStoryLapseWords } from "./story-adoption-words";
import type { DirectorStoryReading } from "./story-development-types";
import { directorOperationWithExample } from "./operation-catalogue";
import { directorMachineWords } from "./pack-labels";
import { directorBriefDifferenceLine, directorClipKeptByArtist, directorFilmNow, directorStillKeptByArtist } from "./film-now";
/* FR4: a question about what the app can do; the conversation asks it before the records router (`conversation-server.ts`). */
export { directorCapabilityQuestion } from "./operation-catalogue";
import type { DirectorFilmStepReading } from "./film-step-server";

/**
 * THE RECORDS' VOICE (wave 2, cap-system-voice). Every records answer opens with this line, and only a records answer
 * may: the pack strips it from the saved turns the model reads (`context-pack.ts`), and a model reply carrying it is
 * withheld (`fact-claims.ts` system-voice), so a model answer can never read as if it came from the records.
 */
export const DIRECTOR_RECORDS_LEAD = "From the current project records:";

export type DirectorFactTopic = "project" | "story" | "notes" | "pitches" | "proofs" | "acceptance" | "preference" | "authorization" | "findings" | "identities" | "jobs" | "next" | "places" | "production" | "review" | "hardware" | "cut"
  | "length" | "cast" | "rendered" | "editor";
export interface DirectorFactRequest {
  readonly topics: readonly DirectorFactTopic[];
  readonly letter: DirectorPitchLetter | null;
  readonly latest: boolean;
  readonly historical: boolean;
  /** The question asks what the story says ("about", "say", "what … do/happens", "difference", "read"): its words are quoted. */
  readonly quote?: boolean;
  /** The question asks how to do something ("how do I", "how to"): the closed operations that do it are named. */
  readonly how?: boolean;
}

/** Record families, not a list of questions or film-specific names. Suggestions stay on the brain path. */
export function directorCreativeRequest(text: string): boolean {
  return directorProductionRequest(text)
    || /\b(?:suggest|recommend|brainstorm|imagine|propose|invent|what if|how would you|creative (?:idea|approach)|which .{0,35}(?:better|stronger)|should (?:we|I) choose)\b/i.test(text)
    || /\b(?:how (?:can|could|should|would) (?:we|I|you)|help (?:me|us)|(?:can|could|would) you (?:improve|fix|revise|change|develop|plan)|I (?:want|need|would like) to (?:fix|improve|revise|change|develop|plan)|needs? to (?:move|lower|rise|reach|stay|remain|turn))\b/i.test(text);
}
export function directorFactRequest(text: string, focusShot: Shot | null = null): DirectorFactRequest | null {
  if (directorCreativeRequest(text)) return null;
  if (!/[?]|^\s*(?:what|which|who|where|when|how|is|are|has|have|did|does|do|tell|show|read|list|explain|summarize)\b|\b(?:status|budget|count|remaining runs)\b/i.test(text)) return null;
  // A current handoff is not a request to replay jobs mentioned as context.
  if (/\bwhat\s+(?:is|was|has been|have (?:we|I)|did (?:we|I))\s+(?:completed|done|finished)\b|\b(?:summary|summari[sz]e)\b.{0,30}\b(?:completed|finished)\s+work\b/i.test(text) && /\b(?:review|approval|decision|next|remaining work)\b/i.test(text)) {
    return {topics:["project","production","next"],letter:null,latest:/\b(?:latest|last|recent)\b/i.test(text),historical:false};
  }
  /*
   * ROUTED BY WHAT IS ASKED, NOT BY THE NOUNS IT HAPPENS TO CONTAIN (wave 2, FR2; the Director evaluation's A and D
   * questions, 2026-11-23). "What stage are we on" named no topic for its stage, "still to come" printed the cut's
   * legacy paragraphs, "cast" printed library hashes, any "pictures" counted concept proofs, "will it use the GPU" read
   * the host profile, and length had no topic, so "How long is this film going to run?" reached the rundown or the model.
   */
  const topics = new Set<DirectorFactTopic>();
  const add = (topic: DirectorFactTopic, pattern: RegExp) => { if (pattern.test(text)) topics.add(topic); };
  const next = /\b(?:next|what remains|remaining work|stages?|steps?|where are we|skip(?:ping)?|go(?:ing)? straight|what (?:do|should) (?:I|we) do now|working on)\b/i.test(text);
  add("project", /\b(?:project|film|movie)\b.{0,45}\b(?:currently|making|name|called|status|runtime)|\b(?:current|active) project\b/i);
  add("story", /\b(?:story|brief|treatment|narrative|source events|physical events)\b/i);
  if (!next) add("story", /\bwhat\b.{0,40}\b(?:do|does|happens?|actions?)\b/i);
  add("notes", /\b(?:film notes|notes (?:version|accepted)|citations?|source evidence)\b/i);
  /* "Look" the card's noun ("which look", "the three looks", "look B"), never the verb: "How does the jetty shot look?",
     "Does this look right?" and "take a look" are craft questions for the model (review, 2026-11-23). */
  add("pitches", /\b(?:pitches|proposals|directions)\b|\b(?:the|three|which|each|my|our|its|those|these|accepted|chosen|current|new|other|film['’]s)\s+looks?\b(?!\s+(?:of|at|into|like)\b)/i);
  if (/\b[Ll]ooks?\s+[ABC]\b/.test(text)) topics.add("pitches");
  add("places", /\b(?:locations?|places?|canvas|roster)\b/i);
  /* Concept proofs: by name, a pitch letter's pictures, or pictures beside a pitch, look or direction. */
  const proofs = /\b(?:proofs?|concepts?|generation)\b|\b(?:images?|pictures?)\b.{0,30}\b(?:pitch(?:es)?|looks?|directions?)\b|\b(?:pitch(?:es)?|looks?|directions?)\b.{0,30}\b(?:images?|pictures?)\b/i.test(text)
    || /\b[ABC]\s+(?:[Ii]mages|[Pp]ictures|[Pp]roofs?|[Cc]oncepts?)\b/.test(text);
  if (proofs) topics.add("proofs");
  /* Anything else rendered or drawn is the film's own output, except a library or Canvas picture a place is bound to. */
  else if (!/\b(?:library|canvas|bound|source|references?)\b/i.test(text)) add("rendered", /\b(?:images?|pictures?|rendered|generated|drawn)\b/i);
  if (!topics.has("places") || /\b(?:pitches?|directions?|looks?)\b/i.test(text)) {
    add("acceptance", /\b(?:accept\w*|approv\w*|formal(?:ly)?|chosen|choice|chose|choose|adopt\w*|picked|in use|current now|out of date)\b|\bwhat (?:did|have) I change(?:d)?\b/i);
  }
  add("preference", /\b(?:prefer\w*|favou?rite)\b/i);
  add("authorization", /\b(?:authoriz\w*|budgets?|grants?|permission|allowed|remaining runs)\b/i);
  add("findings", /\b(?:problems?|findings?|blockers?|gates?|reports?|risks?|defects?|ambiguities|validation)\b/i);
  add("identities", /\b(?:identit\w*|references?|photographs?|photos?|assets?)\b/i);
  /* The cast as a noun and who is in the film, never "the lamp casts light" or "how should the character react", which
     are craft questions for the model (review, 2026-11-23). */
  add("cast", /\b(?:the|this|my|our|its|whole|film['’]s|story['’]s)\s+cast\b(?!\s+(?:a|an|the|its|their|long|light|shadows?|enough)\b)|\bcast\s+(?:list|members?|step|card|policy)\b|\bwho(?:\s+is|['’]s|\s+are)\s+in\s+(?:the|this|my|our)\s+(?:cast|film|story|movie|piece)\b|\b(?:which|what|how\s+many)\s+(?:\w+\s+)?(?:characters|people)\b|\bcharacters\s+(?:are\s+)?in\s+(?:the|this|my|our)\s+(?:film|story|movie|piece)\b/i);
  add("jobs", /\b(?:jobs?|queue|running|failed|retry|retries|active work)\b/i);
  add("production", /\b(?:stills|(?:opening|production|current)\s+stills?|clips?|keyframes?|animation|finished|current outputs?)\b/i);
  /* "cut" the verb on a planning or story record ("cut the line about the lake from the notes") is not the cut. */
  add("cut", directorCutVerbOnRecord(text) ? /\b(?:timeline|sequence|editor|edits?|exports?|master|provisional (?:film|movie)|release)\b/i
    : /\b(?:cut|timeline|sequence|editor|edits?|exports?|master|provisional (?:film|movie)|release)\b/i);
  add("editor", /\b(?:play\s*head|selection|selected\s+(?:clip|instance|frame|take)|in\s+the\s+editor|editor['’]s)\b/i);
  /* A still is the noun ("stills", "the opening still"), never the adverb ("which are still to come", A11). */
  const still = String.raw`(?:image|opening|keyframe)\w*|stills|(?:the|this|that|each|every|which|its|her|his|opening|production|current)\s+still`;
  if(!/\b(?:proofs?|concepts?)\b/i.test(text) || /\b(?:openings?|stills|keyframes?|shot\s+\d+)\b|\b(?:the|this|that|each|every|which|opening|production|current)\s+still\b/i.test(text))
    add("review", new RegExp(String.raw`\b(?:${still})\b.{0,70}\b(?:review|verdict|accept|approv|reject)|\b(?:review|verdict|accept|approv|reject)\w*\b.{0,70}\b(?:${still})\b`, "i"));
  /* "Will it use the GPU" beside a next-step question is the step's own press, which says its cost; the host is not asked. */
  const stepCost = next && /\b(?:use|uses|need|needs|run|runs)\b[^.?!]{0,15}\bgpu\b/i.test(text) && !/\b(?:hardware|engines?|installed|weights|host|memory|capabilit\w*)\b/i.test(text);
  if (!stepCost) add("hardware", /\b(?:hardware|engines?|installed|weights|host|gpu|memory|capabilit\w*)\b/i);
  if (next) topics.add("next");
  /* What the length IS, of the film, the cut or the scenes; "How long should the opening shot hold?", "Is shot 3 too long?"
     and "How long will it take to render?" are judgments or waits for the model (review, 2026-11-23). */
  add("length", /\bhow long\s+(?:is|will|does|do|are|would)\b(?![^.?!]*\b(?:take|takes|took|wait|render(?:s|ing)?|load(?:s|ing)?)\b)|\b(?:length|runtime|run(?:ning)?\s+time|duration|how many (?:shots|scenes)|in seconds)\b|\b(?:film|movie|piece|video|it|cut|story)\s+(?:is\s+|be\s+|runs?\s+)?(?:long enough|too (?:long|short))\b/i);
  if (!topics.size) return null;
  const match = /\b(?:pitch|direction|option)\s+([ABC])\b|\b([ABC])\s+(?:proofs?|images?|concepts?)\b|\b(?:accepted?|preferred?)\s+([ABC])\b/i.exec(text);
  return { topics: [...topics], letter: (match?.[1] ?? match?.[2] ?? match?.[3])?.toUpperCase() as DirectorPitchLetter ?? null,
    latest: /\b(?:latest|last|recent)\b/i.test(text), historical: /\b(?:why|also|histor\w*|old|earlier|previous)\b/i.test(text),
    quote: /\b(?:about|says?|said|difference|read)\b|\bwhat\b.{0,40}\b(?:do|does|happens?)\b|\bwhat(?:['’]s|\s+is|\s+was)\s+(?:the|its|my|this|our)\s+(?:story|brief|treatment)\b/i.test(text),
    how: /\bhow\s+(?:do|can|could|should)\s+(?:I|we)\b|\bhow\s+to\b/i.test(text) };
}

/* What a records answer says when a record it needs was not read: one sentence per owner, used by the status below and by
   an aspect whose records were not read (`records-answer.ts`), so the two never word it differently. */
export const DIRECTOR_MEDIA_UNREAD = "The current stills and clips were not read.";
export const DIRECTOR_VERDICTS_UNREAD = "Current output hashes, exact Run bindings and artist image verdicts were not read; I will not infer approval from chat or completion.";
export const DIRECTOR_PROJECT_JOBS_UNREAD = "Project GPU jobs could not be read; planning records alone do not establish that those queues are idle.";

export function readDirectorFacts(project: Project, snapshot?: DirectorConversationSnapshot) {
  const artifacts = snapshot?.state.artifacts ?? [];
  const invalid = snapshot?.state.error || artifacts.some(row => row.projectId !== project.id)
    || snapshot?.state.planningStages.some(row=>row.keys.some(key=>key.jobs.some(job=>job.projectId!==project.id)))
    || snapshot?.question && snapshot.question.binding.projectId !== project.id
    || snapshot?.state.retrieval && snapshot.state.retrieval.projectId!==project.id;
  const current = invalid ? [] : artifacts.filter(row => row.status === "draft" || row.status === "accepted").sort((a,b) => b.version-a.version);
  const notes = current.find(row => row.kind === "film.notes" && row.status === "accepted" && row.key === "") ?? null;
  const look = current.find(row => row.kind === "film.look" && row.key === "") ?? null;
  const acceptedLook = current.find(row => row.kind === "film.look" && row.status === "accepted" && row.key === "") ?? null;
  const parsed = look ? parseFilmLookV1(look.content) : null;
  const accepted = acceptedLook ? parseFilmLookV1(acceptedLook.content) : null;
  const pitches = parsed?.ok ? parsed.value.pitches : [];
  const proofs = invalid ? [] : snapshot?.state.proofs ?? [];
  const counts = Object.fromEntries((["A","B","C"] as const).map(letter => [letter, {
    planned: pitches.find(row => row.letter === letter)?.keyFrames.length ?? null,
    current: proofs.filter(row => row.letter === letter && row.current === true && row.status === "completed").length,
    historical: proofs.filter(row => row.letter === letter && row.current === false && row.status === "completed").length,
    pending: proofs.filter(row => row.letter === letter && row.status === "pending").length,
    failed: proofs.filter(row => row.letter === letter && row.status === "failed").length,
  }])) as Record<DirectorPitchLetter,{planned:number|null;current:number;historical:number;pending:number;failed:number}>;
  const grants = invalid ? [] : [...snapshot?.state.proofAuthorizations ?? []].sort((a,b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  const latest = new Map<string, typeof current[number]>();
  for (const row of current) if (!latest.has(`${row.kind}:${row.key}`)) latest.set(`${row.kind}:${row.key}`,row);
  const findings = [...latest.values()].flatMap(row => row.findings.flatMap(value => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return [];
    const f = value as Record<string,unknown>;
    if (!["report","gate","block"].includes(String(f.severity)) || typeof f.code !== "string" || typeof f.message !== "string") return [];
    return [{ code:f.code, severity:f.severity as "report"|"gate"|"block", message:f.message,
      path:typeof f.path === "string" ? f.path : "", artifactId:row.id, version:row.version, status:row.status, stale:row.stale }];
  }));
  const jobs = invalid ? [] : [...new Map(snapshot?.state.planningStages.flatMap(row => row.keys.flatMap(key => key.jobs)).map(job => [job.id,job]) ?? []).values()];
  const readError = invalid ? snapshot?.state.error ?? "Planning records belong to another project." : !snapshot ? "Planning, proofs and authorization records were not read." : null;
  const source = project.treatment?.trim() ? {field:"treatment",text:project.treatment} : {field:"brief",text:project.brief ?? ""};
  let noteEvidence: readonly {field:string;start:number;end:number}[] = [];
  let notesError: string | null = null;
  if (notes) try { noteEvidence = parseFilmNotesReading(notes.content).notes.scenes.map(scene => ({field:scene.source.field,start:scene.source.start,end:scene.source.end})); }
  catch { notesError = "Accepted Film Notes source citations could not be read."; }
  const placeRows = invalid ? [] : snapshot?.state.planningStages.filter(row => row.stage === "film-design-place" && row.applicable !== false)
    .flatMap(row => row.keys.filter(key => key.acceptedId && !key.stale && !key.orphaned)) ?? [];
  const acceptedPlaces = placeRows.flatMap(key => {
    const artifact = current.find(row => row.id === key.acceptedId && row.kind === "film.design.place" && row.key === key.key && row.status === "accepted" && !row.stale);
    const place = artifact && planningSha(artifact.content) === artifact.contentSha ? parseFilmPlaceV1(artifact.content) : null;
    return artifact && place?.ok ? [{ artifact, place: place.value }] : [];
  });
  const question = invalid ? null : snapshot?.question;
  const placeArtifact = question?.binding.stage === "film-design-place" ? current.find(row => row.id === question.binding.artifactId
    && row.kind === "film.design.place" && row.key === question.binding.key && row.version === question.binding.artifactVersion
    && row.contentSha === question.binding.contentSha && row.inputsSha === question.binding.inputsSha && !row.stale
    && planningSha(row.content) === row.contentSha) : null;
  const place = placeArtifact ? parseFilmPlaceV1(placeArtifact.content) : null;
  const currentPlace = placeArtifact && place?.ok ? { artifact: placeArtifact, place: place.value } : null;
  return { project, snapshot: invalid ? undefined : snapshot, source, notes, notesError, noteEvidence, look, acceptedLook,
    chosen:parsed?.ok ? parsed.value.chosen : null, acceptedChoice:accepted?.ok ? accepted.value.chosen : null,
    pitches, counts, proofs, grants, findings, jobs, readError, acceptedPlaces, currentPlace,retrieval:invalid ? null : snapshot?.state.retrieval ?? null,
    preference:invalid ? null : snapshot?.state.preference ?? null,
    /* Every applicable stage in the table's order: the story notes and the look are stages too (A5 skipped them and named Film design style). */
    nextStages:invalid ? [] : snapshot?.state.planningStages.filter(row => row.applicable !== false) ?? [] };
}
export type DirectorFacts = ReturnType<typeof readDirectorFacts>;
/** The cut the facts read: the state retrieval's, else the production reading's. */
function factsCut(facts: DirectorFacts) { return facts.retrieval?.cut ?? facts.snapshot?.state.production?.cut; }
type DirectorFactsCut = ReturnType<typeof factsCut>;

/** A refused model answer returns the requested records and the actual open gate. */
export function directorFallbackFactRequest(facts: DirectorFacts, text: string): DirectorFactRequest {
  const requested = directorFactRequest(text);
  const topics = new Set<DirectorFactTopic>(requested?.topics ?? ["project"]);
  const location = facts.snapshot?.question?.binding.stage === "film-design-place" || /\b(?:locations?|places?|canvas|coverage)\b/i.test(text);
  if (location) {
    topics.add("places");
    if (!/\b(?:pitches?|directions?|looks?)\b/i.test(text)) { topics.delete("acceptance"); topics.delete("preference"); topics.delete("pitches"); }
    if (!/\b(?:proofs?|concepts?)\b/i.test(text)) topics.delete("proofs");
    if (!/\b(?:characters?|cast|identit\w*|photographs?|photos?)\b/i.test(text)) topics.delete("identities");
  }
  if (/\bproofs?\b/i.test(text)) topics.add("proofs");
  if (/\b(?:pitches?|directions?)\b/i.test(text)) topics.add("acceptance");
  topics.add("next");
  return { topics: [...topics], letter: requested?.letter ?? null, latest: requested?.latest ?? false, historical: requested?.historical ?? false };
}

/** Accepted-current stage rows and their exact artifacts, never inferred from job completion. */
function currentAcceptedStages(facts: DirectorFacts) {
  return facts.snapshot?.state.planningStages.filter(stage => stage.applicable !== false).flatMap(stage => stage.keys.flatMap(key => {
    if (key.orphaned || !key.acceptedId || key.stale || key.inputsError) return [];
    const artifact = facts.snapshot!.state.artifacts.find(row => row.id === key.acceptedId && row.projectId === facts.project.id
      && row.kind === stage.kind && row.key === key.key && row.status === "accepted" && !row.stale && planningSha(row.content) === row.contentSha);
    return artifact ? [{stage:stage.stage,artifact}] : [];
  })) ?? [];
}
type Source = DirectorConversationReading["sources"][number];
export function directorFactSources(facts: DirectorFacts): Source[] {
  const rows: Source[] = [{kind:"project",id:facts.project.id,label:`Project · ${facts.project.name}`}];
  if (facts.notes) rows.push({kind:"artifact",id:facts.notes.id,version:facts.notes.version,label:`Film Notes v${facts.notes.version} · ${facts.notes.status}`});
  if (facts.look) rows.push({kind:"artifact",id:facts.look.id,version:facts.look.version,label:`Film Pitches v${facts.look.version} · ${facts.look.status}`});
  for (const {stage,artifact} of currentAcceptedStages(facts)) if (!rows.some(row => row.id === artifact.id)) rows.push({kind:"artifact",id:artifact.id,version:artifact.version,label:`${planningStageName(stage)} v${artifact.version} · accepted and current`});
  for (const {artifact,place} of [...facts.acceptedPlaces, ...(facts.currentPlace ? [facts.currentPlace] : [])]) {
    if (!rows.some(row => row.id === artifact.id)) rows.push({kind:"artifact",id:artifact.id,version:artifact.version,label:`Film place · ${place.name} v${artifact.version} · ${artifact.status}`});
  }
  if (facts.preference) rows.push({kind:"planning-job",id:facts.preference.jobId,label:`Recorded preference · ${facts.preference.letter}`});
  for (const grant of facts.grants) rows.push({kind:"proof-authorization",id:grant.authorizationId,label:`Concept proof authorization · ${grant.status}`});
  for (const proof of facts.proofs) if (proof.runId && proof.status === "completed") rows.push({kind:"receipt",id:proof.runId,label:`${proof.letter} proof ${proof.frameIndex+1} · ${proof.current ? "current" : "historical"}`});
  for (const shot of facts.retrieval?.shots ?? []) for(const [stage,media] of [["still",shot.still],["clip",shot.clip]] as const) {
    if(media?.runId && !rows.some(row=>row.id===media.runId)) rows.push({kind:"receipt",id:media.runId,label:`Shot ${shot.index} ${stage} · current ${media.receiptBound ? "bound" : "unverified"} output`});
  }
  for(const budget of facts.retrieval?.budgets ?? []) if(!rows.some(row=>row.id===budget.authorizationId)) rows.push({kind:"generation-authorization",id:budget.authorizationId,label:`${budget.scope} authorization · ${budget.status}`});
  const cut=facts.retrieval?.cut ?? facts.snapshot?.state.production?.cut;
  if(cut?.sequence) rows.push({kind:"edit-sequence",id:cut.sequence.historyEntryId,label:`Current Editor sequence · revision ${cut.sequence.revision}`});
  if(cut?.edit.enabled) rows.push({kind:"saved-cut",id:cut.edit.sourceSha,label:"Saved frame cut · exact current source identity"});
  if(cut?.master) rows.push({kind:"recorded-master",id:`${cut.master.ref.subfolder}/${cut.master.ref.filename}@${cut.master.createdAt}`,label:`Saved master · ${cut.master.approved ? "release approval recorded" : "release approval pending"}`});
  if(facts.retrieval) rows.push({kind:"state-retrieval",id:facts.retrieval.sourceSha,label:`Current project state · ${facts.retrieval.observedAt}`});
  return rows;
}

const artifactLabel = (row: DirectorFacts["look"]) => row ? `Film Pitches v${row.version} (${row.status}${row.stale ? ", stale" : ""})` : "No Film Pitches artifact was read";

/** What a records answer reads besides the facts (wave 2, FR3). Absent, a section renders as the fallbacks always have. */
export interface DirectorFactRenderContext {
  /** The Film card's own step (`readDirectorFilmStep`, FR1); null when it was not read. */
  readonly film?: DirectorFilmStepReading | null;
  /**
   * False: the paragraphs without the records' lead, for records appended after another sentence of the same reply (wave 2
   * step 3, PT1: a failed or withheld reply re-read after the records changed). The lead opens a records answer only.
   */
  readonly lead?: boolean;
  /**
   * The artist's message asks for ids, hashes, receipts or raw records (`directorIdentitiesAsked`): the record ids and file
   * names they asked for are added in brackets. Otherwise the answer names records in words and its sources carry the ids
   * (plain names follow-up, 2026-11-24: the records answer printed "Current host profile: dgx-spark (env)", job and Run
   * ids, authorization ids and targets, character ids and picture hashes, and export file paths to anyone who asked).
   */
  readonly identities?: boolean;
}

/* A recorded enum in words ("production-stills" → "production stills", "older-entry" → "older entry"). */
const enumWords = (value: string) => value.replace(/[-_]+/g, " ");
/* How an export or master compares with the current Editor entry, in words. */
const sourceMatchWords = (match: string) => match === "current" ? "made from this current entry" : match === "older-entry" ? "made from an earlier entry" : "its source entry is unknown";

const sentence = (text: string) => /[.!?…:]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const filmTabName = (tab: string) => FILM_PATH.find(row => row.tab === tab)?.name ?? tab;

/* The card's press, in words: the tab it is on, its label, and its GPU cost as the press itself states it. */
function filmPressWords(press: NonNullable<FilmNextStepView["primary"]>, tab: string): string {
  const noGpu = /\bno GPU\b/i.test(press.label);
  const gpu = press.action.kind === "draw-angles" || press.action.kind === "draw-pictures" || !noGpu && /\bGPU\b/.test(press.label);
  return `Its button, on ${filmTabName(tab)}: “${press.label}”.${gpu ? " It draws on the GPU." : noGpu ? " It uses no GPU." : ""}`;
}

/** WHERE THE FILM IS, AS ITS CARD SAYS IT (FR3): the step's words and title, its body and lines, its press, and what it offers beside. */
function filmStepParagraphs(step: FilmNextStepView): string[] {
  const out = [`Where the film is: ${filmStepWords(step)} — ${sentence(step.title)}`];
  if (step.body) out.push(step.body);
  if (step.lines.length) out.push(`${step.linesLabel ?? (step.stage === "film-notes" ? "What the Director read" : "What changed")}:\n${step.lines.map(line => `- ${line}`).join("\n")}`);
  if (step.primary) out.push(filmPressWords(step.primary, step.tab));
  if (step.acceptAnyway) out.push(`The card also offers “Accept anyway…”: you may accept this version with your own reason, over its ${plural(step.acceptAnyway.blocks, "blocking finding")}.`);
  if (step.addInside) out.push(`The card also offers “${step.addInside.press.label}”. ${step.addInside.cost}`);
  for (const aside of step.alsoFailed ?? []) out.push(`${sentence(aside.line)}${aside.press ? ` Its button: “${aside.press.label}”.` : ""}`);
  if (step.alsoReview) {
    /* The review the card holds beside the views (wave 2 PT3), with every press it offers there. */
    const also = step.alsoReview;
    out.push([`Also waiting for your review on the card: ${sentence(also.title)}`, also.body, also.primary ? filmPressWords(also.primary, also.tab) : "",
      also.reword ? "It also offers “Change the words yourself”." : "",
      also.canChange ? `It also offers “${also.reword ? "Tell the Director" : also.ask ? "No, change something" : "Change something"}”, to ask the Director for a change in your words.` : "",
      also.acceptAnyway ? `It also offers “Accept anyway…”, over its ${plural(also.acceptAnyway.blocks, "blocking finding")}.` : "",
      also.addInside ? `It also offers “${also.addInside.press.label}”. ${also.addInside.cost}` : ""].filter(Boolean).join(" "));
  }
  return out;
}

/** The story's adoption in the story owner's own words (`DirectorStoryReading`, `story-adoption-words.ts`). */
function filmStoryStatus(project: Project, story: DirectorStoryReading | undefined): string {
  return directorStoryStatusWords(project, story);
}
/** The story's adoption in the story owner's own words; also the claims check's statement of the story (fact-claims ledger). */
export function directorStoryStatusWords(project: Project, story: DirectorStoryReading | undefined): string {
  if (!story) return "Story: its drafts and adoption were not read.";
  const adopted = story.adoptedProposal;
  if (story.adoption && adopted) {
    const newer = story.proposal && story.proposal.binding.messageId !== adopted.binding.messageId ? ` Draft ${story.proposal.binding.revision} (“${story.proposal.content.title}”) is newer and is waiting for your review.` : "";
    return `Story: draft ${adopted.binding.revision} (“${adopted.content.title}”) is adopted${project.directorStoryAdoption?.adoptedAt ? ` (adopted ${project.directorStoryAdoption.adoptedAt.slice(0, 10)})` : ""}.${newer}`;
  }
  if (story.lapsed) {
    const revision = story.proposal?.binding.messageId === story.lapsed.proposalMessageId ? story.proposal.binding.revision : null;
    return `Story: not adopted now. ${directorStoryLapseWords(story.lapsed.cause, revision)}`;
  }
  if (story.proposal) {
    return story.stale ? `Story: not adopted. ${directorStoryDraftStaleWords(story.proposal.binding.revision)}`
      : `Story: draft ${story.proposal.binding.revision} (“${story.proposal.content.title}”) is the current draft; it is not adopted.`;
  }
  return "Story: there is no story draft yet, so nothing is adopted.";
}

/* The planning key's state in the card's words: accepted (and whether it is out of date), a draft, being written, waiting or failed. */
export function directorFilmKeyState(facts: DirectorFacts, key: PlanningStageKeyRow): string {
  const artifacts = facts.snapshot?.state.artifacts ?? [], draftIds = key.draftIds ?? [];
  const drafts = artifacts.filter(row => row.status === "draft" && !row.stale && (draftIds.includes(row.id) || key.status === "draft" && row.key === key.key && row.id !== key.acceptedId))
    .sort((a, b) => b.version - a.version);
  const acceptedVersion = key.acceptedVersion ?? artifacts.find(row => row.id === key.acceptedId)?.version ?? null;
  const running = (key.jobs ?? []).some(job => job.status === "running" || job.status === "queued");
  const newer = drafts[0] && (acceptedVersion === null || drafts[0].version > acceptedVersion) ? `; draft version ${drafts[0].version} is waiting for your review` : "";
  const working = running ? "; the Director is writing a new version now" : "";
  const version = acceptedVersion === null ? "" : `version ${acceptedVersion}`;
  if (key.acceptedId && key.stale) return `accepted ${version || "version"}, out of date: ${(key.staleReasons ?? []).map(planningStaleReasonWords).join("; ") || "its inputs changed"}${newer}${working}`;
  if (key.acceptedId) return `accepted${version ? `, ${version}` : ""}${newer}${working}`;
  if (running) return "being written now";
  if (drafts[0]) return `draft version ${drafts[0].version}, waiting for your review`;
  if (key.status === "failed") return "its last pass failed";
  if (key.status === "waiting-upstream") return `waiting${key.missingSummary ? ` for ${key.missingSummary}` : " for earlier steps"}`;
  return PLANNING_STATUS_WORDS[key.status]?.label ?? key.status;
}

/** EVERYTHING APPROVED, FROM ITS OWNERS (FR3, A1/A8): the story's adoption, every accepted stage, what is out of date, the board and the cut. */
function filmApprovals(facts: DirectorFacts, cut: DirectorFactsCut): string {
  const { project } = facts, lines = [filmStoryStatus(project, facts.snapshot?.state.story)];
  const accepted = currentAcceptedStages(facts);
  for (const { stage, artifact } of accepted) {
    const label = stage === "film-design-place" ? filmPlaceNames(facts.snapshot?.state)[artifact.key] ?? artifact.key : "";
    lines.push(`${planningStageName(stage)}${label ? ` · ${label}` : ""}: version ${artifact.version} accepted and current${stage === "film-look" && facts.acceptedChoice ? ` (look ${facts.acceptedChoice})` : ""}.`);
  }
  for (const row of facts.snapshot?.state.planningStages.filter(stage => stage.applicable !== false) ?? []) {
    for (const key of row.keys.filter(entry => !entry.orphaned && entry.acceptedId && entry.stale)) {
      const label = row.stage === "film-design-place" ? filmPlaceNames(facts.snapshot?.state)[key.key] ?? key.key : key.label ?? "";
      lines.push(`${planningStageName(row.stage)}${label ? ` · ${label}` : ""}: ${directorFilmKeyState(facts, key)}.`);
    }
  }
  if (!accepted.length) lines.push("No planning step is accepted and current yet.");
  const board = project.storyboardBoard;
  if (board) lines.push(`Board: ${board.approvedAt || board.approval ? "approved" : "not approved yet"}.`);
  if (cut?.sequence) lines.push(`Editor cut: ${cut.sequence.releaseApproval === "approved" ? "its latest export is approved" : cut.sequence.releaseApproval === "rejected" ? "its latest export was rejected" : "no export of it is approved"}.`);
  if (facts.retrieval) lines.push(`Opening stills and clips: ${directorMediaApprovalWords(facts.retrieval.shots)}`);
  if (cut?.master) lines.push(`Saved master: ${cut.master.approved ? "release approval recorded" : "release review pending"}.`);
  return `What you have approved:\n${lines.map(line => `- ${line}`).join("\n")}`;
}

/** THE FILM'S PLACES, EACH WITH ITS STATE (FR3, A9/A11/D5): accepted, draft, being designed or waiting, its time of day, its sides and its source by name. */
function filmPlaceParagraphs(facts: DirectorFacts): string[] {
  const { project, snapshot } = facts, names = filmPlaceNames(snapshot?.state);
  const row = snapshot?.state.planningStages.find(stage => stage.stage === "film-design-place" && stage.applicable !== false);
  const keys = row?.keys.filter(key => !key.orphaned) ?? [];
  if (!keys.length) {
    const story = snapshot?.state.story, content = (story?.adoptedProposal ?? story?.proposal)?.content;
    return [content?.locations.length
      ? `The ${story?.adoptedProposal ? "adopted" : "draft"} story's places, not designed yet: ${content.locations.map(place => place.name).join(", ")}.`
      : "No place is planned yet: the story's places are designed once the look is chosen."];
  }
  const candidates = [...snapshot?.question?.locationChoice?.candidates ?? [], ...snapshot?.question?.locationChoice?.selected ? [snapshot.question.locationChoice.selected] : []];
  const sourceName = (id: string) => project.locationDescriptors?.[id]?.name ?? candidates.find(candidate => candidate.id === id)?.name ?? null;
  const artifacts = snapshot?.state.artifacts ?? [];
  const designs = keys.flatMap(key => {
    const inHand = artifacts.filter(entry => entry.kind === "film.design.place" && entry.key === key.key && (entry.status === "accepted" || entry.status === "draft") && !entry.stale)
      .sort((a, b) => b.version - a.version)[0];
    const parsed = inHand ? parseFilmPlaceV1(inHand.content) : null;
    return parsed?.ok ? [parsed.value] : [];
  });
  const lines = keys.map(key => {
    const place = designs.find(design => design.id === key.key) ?? null;
    const where = place ? [place.timeOfDay ? `time of day: ${place.timeOfDay}` : "", place.setting ? (place.setting === "interior" ? "inside" : "outdoors") : "",
      ...filmPassageWords(designs, place.id),
      place.locationId ? `library picture: ${sourceName(place.locationId) ?? "a library location not named in this film's records"}` : "no library picture chosen yet"].filter(Boolean) : [];
    return `- ${names[key.key] ?? place?.name ?? key.label ?? key.key}: ${directorFilmKeyState(facts, key)}${where.length ? `; ${where.join("; ")}` : ""}.`;
  });
  return [`This film's places:\n${lines.join("\n")}`];
}

/** WHO IS IN THE FILM (FR3, A3/A10): the adopted story's people, what the chosen look asks for, and the cast step's state. */
function filmCastParagraphs(facts: DirectorFacts): string[] {
  const state = facts.snapshot?.state, story = state?.story, content = (story?.adoptedProposal ?? story?.proposal)?.content;
  const out: string[] = [content?.characters.length
    ? `The ${story?.adoptedProposal ? "adopted" : "draft"} story's people: ${content.characters.map(person => `${person.name} (${person.libraryId ? "from your library" : "new"})`).join(", ")}.`
    : "No story names anyone yet."];
  const needs = filmCastNeeds(state?.artifacts, state?.assets);
  if (needs?.needs.length) out.push(`The chosen look (${needs.letter}) asks for ${plural(needs.needs.length, "new person", "new people")}: ${needs.needs.map(row => row.needs).join("; ")}.`);
  const cast = state?.planningStages.find(row => row.stage === "film-design-presence" && row.applicable !== false);
  const key = cast?.keys.find(entry => !entry.orphaned);
  out.push(key ? `${planningStageName("film-design-presence")}: ${directorFilmKeyState(facts, key)}.` : `${planningStageName("film-design-presence")}: not planned yet.`);
  return out;
}

/** HOW LONG (FR3, A2/A14/ST1): the target the Brief card shows, the scene timing as its card reads it, and the cut's own length. */
function filmLengthParagraphs(facts: DirectorFacts, cut: DirectorFactsCut): string[] {
  const { project } = facts, target = projectTargetDurationSeconds(project), out: string[] = [];
  out.push(target === null ? "No target length is set for this film." : `The film's target length is ${filmPlanClock(target)} (${target} seconds)${project.song ? ", the attached song's measured length" : ""}.`);
  if (filmPlanningApplies(project) && !facts.snapshot) out.push("The Film's planning records were not read, so its scene timing is not stated here.");
  else if (filmPlanningApplies(project)) {
    const state = facts.snapshot?.state, content = (state?.story?.adoptedProposal ?? state?.story?.proposal)?.content;
    const preview = filmPlanPreview({ artifacts: state?.artifacts, placeNames: content?.locations.map(place => place.name) ?? [] });
    if (preview) {
      out.push(`Scene timing version ${preview.version} (${preview.status === "accepted" ? "accepted" : "a draft"}): ${plural(preview.scenes.length, "scene")}, ${plural(preview.shotCount, "planned shot")}.`);
      out.push(filmScenesPlainLines(preview).join("\n"));
    } else out.push("No scene timing is planned yet, so no scene or shot length is recorded.");
  }
  if (project.shots.length) out.push(`${plural(project.shots.length, "production Shot")} stored, ${filmPlanClock(project.shots.reduce((sum, shot) => sum + (shot.durationSeconds ?? 0), 0))} of Shot durations.`);
  const seconds = cut?.sequence?.seconds ?? (cut?.edit.enabled ? cut.edit.seconds : null) ?? cut?.master?.seconds ?? null;
  if (seconds !== null && seconds !== undefined) out.push(`The current cut runs ${filmPlanClock(seconds)}.`);
  return out;
}

/** Renders are "made"; only a recorded artist verdict makes one "approved" (the same readers as the pack's film-now). */
export function directorMediaApprovalWords(shots: readonly DirectorStateRetrieval["shots"][number][]): string {
  const stills = shots.filter(shot => shot.still), clips = shots.filter(shot => shot.clip);
  const keptStills = stills.filter(directorStillKeptByArtist).length, keptClips = clips.filter(directorClipKeptByArtist).length;
  return `Approved by you on record: ${plural(keptStills, "opening still")} and ${plural(keptClips, "clip")}; made, not approved: ${plural(stills.length - keptStills, "opening still")} and ${plural(clips.length - keptClips, "clip")} (no artist verdict recorded).`;
}

/** WHAT HAS BEEN MADE (FR3, A4): stills and clips, concept proofs, cast candidates and place views, each from its owner. */
function filmRenderedParagraphs(facts: DirectorFacts, film: DirectorFilmStepReading | null | undefined): string[] {
  const retrieved = facts.retrieval, out: string[] = [];
  out.push(retrieved ? `${plural(retrieved.shots.filter(shot => shot.still).length, "current opening still")} and ${plural(retrieved.shots.filter(shot => shot.clip).length, "current clip")} made across ${plural(retrieved.shots.length, "production Shot")}. ${directorMediaApprovalWords(retrieved.shots)}`
    : DIRECTOR_MEDIA_UNREAD);
  const proofs = (["A", "B", "C"] as const).map(letter => facts.counts[letter].current + facts.counts[letter].historical);
  out.push(`Concept proofs: ${(["A", "B", "C"] as const).map((letter, at) => `${letter} ${proofs[at]}`).join(", ")} completed.`);
  const cards = facts.snapshot?.state.assets?.cards ?? [];
  const candidates = cards.reduce((sum, card) => sum + card.candidates.filter(candidate => candidate.status === "completed").length, 0);
  out.push(`Cast and place candidates: ${plural(candidates, "drawn candidate")} across ${plural(cards.length, "card")}.`);
  const views = film?.placeViews ?? null;
  if (views?.length) out.push(`Place views in the film beyond each wide: ${views.map(row => `${row.placeName} ${row.inFilm}`).join(", ")}.`);
  return out;
}

/**
 * WHAT THE SAVED STORY TEXT SAYS: a treatment as the current treatment; a brief as the artist's original brief, with where
 * its numbers differ from the film as it is now (context fixes, 2026-11-24: "The current brief says … about 30 seconds,
 * six shots" was read back on a Film with a 180-second target and 40 Shots).
 */
function storySaysParagraphs(facts: DirectorFacts): string[] {
  if (!facts.source.text) return ["No story text is saved in the brief or treatment."];
  if (facts.source.field !== "brief") return [`The current ${facts.source.field} says:\n“${facts.source.text}”`];
  const difference = directorBriefDifferenceLine(directorFilmNow(facts.project, facts.snapshot));
  return [`Your original brief says:\n“${facts.source.text}”`, ...(difference ? [difference] : [])];
}

const EDITOR_WORDS = "This project conversation does not read the Editor's playhead or selection. The Director panel inside the Editor does: once the film has an Editor sequence, each message sent from there carries the Editor's current frame and selected clip.";

export function renderDirectorFacts(facts: DirectorFacts, request: DirectorFactRequest, characters?: readonly Character[] | null, context: DirectorFactRenderContext = {}): string {
  const paragraphs: string[] = [], topics = new Set(request.topics), {project} = facts;
  const retrieved=facts.retrieval;
  const cut=factsCut(facts);
  const film = filmPlanningApplies(project), filmStep = context.film?.step ?? null;
  /* A cut is a recorded Editor sequence, an enabled frame cut or a saved master; without one, only the cut topic says so (FR3). */
  const cutExists = !!(cut?.sequence || cut?.master || cut?.edit.enabled);
  if (topics.has("editor")) {
    paragraphs.push(EDITOR_WORDS);
    if (cut && !cut.sequence) paragraphs.push("This film has no Editor sequence yet, so there is no playhead to read.");
  }
  if(topics.has("cut") || cutExists && (topics.has("production") || topics.has("project"))) {
    if(!cut) {if(topics.has("cut")) paragraphs.push("The saved cut and master state were not read; I will not infer an export from clip availability.");}
    else if (!cutExists && film) paragraphs.push("This film has no cut yet: no Editor sequence, saved frame cut or saved master is recorded.");
    else {
      const sequence=cut.sequence;
      if(sequence) {
        paragraphs.push(`Current Editor sequence: ${sequence.name ?? "unavailable"}; revision ${sequence.revision}${context.identities ? ` (entry ${sequence.historyEntryId})` : ""}${sequence.seconds===null ? "" : `; ${sequence.seconds.toFixed(3)} seconds at ${sequence.fps} fps`}. ${sequence.sources.length} imported source clips, each kept exactly as imported. ${sequence.error ?? "The original Shot cut and saved master retain their separate records."}`);
        paragraphs.push(`${sequence.exports.length} provisional sequence exports; ${sequence.exports.filter(row=>row.sourceMatch==="current").length} from this exact current entry. ${sequence.exports.map((row,at)=>`Export ${at+1}${context.identities ? ` (${row.ref.subfolder}/${row.ref.filename})` : ""}: ${sourceMatchWords(row.sourceMatch)}`).join("; ")}${sequence.exports.length ? "." : ""} ${sequence.releaseApproval==="approved" || sequence.releaseApproval==="rejected" ? `The artist ${sequence.releaseApproval} the latest export of this exact entry; that verdict belongs to those exact bytes.` : "No owner release approval is recorded for this sequence."}${sequence.filmComplete ? ` ${filmCompletionReadingWords(sequence.filmComplete,sequence.exports.findLast(row=>row.sourceMatch==="current")?.id)} Marking the film complete is the artist's own decision, separate from approving a master.` : ""} Entry comparison reads saved sequence identities; it is not a new source-byte or pixel inspection.`);
      }
      paragraphs.push(cut.edit.enabled ? `${sequence ? "Legacy Shot cut" : "Saved frame cut"}: ${cut.edit.seconds===null ? "duration unavailable" : `${cut.edit.seconds.toFixed(3)} seconds`} at ${cut.edit.fps} fps.${cut.edit.error ? ` Verification needed: ${cut.edit.error}` : ""}`
        : "The project retains its legacy Shot timeline; its frame-edit mode is not enabled.");
      const master=cut.master;
      paragraphs.push(master ? `${sequence ? "Earlier saved master" : "Saved master"}: ${master.clipCount} clips${master.seconds===null ? "" : `, ${master.seconds.toFixed(3)} seconds in its recorded export map`}; created ${master.createdAt}; ${master.approved ? "release approval recorded" : "owner release review pending"}.${context.identities ? ` File: ${master.ref.subfolder}/${master.ref.filename}.` : ""} Compared with its recorded export inputs: ${master.sourceMatch === "current" ? "they match" : enumWords(master.sourceMatch)}. ${master.sourceMatchReason}${master.error ? ` Master read error: ${master.error}` : ""}`
        : "No saved master is recorded. A saved frame cut and generated clips are separate from a completed export.");
    }
  }
  if(topics.has("production") || topics.has("review")) {
    if(!retrieved) paragraphs.push(DIRECTOR_VERDICTS_UNREAD);
    else {
      /* Kept by the artist, read one way with the pack's "the film as it is now" (`film-now.ts`). */
      const artistClipKept=directorClipKeptByArtist;
      const acceptedClips=retrieved.shots.filter(artistClipKept).length;
      paragraphs.push(`${retrieved.shots.filter(shot=>shot.still).length} current opening stills; ${retrieved.shots.filter(shot=>shot.clip).length} current clips; ${acceptedClips} artist-accepted motion clips. These counts describe selected takes; master export and release approval are separate records.`);
      paragraphs.push(retrieved.shots.map(shot=>{
        const media=shot.still,review=shot.manualReview;
        const still=media ? media.receiptBound && media.verdict?.actor==="agent" ? `opening image ${media.verdict.verdict} by the simulated filmmaker (agent); owner review pending`
          : directorStillKeptByArtist(shot) ? "opening image kept by the artist" : "opening image available; artist approval not verified" : "opening image missing";
        const agent=shot.clip?.receiptBound && shot.clip.verdict?.actor==="agent";
        const clip=!shot.clip ? "no motion clip" : agent ? `motion clip ${shot.clip.verdict!.verdict} by the simulated filmmaker (agent); the owner's personal visual review remains pending`
          : review?.status==="current" && review.verdict==="reshoot" ? "motion clip rejected in manual review; revision needed"
          : artistClipKept(shot) ? "motion clip approved by the artist" : review?.status==="current" && review.verdict==="keep" ? "motion clip marked KEEP in manual review; artist approval not verified"
          : "motion clip available; artist approval not verified";
        return `Shot ${shot.index} · ${shot.label}: ${still}; ${clip}${media?.error || shot.clip?.error ? "; some current output evidence is unavailable" : ""}.`;
      }).join("\n"));
    }
  }
  if(topics.has("hardware")) {
    const hardware=retrieved?.hardware;
    /* The machine in its own words (`directorMachineWords`, the labels table): never its profile id, how it was detected or its architecture. */
    const memory = hardware?.memoryModel === "unified" ? "unified memory" : hardware?.memoryModel === "discrete" ? "separate GPU memory" : "memory of an unread kind";
    const size = typeof hardware?.physicalCapacityBytes === "number" ? `, about ${Math.round(hardware.physicalCapacityBytes / 2 ** 30)} GiB` : "";
    paragraphs.push(hardware ? `This machine: ${directorMachineWords(hardware.profileId)}, with ${memory}${size}. The Engines tab ${hardware.modelListingReadable ? "lists its installed models" : "could not list its installed models"}; its memory policy is ${hardware.memoryPolicy ? `“${hardware.memoryPolicy}”` : "unread"}. Nothing was asked to start, so whether a render could run right now was not checked: a workflow being allowed on this machine is separate from its model files being installed and from a render being let through.${hardware.error ? ` Read error: ${hardware.error}` : ""}` : "This machine's Engines facts were not read. I will not infer what is installed, or whether another machine has it.");
    if(hardware?.memorySwitch) paragraphs.push(`The Engines memory-policy switch: ${hardware.memorySwitch.available===null ? "whether it can be used was not read" : hardware.memorySwitch.available ? "it can be used, by a check that changed nothing" : "it cannot be used now, by a check that changed nothing"}; the current policy was set ${hardware.memorySwitch.setBy === "cockpit" ? "by the Studio" : hardware.memorySwitch.setBy === "hand" ? "by hand" : "by an unread owner"}.${hardware.memorySwitch.hold ? ` A hold is recorded since ${hardware.memorySwitch.hold.since}: ${hardware.memorySwitch.hold.detail ?? "no detail recorded"}.` : " No switch hold was reported."} This is an observation, not permission to render.`);
  }
  if (topics.has("project")) paragraphs.push(`We’re making “${project.name}”. The target is ${projectTargetDurationSeconds(project)} seconds; ${project.shots.length} production Shots, ${project.shots.filter(row => !!row.keyframe).length} selected production stills and ${project.shots.filter(row => !!row.clip).length} selected clips are recorded. Concept proofs are counted separately.`);
  if (topics.has("length")) paragraphs.push(...filmLengthParagraphs(facts, cut));
  /*
   * THE STORY, FROM ITS OWNER (FR3, D1/D2): on a Film, its drafts, adoption and staleness are the story; the brief is
   * quoted only when the question asks what it says. "Which story draft is the current one" quoted the brief.
   */
  const filmStory = film && !!facts.snapshot?.state.story;
  if (topics.has("story") && filmStory) {
    const story = facts.snapshot!.state.story!;
    if (!topics.has("acceptance")) paragraphs.push(filmStoryStatus(project, story));
    if (request.quote) {
      paragraphs.push(...storySaysParagraphs(facts));
      if (story.proposal && story.proposal.content.outline !== facts.source.text) paragraphs.push(`Draft ${story.proposal.binding.revision} says:\n“${story.proposal.content.outline}”`);
      if (story.adoptedProposal && story.adoptedProposal.binding.messageId !== story.proposal?.binding.messageId && story.adoptedProposal.content.outline !== facts.source.text) paragraphs.push(`The adopted draft ${story.adoptedProposal.binding.revision} says:\n“${story.adoptedProposal.content.outline}”`);
    }
    if (request.how) paragraphs.push(`In this conversation: ${(["propose-story", "revise-story", "adopt-story"] as const).map(directorOperationWithExample).join("; ")}.`);
  } else if (topics.has("story") || topics.has("notes") && !film) {
    paragraphs.push(...storySaysParagraphs(facts));
  }
  if ((topics.has("story") || topics.has("notes")) && facts.notes) paragraphs.push(`Film Notes v${facts.notes.version} is ${facts.notes.status}${facts.notes.stale ? " and stale" : ""}. Source citations: ${facts.noteEvidence.map(row => `${row.field} characters ${row.start}–${row.end}`).join("; ") || facts.notesError || "none read"}. Details beyond the quoted source are new creative choices, not established story facts.`);
  if (topics.has("cast")) paragraphs.push(...(film && facts.snapshot ? filmCastParagraphs(facts) : []));
  const needsPlanning = request.topics.some(topic => !["project","story","length","editor"].includes(topic));
  if (facts.readError && needsPlanning) { paragraphs.push(`I could not verify the current planning records: ${facts.readError} I will not reconstruct them from earlier chat replies.`); return withLead(paragraphs, context); }
  if (topics.has("places")) {
    /* Inside or outside, and the doors between them (owner decision C, 2026-11-23): what each place's design states, never a guess. */
    const placeList = facts.acceptedPlaces.map(({place}) => place);
    const sides = (place: (typeof placeList)[number]) => [...(place.setting ? [place.setting === "interior" ? "inside" : "outdoors"] : []), ...filmPassageWords(placeList, place.id)].map(words => `, ${words}`).join("");
    const sourceName = (id: string) => project.locationDescriptors?.[id]?.name ?? facts.snapshot?.question?.locationChoice?.candidates.find(row => row.id === id)?.name
      ?? (facts.snapshot?.question?.locationChoice?.selected?.id === id ? facts.snapshot.question.locationChoice.selected.name : null);
    if (film && facts.snapshot) paragraphs.push(...filmPlaceParagraphs(facts));
    else paragraphs.push(facts.acceptedPlaces.length ? `Accepted current Film places: ${facts.acceptedPlaces.map(({artifact,place}) => `${place.name} v${artifact.version}${sides(place)}${place.locationId ? `, Canvas source ${sourceName(place.locationId) ?? "a library place this film's records do not name"}` : ", no Canvas source selected"}`).join("; ")}.`
      : "No current accepted Film place was verified in the planning stage records.");
    if (facts.currentPlace) { const {artifact,place} = facts.currentPlace;
      paragraphs.push(`Current Film place proposal: ${place.name} v${artifact.version} (${artifact.status}); ${place.locationId ? `Canvas source ${sourceName(place.locationId) ?? "a library place this film's records do not name"} is selected` : "no Canvas source is selected"}. A draft is not an accepted location.`);
    } else if (facts.snapshot?.question?.binding.stage === "film-design-place") paragraphs.push("The exact current Film place proposal could not be read from its question binding; I will not substitute another version.");
    const roster = project.storyboardBoard?.casting?.filter(card => card.kind === "place" && card.officialId && card.status !== "dropped") ?? [];
    paragraphs.push(roster.length ? `References contains ${roster.length} library place${roster.length === 1 ? "" : "s"}: ${roster.map(card => `${card.name}${project.locationDescriptors?.[card.officialId!]?.image ? " (project image frozen)" : " (no project image frozen)"}`).join("; ")}.`
      : "No library places are recorded on this project's References roster.");
    paragraphs.push("Adding a reference place does not add a story scene or change the duration target. Image pixels, artistic approval of pictures and connected geography were not evaluated for this answer.");
  }
  if (topics.has("pitches")) paragraphs.push(`${artifactLabel(facts.look)}. ${facts.pitches.map(pitch => `${pitch.letter} — ${pitch.title}`).join("; ") || "No readable proposals"}.`);
  if (topics.has("preference")) paragraphs.push(facts.preference ? `Your recorded preference is ${facts.preference.letter} — ${facts.preference.title}. That is creative guidance, not formal acceptance.` : "No explicit creative preference was found in the current planning records.");
  if (topics.has("acceptance") || topics.has("preference")) {
    /* On a Film, approvals are every owner's (FR3, A1/A8); the pitch paragraph stays when the looks or a letter are asked. */
    if (film && facts.snapshot && topics.has("acceptance")) paragraphs.push(filmApprovals(facts, cut));
    if (!film || topics.has("pitches") || request.letter || !topics.has("acceptance")) {
      paragraphs.push(facts.look ? `${artifactLabel(facts.look)}: ${facts.look.status === "accepted" ? `formally accepted${facts.chosen ? ` as ${facts.chosen}` : ""}` : "not formally accepted"}; chosen direction: ${facts.chosen ?? "none"}. Proof generation and proof authorization do not accept a pitch or an image.` : "No Film Pitch acceptance record was read.");
      if (facts.acceptedLook && facts.acceptedLook.id !== facts.look?.id) paragraphs.push(`The separately retained accepted version is v${facts.acceptedLook.version}${facts.acceptedChoice ? ` (${facts.acceptedChoice})` : ""}; it does not accept the newer draft.`);
    }
  }
  if (topics.has("proofs")) {
    const letters = request.letter ? [request.letter] : ["A","B","C"] as const;
    paragraphs.push(letters.map(letter => {const c=facts.counts[letter];return `${letter}: ${c.current} completed current concept proofs${c.planned === null ? "" : ` of ${c.planned} planned`}; ${c.historical} completed historical proofs; ${c.pending} pending and ${c.failed} failed.`;}).join("\n"));
    if (request.letter && request.historical || request.latest) paragraphs.push(`Across the project, ${Object.entries(facts.counts).map(([letter,c]) => `${letter}: ${c.current} current / ${c.historical} historical`).join("; ")}. Historical images are retained evidence, not proof that another batch reused them.`);
    paragraphs.push("These are concept proofs for style and composition. They are not identity-qualified stills and do not bind the selected identity photographs. Image pixels and artist visual-review verdicts were not read for this answer; completion does not establish artistic approval.");
  }
  if (topics.has("rendered")) paragraphs.push(...filmRenderedParagraphs(facts, context.film));
  if (topics.has("authorization") || topics.has("proofs") && request.latest) {
    if(retrieved) paragraphs.push(retrieved.budgetsRead ? retrieved.budgets.length ? retrieved.budgets.map(grant=>`Recorded ${enumWords(grant.scope)} allowance${context.identities ? ` (${grant.authorizationId})` : ""}: ${enumWords(grant.status)}; maximum ${grant.effectiveMaxNewRuns}, used ${grant.usedRuns}, remaining ${grant.remainingNewRuns}; for ${grant.targets.length} exact Shot source${grant.targets.length === 1 ? "" : "s"}${context.identities ? ` (${grant.targets.join(", ")})` : ""}.`).join("\n") : "No project-scoped generation authorization was read from the existing owners." : "Current generation authorization evidence is unavailable; do not infer allowance from history.");
    const grants = request.latest ? facts.grants.slice(0,1) : facts.grants;
    paragraphs.push(grants.length ? grants.map(grant => `Recorded concept authorization for ${grant.letters?.join(", ") || "unread directions"}: ${grant.status}; maximum ${grant.effectiveMaxNewRuns ?? grant.maxNewRuns} new runs, ${grant.usedRuns} used, ${grant.remainingNewRuns ?? Math.max(0,(grant.effectiveMaxNewRuns ?? grant.maxNewRuns)-grant.usedRuns)} remaining; ${grant.completedImages ?? "unread"} completed images and ${grant.reusedImages ?? "unread"} reused images.`).join("\n") : "No saved bounded proof authorization was read. Output images alone do not establish what was authorized.");
    paragraphs.push("Each authorization covers only its named scope and exact targets; authorization does not accept a direction or image. Concept proof grants do not authorize production stills or video. Completed or approved instructions do not grant unlimited new runs. Read-only recovery and reconciling an existing Run consume no new-render allowance.");
  }
  if (topics.has("findings")) {
    const blocks=facts.findings.filter(row=>row.severity==="block"), gates=facts.findings.filter(row=>row.severity==="gate"), reports=facts.findings.filter(row=>row.severity==="report");
    paragraphs.push(`Current artifact findings: ${blocks.length} block, ${gates.length} gate, ${reports.length} report. Reports are nonblocking observations; gates require their recorded review, and blocks are technical blockers.`);
    if (facts.findings.length) paragraphs.push(facts.findings.map(row=>`${row.severity === "block" ? "Blocker" : row.severity === "gate" ? "Needs review" : "Report"}, version ${row.version}${context.identities ? ` (${row.code})` : ""}: ${row.message}`).join("\n"));
    const q=facts.snapshot?.question;
    if (q) paragraphs.push(`Current artist decision: ${q.status}; ${q.blocked ? "blocked" : "not technically blocked"}. ${q.options.map(option=>`${option.value}: ${option.blockers.length ? option.blockers.join("; ") : "no recorded choice blockers"}`).join("\n")}`);
    paragraphs.push("Artist review of the concept images remains separate from validator findings. I have not made a visual-quality or identity judgment here.");
  }
  if (topics.has("identities") || topics.has("cast") && !(film && facts.snapshot)) {
    if (!characters) paragraphs.push("The character library could not be read, so I cannot verify its selected references.");
    else {
      const ids=new Set(facts.pitches.flatMap(pitch=>pitch.cast.flatMap(person=>"characterId" in person ? [person.characterId] : [])));
      paragraphs.push([...ids].map(id=>{const person=characters.find(row=>row.id===id);return person ? `${person.name}${context.identities ? ` (${id})` : ""}: ${person.sourceArtifact ? `a library picture is selected as the source${context.identities ? ` (${person.sourceArtifact.artifactSha256})` : ""}` : "no library source picture is selected"}.` : `A person the look names${context.identities ? ` (${id})` : ""} is not in the current library.`;}).join("\n") || "No library character assignments were read.");
      paragraphs.push("Those library references are not bound to the pitch concept proofs. This answer does not inspect image pixels or certify final identity.");
    }
  }
  if (topics.has("jobs")) paragraphs.push(facts.jobs.length ? "Recorded planning jobs:\n" + facts.jobs.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).slice(0,8).map(job=>`${planningStageName(job.stage)}: ${enumWords(job.status)}${job.error ? ` — ${job.error}` : ""}${context.identities ? ` (job ${job.id})` : ""}.`).join("\n") : "No planning jobs were read in the current stage records.");
  if (topics.has("jobs")) {
    /* A render job by its Shot and stage, in words; its Run id only when asked for. */
    const renderJob = (job: NonNullable<typeof retrieved>["jobs"][number]) => {
      const shot = retrieved?.shots.find(row => row.shotId === job.shotId);
      const what = job.stage === "keyframe" ? "still" : job.stage === "clip" ? "clip" : job.kind === "planning" ? planningStageName(job.stage ?? "") : enumWords(job.stage ?? job.kind);
      return `${shot ? `Shot ${shot.index}'s ` : ""}${what} render${context.identities ? ` (Run ${job.runId})` : ""}: ${enumWords(job.status)}${job.error ? ` (${job.error})` : ""}`;
    };
    paragraphs.push(retrieved?.jobsRead ? `${retrieved.jobs.length} active project render jobs.${retrieved.jobs.length ? ` ${retrieved.jobs.map(renderJob).join("; ")}.` : ""} These are this project's own jobs only; they do not say whether the machine is idle.` : DIRECTOR_PROJECT_JOBS_UNREAD);
  }
  if (topics.has("next")) {
    const completed = currentAcceptedStages(facts);
    /* WHERE THE FILM IS, AS ITS CARD SAYS IT (FR3, A5/A12/A13): the card's own step leads; nothing here may name another. */
    if (filmStep) paragraphs.unshift(...filmStepParagraphs(filmStep));
    else if (context.film?.error) paragraphs.push(context.film.error);
    if (completed.length && !topics.has("acceptance")) paragraphs.push(`Accepted and current: ${completed.map(({stage,artifact}) => `${planningStageName(stage)} v${artifact.version}${stage === "film-look" && facts.acceptedChoice ? ` (${facts.acceptedChoice})` : ""}`).join("; ")}.`);
    const q=facts.snapshot?.question, preferred=facts.preference?.letter, c=preferred ? facts.counts[preferred] : null;
    if (filmStep && q && !filmStep.holdsQuestion && !filmStep.alsoReview?.holdsQuestion) paragraphs.push(`The Director's question open in this conversation: ${planningStageName(q.binding.stage)} version ${q.binding.artifactVersion} (${q.status}).`);
    if ((cut?.sequence || cut?.master || cut?.edit.enabled) && facts.snapshot?.state.production) {
      paragraphs.push(facts.snapshot.state.production.nextStep);
      if(q) paragraphs.push(`A separate ${planningStageName(q.binding.stage)} ${q.status} remains in planning history; it does not erase the saved cut or master.`);
    } else if (q?.status === "draft" && q.binding.stage !== "film-look") {
      const name = facts.currentPlace?.place.name ?? q.title ?? planningStageName(q.binding.stage);
      paragraphs.push(`Current review: ${name} v${q.binding.artifactVersion} (${q.status}).`);
      if (facts.currentPlace) paragraphs.push(facts.currentPlace.place.paragraph);
      if (facts.currentPlace && q.locationChoice?.selected && q.locationChoice.selected.id === facts.currentPlace.place.locationId) paragraphs.push(`${q.locationChoice.selected.name} is already selected${q.locationChoice.selected.image ? "; no new image or repeat source selection is required for this review" : "; this source has no image"}. The new decision is whether this unaccepted location design's wording and layout fit the film.`);
      if (q.blocked) paragraphs.push(q.allowedCommands.includes("request-correction") ? "Review the recorded findings and request a correction in this conversation before acceptance."
        : "Reload the current proposal and its findings before making a decision.");
      else if (q.binding.stage === "film-design-place" && !facts.currentPlace) paragraphs.push("Reload the exact location proposal before choosing its source or accepting it.");
      else if (q.locationChoice && !q.locationChoice.selected) {
        const choices = [q.allowedCommands.includes("select-location") ? "reuse a shown library location" : null, q.allowedCommands.includes("create-location") ? "create a new location record without an image" : null].filter(Boolean);
        paragraphs.push(choices.length ? `First ${choices.join(" or ")} in this conversation. The result is a new unaccepted draft for your review; it does not approve an image.` : "No location source choice is currently available; reload the current proposal.");
      } else if (q.allowedCommands.includes("accept-planning") || q.allowedCommands.includes("accept-notes")) paragraphs.push("Review this exact proposal, then accept and continue or request a correction in this conversation. No decision is made for you.");
      else paragraphs.push("Review the current proposal in this conversation; no acceptance is available from the read records.");
      if (q.nextStep) paragraphs.push(q.nextStep);
      paragraphs.push("No Shot, model job or generation is started by this factual reply.");
    } else if (!q && facts.snapshot?.state.production && completed.some(row => row.stage === "film-shots")) {
      const production=facts.snapshot.state.production;
      paragraphs.push(`${production.shots.length} production Shots; ${production.stillCount} current opening images; ${production.clipCount} current clips.`);
      const rejected=retrieved?.shots.filter(shot=>shot.manualReview?.status==="current" && shot.manualReview.verdict==="reshoot") ?? [];
      paragraphs.push(rejected.length ? `Next: revise the motion for ${rejected.map(shot=>`Shot ${shot.index} — ${shot.label}`).join(", ")} while preserving the current opening images. Discuss the proposed change here before authorizing another clip. This reply starts no generation.` : production.nextStep);
    } else {
      if (q?.status==="draft") paragraphs.push(`${c && c.current ? `Review the ${c.current} existing ${preferred} concept proofs, then ` : "Please "}${q.blocked ? "review the recorded blockers and request a correction" : "choose a valid direction or request a correction"} in this conversation. ${facts.preference ? `${facts.preference.title} is your preference, not an accepted choice. ` : ""}No decision is being made for you.`);
      /* After the question's own stage, in the table's order; with no question, the card's step above says it, and only a
         fallback with no card names the first stage still open, story notes and the look included (A5 named a later one). */
      const at = q ? facts.nextStages.findIndex(stage => stage.stage === q.binding.stage) : -1;
      /* A keyed stage with another key still open stays next, as the card keeps its step there (review, 2026-11-23: a
         place's draft named the accepted scene timing while another place waited); and an accepted stage is never "next". */
      const siblingsOpen = at >= 0 && facts.nextStages[at].keys.some(key => !key.orphaned && key.key !== q!.binding.key && key.status !== "accepted");
      const after = siblingsOpen ? [facts.nextStages[at]] : at >= 0 ? facts.nextStages.slice(at + 1) : q || !filmStep ? facts.nextStages : [];
      const next = after.find(stage => stage.keys.some(key => !key.orphaned && key.status !== "accepted")) ?? (q ? undefined : after[0]);
      if (next) paragraphs.push(`The next planning stage${q?.status==="draft" ? " after the required artist acceptance" : ""} is ${planningStageName(next.stage)}. It uses the existing planning workflow; no new Shot or generation is started by this reply.`);
      else if (!q && !filmStep) paragraphs.push("No current Film planning decision or next stage was read. I will not invent a next production action.");
    }
  }
  return withLead(paragraphs, context);
}
const withLead = (paragraphs: readonly string[], context: DirectorFactRenderContext) =>
  context.lead === false ? paragraphs.join("\n\n") : `${DIRECTOR_RECORDS_LEAD}\n\n${paragraphs.join("\n\n")}`;
