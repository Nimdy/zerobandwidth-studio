import { applyAdvisories, MOTION_PROMPT_RULES } from "@/lib/projects/prompt-advisories";
import "server-only";
import type { JsonValue } from "@/lib/receipts/types";
import { currentAcceptedPlanningArtifact } from "../artifact-store";
import { FILM_ARTIFACT_KINDS } from "../film-types";
import { filmPlanningApplies } from "../film-sources";
import { compileFilmScenePlan, validateFilmScenePlanSource, parseFilmScenePlanV1, compileFilmShotPlan, compileFilmShotPage, readFilmShotPlan, recompileFilmShotPlanV2, filmDirectorTakeFrameBounds, filmDirectorScenes,
  filmShotsPages, filmShotsRevisionView, filmShotsFixSlots, filmShotsFindingSlot, filmShotProposalRow, compileFilmShotPlanWithIds, type FilmShotPlanV1, type FilmPlanMaterial, type FilmScenePlanV1, type FilmShotsPage } from "../film-plan";
import type { PlanningFinding } from "../planning-findings";
import type { PlanningParse } from "../director-types";
import { isFilmFixNote } from "../film-fix-note";
import { composeFilmScene } from "../film-compose";
import { PlannerPageRefusal, type PlannerMergeRevision } from "../stage-kit";
import { createFilmShotProposal, filmPreviewContextOf, readFilmShotProposal, type FilmPreviewContextV1, type FilmShotProposalV1 } from "../film-shot-proposal";
import { filmCastTrainedAdapters } from "@/lib/projects/film-adapter-lane-server";
import { filmSceneInteriorFindings, filmShotRenderFindings } from "../film-shot-render-checks";
import { recordedFilmPlanMaterial, recordedFilmScenePlan, recordedFilmBlocking, filmPlanInputRefs, filmBlockingRef, FILM_SCENE_PLAN_REF } from "../film-plan-server";
import { currentFilmStageContext, registerFilmPlannerStage } from "../film-stage-kit";
import { planningInputShas, planningReferenceShas } from "../sources-server";
import { directorRunSeed } from "../partition-bars";
import { recordedCast } from "./shared";
import { filmBlockingMessagesV2, filmScenePlanMessages, filmShotsMessagesV2, filmShotsPageMessagesV2 } from "../prompts/film-plan";
import { projectFilmScenePlan } from "../film-scenes-projection-server";
import { projectFilmSceneShots } from "../film-shots-projection-server";
import { planningJsonValue } from "../staleness";
import type { PlannerStageDefinition } from "../stage-kit";
import { PLANNING_HEAD_TURNS } from "../director-types";
import { blockingSceneForSlot, compileFilmBlocking, compileFilmBlockingV2, filmBlockingAnswer, filmBlockingAnswerV2, filmBlockingGenerationSchemaV2, filmBlockingRuns, filmBlockingV2Findings,
  filmContinuityGenerationSchema, filmMeasuredPlaces, parseFilmBlocking, type FilmBlockingContext } from "../film-blocking";
import { blockingLineFindings, blockingPassageFindings, blockingUnseenFindings, continuityFindings, type FilmBlocking, type FilmBlockingV2, type FilmPlaceListingV1, type FilmSceneBlockingV2 } from "../film-continuity";
import type { FilmPlaceMeasureV1 } from "../film-place-reading";
import { filmPlaceReadingInputs, filmUnitPlaceIds, recordedFilmPlaceReadings } from "../film-place-reading-server";
import { filmPlaceListings } from "../film-place-inventory-server";

const sceneInputs: PlannerStageDefinition<unknown,null,unknown>["inputs"]=(project)=>planningInputShas(project,filmPlanInputRefs(project));
/** What a version-1 shot list read, and what a version-1 blocking read: the design and the accepted timing. */
const planInputs: typeof sceneInputs=(project)=>planningInputShas(project,[...filmPlanInputRefs(project),FILM_SCENE_PLAN_REF]);
/**
 * What a version-2 blocking reads: the design, the accepted timing, and the reading of each of its unit's places' kept
 * wide pictures (`source.film-place-reading:<placeId>`), null while a place has no usable reading, so the blocking waits.
 */
const blockingInputs: typeof sceneInputs=async(project,key)=>({...await planInputs(project,key),...await filmPlaceReadingInputs(project,filmUnitPlaceIds(project,key))});
/** A decision on a version-1 blocking (accepting an old draft, editing an accepted one) is held to what it read: no readings. */
export const filmBlockingDecisionInputs=(content:unknown)=>content&&typeof content==="object"&&(content as {version?:unknown}).version===2?blockingInputs:planInputs;
/** `film-shots@5` also reads its scene's accepted blocking, so a new blocking puts the shot list out of date. */
const shotInputs: typeof sceneInputs=(project,key)=>planningInputShas(project,[...filmPlanInputRefs(project),FILM_SCENE_PLAN_REF,filmBlockingRef(key)]);
/** A decision on a version-1 list (accepting an old draft, editing an accepted one) is held to what it read: no blocking. */
export const filmShotDecisionInputs=(content:unknown)=>{const plan=content&&typeof content==="object"?(content as {plan?:{version?:unknown}}).plan:null;return plan?.version===2?shotInputs:planInputs;};
interface ShotsMaterial {readonly material:FilmPlanMaterial;readonly plan:FilmScenePlanV1;readonly sceneId:string;readonly snapshot:FilmPreviewContextV1;readonly blocking:FilmBlocking;
  /** Each cast person's name by id, for the findings the artist reads; never sent to the Planner as a field, never stored. */
  readonly castNames?:Readonly<Record<string,string>>;
  /** What each place's picture shows, for a place whose accepted design recorded a listing (CONT-UNSEEN, #254); checks only, never sent to the Planner. */
  readonly placeListings?:Readonly<Record<string,FilmPlaceListingV1>>}
interface BlockingMaterial {readonly material:FilmPlanMaterial;readonly plan:FilmScenePlanV1;readonly sceneId:string;
  /** Each of the unit's places' readings, from the pass's recorded inputs, and the furniture each boxed more than once. */
  readonly readings:Readonly<Record<string,FilmPlaceMeasureV1>>;readonly ambiguous:Readonly<Record<string,readonly string[]>>;
  /** What each place's picture shows, for a place whose accepted design recorded a listing (#254); checks only, never sent to the Planner. */
  readonly placeListings?:Readonly<Record<string,FilmPlaceListingV1>>}
/** The picture each measured place of a blocking was read from (`film-blocking@2`), for `filmPlaceListings`. */
const blockingPictures=(blocking:FilmBlocking)=>Object.fromEntries(blocking.scenes.flatMap(scene=>"reading" in scene&&(scene as FilmSceneBlockingV2).reading?[[scene.placeId,(scene as FilmSceneBlockingV2).reading.pictureSha256] as const]:[]));
function problem(error:unknown){return error instanceof Error?error.message:String(error);}
function blockingContext(material:FilmPlanMaterial,plan:FilmScenePlanV1,sceneId:string,readings?:Readonly<Record<string,FilmPlaceMeasureV1>>):FilmBlockingContext{
  const unit=plan.scenes.find(row=>row.sceneId===sceneId);if(!unit)throw new Error("The Film blocking needs its exact accepted source scene.");
  return {unit,directorScenes:filmDirectorScenes(plan),material,...(readings?{readings}:{})};
}
/** The unit's places, as the timing sets its shots in them, each read from the recorded inputs. */
function recordedBlockingReadings(context:{readonly inputs:Readonly<Record<string,string>>},material:FilmPlanMaterial,plan:FilmScenePlanV1,sceneId:string){
  const unit=plan.scenes.find(row=>row.sceneId===sceneId);if(!unit)throw new Error("The Film blocking needs its exact accepted source scene.");
  const ids=[...new Set(filmBlockingRuns(filmDirectorScenes(plan),unit).map(run=>run.placeId))];
  return recordedFilmPlaceReadings(context,ids.map(id=>{const place=material.places.find(row=>row.id===id);if(!place)throw new Error(`The Film blocking is set in ${id}, which is not an accepted place.`);return place;}));
}
/** The keyed stages of a timed story unit: its blocking and its shot list. */
const unitKeys:NonNullable<PlannerStageDefinition<unknown,null,unknown>["keys"]>=(project)=>{const row=currentAcceptedPlanningArtifact(project.id,FILM_ARTIFACT_KINDS.scenes,"");const read=row?parseFilmScenePlanV1(row.content):null;return read?.ok&&read.value.status==="ready"?read.value.scenes.map(scene=>scene.sceneId):[];};
const describeUnit:NonNullable<PlannerStageDefinition<unknown,null,unknown>["describeKey"]>=(project,key)=>{const row=currentAcceptedPlanningArtifact(project.id,FILM_ARTIFACT_KINDS.scenes,"");const read=row?parseFilmScenePlanV1(row.content):null;
  const scene=read?.ok?read.value.scenes.find(scene=>scene.sceneId===key):null;return scene?{label:`Scene ${scene.sceneNumber}`,sceneNumber:scene.sceneNumber}:null;};
/**
 * Generation shape only. Existing readers retain the final authority over source, cross-field relations and composed words.
 * Version 2: no placement, presence, place, facet or destination (code derives them); a continuity block of ids and enums.
 */
function filmShotsGenerationSchema({material,plan,sceneId,blocking}:ShotsMaterial,page:FilmShotsPage|null=null):Readonly<Record<string,unknown>> {
  const scene=plan.scenes.find(row=>row.sceneId===sceneId);
  if(!scene)throw new Error("The Film generation schema needs its exact accepted source scene.");
  const object=(properties:Record<string,unknown>)=>({type:"object",additionalProperties:false,required:Object.keys(properties),properties});
  const text=(maxLength:number)=>({type:"string",minLength:1,maxLength});
  const values=(enumValues:readonly (string|number|null)[])=>({enum:enumValues});
  const nullable=(schema:Record<string,unknown>)=>({anyOf:[schema,{type:"null"}]});
  const ids=(entries:readonly string[],maxItems:number)=>({type:"array",maxItems:Math.min(entries.length,maxItems),items:entries.length?{type:"string",enum:entries}:text(128)});
  const propsAt=(placeIds:readonly string[])=>material.props.props.filter(prop=>placeIds.some(id=>prop.allowedPlaceIds.includes(id))).map(prop=>prop.id);
  const dialogueIds=material.notes.scenes.find(row=>row.id===sceneId)?.dialogue.map(line=>line.id)??[];
  const shot=(slots:readonly number[],props:readonly string[],continuity:Readonly<Record<string,unknown>>)=>object({
    // The reader retains its 8,000-character title limit; large repetitions are not put into decoder grammar.
    slot:values(slots),title:{type:"string",minLength:1},visual:object({
      // Fill and overhead currently have no director-offered wording. Historical parsers still read them.
      frame:{anyOf:[object({kind:values(["size"]),size:values(["wide","medium","close","detail"])}),object({kind:values(["open"]),distance:values(["extreme-wide","wide","medium"])})]},
      head:values([null,...PLANNING_HEAD_TURNS]),gazeTarget:nullable(text(120)),action:nullable(text(200)),
      // The pinned grammar parser refuses {1,2000}; the existing picture reader still enforces that exact limit.
      props:ids(props,8),words:{type:"string",minLength:1},
      motion:object({subject:nullable(text(200)),envStems:{type:"array",maxItems:2,items:text(200)},move:values(["push-in","pull-back"])}),
      lane:values(["i2v"]),
    }),continuity,dialogueLineIds:ids(dialogueIds,4096),coverageLineIds:ids(dialogueIds,4096),
  });
  if(!page){
    const placeIds=material.places.filter(place=>scene.slots.some(slot=>slot.placeId===place.id)).map(place=>place.id);
    return object({version:values([2]),sceneId:values([sceneId]),shots:{type:"array",minItems:scene.slots.length,maxItems:scene.slots.length,
      items:shot(scene.slots.map(slot=>slot.slot),propsAt(placeIds),filmContinuityGenerationSchema(blocking,material))}});
  }
  /*
   * A PAGE IS A TUPLE (`film-shots@6`): one entry per slot of the page, in order (`prefixItems`, which the pinned
   * llama.cpp converter emits as a fixed sequence, and only without `items`). Each entry holds its own slot, the props
   * of its own place, and the continuity of its own blocking scene: that scene's set-ups, zones and props only.
   */
  return object({version:values([2]),sceneId:values([sceneId]),shots:{type:"array",prefixItems:Array.from({length:page.slotCount},(_,k)=>{
    const slot=page.firstSlot+k,placeId=scene.slots[slot]?.placeId;
    if(placeId===undefined)throw new Error(`The Film shot page names slot ${slot}, which the timing does not hold.`);
    return shot([slot],propsAt([placeId]),filmContinuityGenerationSchema({...blocking,scenes:[blockingSceneForSlot(blocking,slot)]},material));
  })}});
}
/**
 * The continuity findings of a version-2 list (none for a version-1 list, which carries no states). `placeListings`: what
 * each place's picture shows where its accepted design recorded a listing (#254); without one, a place's unseen furniture
 * is its reading's, as before.
 */
function shotContinuityFindings(value:FilmShotProposalV1,material:FilmPlanMaterial,names?:Readonly<Record<string,string>>,placeListings?:Readonly<Record<string,FilmPlaceListingV1>>):PlanningFinding[]{
  const plan=value.plan;if(plan.version!==2||!plan.blocking||plan.shots.some(shot=>!shot.continuity))return [];
  const stills=Object.fromEntries(value.preview.shots.map(shot=>[shot.slot,shot.stillInstruction]));
  return continuityFindings({shots:plan.shots.map(shot=>({slot:shot.slot,title:shot.title,visual:shot.visual,continuity:shot.continuity!}))},plan.blocking,
    {stills,castIds:material.presence.people.map(person=>person.characterId),...(names?{names}:{}),
      placeFurniture:Object.fromEntries(material.places.map(place=>[place.id,place.furniture])),personForms:material.presence.people.map(person=>person.form),
      ...(placeListings&&Object.keys(placeListings).length?{placeListings}:{})});
}
/**
 * A PLAN THAT DOES NOT FILL THE FILM (owner's film, 2026-11-17: one scene the story gives no length, proposed at 192
 * frames against a 4320-frame target and offered for acceptance with only a report). When the Planner chose a length
 * and the declared lengths leave room, the miss is its own: a block, so the pass retakes with the exact numbers and
 * the artist can still accept it with a reason. Declared lengths that alone disagree with the target stay a report;
 * they are the artist's words and are never scaled. The retake is told the Director's take, the technical one since `film-scenes@5`.
 */
export function filmSceneTimingFinding(value: FilmScenePlanV1): PlanningFinding {
  if (value.status !== "conflict" || !value.target || value.totalFrames === null) return { code: "FILM-TIMING", severity: "report", path: "scenes", message: value.conflicts.join(" ") || "Some scene durations remain unresolved. Shot planning waits for explicit resolved frame budgets." };
  const proposed = value.scenes.filter((scene) => scene.timing.origin === "proposed");
  const declared = value.scenes.reduce((sum, scene) => sum + (scene.timing.origin === "declared" ? scene.durationFrames ?? 0 : 0), 0);
  const bounds = filmDirectorTakeFrameBounds(value.clock.fps), target = value.target.durationFrames;
  if (!proposed.length || declared + proposed.length * bounds.minFrames > target) return { code: "FILM-TIMING", severity: "report", path: "scenes", message: value.conflicts.join(" ") };
  return { code: "FILM-TIMING", severity: "block", path: "scenes", message: `${value.conflicts.join(" ")} Scene${proposed.length === 1 ? "" : "s"} ${proposed.map((scene) => scene.sceneNumber).join(", ")} ${proposed.length === 1 ? "has" : "have"} no declared length, so propose ${proposed.length === 1 ? "its duration" : "their durations"} to bring all scenes to exactly ${target} frames: ${target - declared} frames for ${proposed.length === 1 ? "it" : "them together"}, each shot between ${bounds.minFrames} and ${bounds.maxFrames} frames, up to 64 shots a scene.` };
}
/**
 * `film-scenes@3` (2026-11-19): the Director proposes shots of at most `FILM_DIRECTOR_TAKE_SECONDS` (6 s) and its
 * prompt says why; `@2` drafts were proposed against the rig's 16.04 s and are not reused for a new pass. Every stored
 * timing of either version, and every artist partition, still reads and validates against the technical limits.
 * `film-scenes@4` (2026-11-23, owner decision C): the timing is told each place's setting and passages (PLACES_JSON) and
 * that an inside moment happens at an inside place; a slot or scene intention inside a building at a place under open
 * sky is a block (SCENE-INSIDE-OUT), and a scene moving between places no passage joins is reported (SCENE-PASSAGE).
 * Take 7's timing set "steps inside, the warm glow of the interior" on its hillside. Checked on a new timing only.
 * `film-scenes@5` (2026-12-06, owner: "all the shots are 5.6 ... we should have some ranges here"): a shot holds as long as
 * its action needs within the technical take; only a crossing, arrival or exit stays at most 6 s, and a scene whose shots
 * all come back one length is refused (`directorVariety`). `@4` drafts are not reused.
 * `film-scenes@6` (2026-12-06, owner: "NO SHOTS should ever be below 5.6 seconds"): every shot holds at least
 * `FILM_MIN_TAKE_SECONDS`, said in the prompt and refused in a proposal (`directorFloor`). `@5` drafts are not reused.
 * `film-scenes@7` (2026-12-06, owner: "we add .6 seconds to any shot", chosen as whole seconds on screen): a shot plays
 * 5 to 19 s, every shot of a scene but its last in whole seconds (`directorWhole`); its clip is rendered 0.6 s longer for
 * the still start, which the cut skips. `@6` drafts are not reused.
 * `film-scenes@8` (2026-12-06, owner: "seems alot of standing... no real actions"): a moment told as watching, listening,
 * resting or walking is staged through a physical action with the place (`FILM_SCENES_ACTION_INSTRUCTION`), and a scene has
 * at most one shot of a person only standing or looking. `@7` drafts are not reused.
 * `film-scenes@9` (2026-12-07, owner: "the chars should always interact with the location... walking through it or doing
 * something"): every shot with a person in it has them walking through the place or acting on it; none only stands or looks.
 * `@8` drafts are not reused.
 */
export const filmSceneStage: PlannerStageDefinition<FilmPlanMaterial,null,FilmScenePlanV1> = {
  stage:"film-scenes",kind:FILM_ARTIFACT_KINDS.scenes,passVersion:"film-scenes@9",order:150,roomPass:"film-scenes",appliesTo:filmPlanningApplies,
  brain:{thinking:true,maxTokens:18000,temperature:0.7},inputs:sceneInputs,
  gather:async(context)=>recordedFilmPlanMaterial(context),messages:(material,_page,retake)=>filmScenePlanMessages(material,retake),
  parse:(answer,material)=>compileFilmScenePlan(answer,material),
  check:(value,material)=>({value,findings:[...(value.status==="ready"?[]:[filmSceneTimingFinding(value)]),...filmSceneInteriorFindings(value,material.places)]}),
  leakFields:(value)=>value.scenes.flatMap((scene,at)=>[{path:`scenes[${at}].intention`,text:scene.intention},...(scene.sequences??[]).flatMap((sequence,index)=>[{path:`scenes[${at}].sequences[${index}].title`,text:sequence.title},{path:`scenes[${at}].sequences[${index}].intention`,text:sequence.intention}])]),
  validate:(content)=>{const read=parseFilmScenePlanV1(content);return read.ok?null:read.error;},
  summary:(value)=>{const set=value.scenes.reduce((sum,scene)=>sum+(scene.sequences?.length||1),0);return `${set} scene${set===1?"":"s"} · ${value.totalFrames??"unresolved"} frames at ${value.clock.fps} fps · ${value.status}`;},
  guard:async(value)=>{try{const context=await currentFilmStageContext(value.project,value.key??"","film-scenes",sceneInputs,value.artifact),read=validateFilmScenePlanSource(value.content,recordedFilmPlanMaterial(context));return read.ok?null:read.error;}catch(error){return problem(error);}},
  project: projectFilmScenePlan,
  // Declarations retain artist partitions exactly; no balancing or duration repair runs on edit.
};
/**
 * THE BLOCKING (between the timing and the shots): for each Director scene of one story unit, where the furniture
 * stands, the line, the set-ups and each person's path (`film-continuity.ts`). The planner reasons in prose (thinking on),
 * then answers in a small grammar of the place's furniture, the cast and the slots. Keyed and fed like the shot list;
 * nothing is projected: the shot list reads it.
 */
export const filmBlockingStage: PlannerStageDefinition<BlockingMaterial,null,FilmBlockingV2> = {
  /* @1 (2026-11-19): the planner laid each place's furniture on the grid, from the place's words.
     @2 (2026-11-19): code lays it, from the reading of each place's kept wide picture (MEASURED_REFERENCE §8cu); the planner
         is told the positions as facts and chooses the line, the views and the paths among what the picture shows. @1 put
         Four Seasons take 2's farmhouse gate at the front, and "to the gate" walked her back into the house. The blocking
         waits for each place's reading as a recorded input. Version-1 blockings are read, accepted and edited as before. */
  /* @3 (2026-11-23, owner decision C): each scene's place is given with its setting and its passages to the unit's other
         places; a person going from one place into the next leaves by its passage and comes in by the passage's other
         side (BLOCK-PASSAGE), the next place opens on a view toward that door (BLOCK-ARRIVAL), and every person says which
         way the view looks as they enter and leave (`entryView`, `exitView`: planning only, MEASURED_REFERENCE §8dm,
         composed into no words). Version-1 and @2 blockings are read, accepted and edited as before. */
  stage:"film-blocking",kind:FILM_ARTIFACT_KINDS.blocking,passVersion:"film-blocking@3",order:160,roomPass:"film-blocking",appliesTo:filmPlanningApplies,
  brain:{thinking:true,maxTokens:16000,temperature:0.6},inputs:blockingInputs,keys:unitKeys,describeKey:describeUnit,
  gather:async(context)=>{const {material,plan}=recordedFilmScenePlan(context);if(plan.status!=="ready"||!plan.scenes.some(scene=>scene.sceneId===context.key))throw new Error("Resolve the exact Film scene frame budgets before blocking these scenes.");
    const {measures,ambiguous}=recordedBlockingReadings(context,material,plan,context.key);
    /* A place that cannot be blocked (its picture shows nothing, nothing for a line to run between) is refused before any planner call. */
    const measured=filmMeasuredPlaces(blockingContext(material,plan,context.key,measures));if(!measured.ok)throw new Error(measured.error);
    const placeListings=filmPlaceListings(context,Object.fromEntries(Object.entries(measures).map(([placeId,measure])=>[placeId,measure.pictureSha256])));
    return {material,plan,sceneId:context.key,readings:measures,ambiguous,placeListings};},
  messages:(value,_page,retake)=>{const measured=filmMeasuredPlaces(blockingContext(value.material,value.plan,value.sceneId,value.readings));if(!measured.ok)throw new Error(measured.error);
    return filmBlockingMessagesV2(value.material,value.plan,value.sceneId,measured.value,retake);},
  /* The decoder asks a new answer (@3) which way the view looks as each person enters and leaves; the reader takes either. */
  jsonSchema:(value)=>filmBlockingGenerationSchemaV2({...blockingContext(value.material,value.plan,value.sceneId,value.readings),entryExitViews:true}),
  parse:(answer,value)=>compileFilmBlockingV2(answer,blockingContext(value.material,value.plan,value.sceneId,value.readings)),
  /* A zone its picture's listing lacks (#254) is reported where the place's design recorded a listing: none otherwise. */
  check:(value,material)=>({value,findings:[...blockingLineFindings(value),...filmBlockingV2Findings(value,material.material,material.ambiguous),
    ...blockingUnseenFindings(value,material.placeListings,Object.fromEntries(material.material.places.map(place=>[place.id,place.name]))),
    ...blockingPassageFindings(value,material.material.places)]}),
  /*
   * A CORRECTION'S BASE, IN THE ANSWER FORM THIS PROMPT ASKS FOR (request-guidance@2): a version-2 blocking as the answer
   * it was compiled from, without code's zones and reading; a version-1 one without the furniture positions it guessed,
   * since where things stand is now the measured layout's.
   */
  revisionView:(base,value)=>{
    const row=base&&typeof base==="object"&&!Array.isArray(base)?base as {version?:unknown;scenes?:unknown}:null;
    if(row?.version===2){const answer=filmBlockingAnswerV2(base,blockingContext(value.material,value.plan,value.sceneId,value.readings));if(answer.ok)return {content:planningJsonValue(answer.value),part:null};}
    if(row?.version===1&&Array.isArray(row.scenes))return {content:planningJsonValue({...row,scenes:row.scenes.map((scene)=>{const {zones:_guessed,...rest}=scene as Record<string,unknown>;return rest;})}),
      part:"It was laid out before the places' pictures were read: the furniture positions it guessed are left out, and where things stand is PLACE_LAYOUT's."};
    return {content:base,part:null};},
  /* Ids and enums only: no words of its own reach a picture or another project. */
  leakFields:()=>[],
  validate:(content:JsonValue)=>content&&typeof content==="object"&&!Array.isArray(content)&&(content.version===1||content.version===2)&&Array.isArray(content.scenes)?null:"The Film blocking needs its scenes.",
  summary:(value)=>`${value.scenes.length} scene${value.scenes.length===1?"":"s"} blocked · ${value.scenes.reduce((n,scene)=>n+scene.setups.length,0)} set-ups · ${new Set(value.scenes.flatMap(scene=>scene.cast.map(row=>row.characterId))).size} people · placed as ${new Set(value.scenes.map(scene=>scene.placeId)).size===1?"its picture shows":"their pictures show"}`,
  /* Each version is held to what it read: a version-1 blocking to the design and the timing, a version-2 one to its places' readings too. */
  guard:async(value)=>{try{const version2=filmBlockingDecisionInputs(value.content)===blockingInputs;
    const context=await currentFilmStageContext(value.project,value.key??"","film-blocking",version2?blockingInputs:planInputs,value.artifact),{material,plan}=recordedFilmScenePlan(context);
    const readings=version2?recordedBlockingReadings(context,material,plan,value.key??"").measures:undefined;
    const read=parseFilmBlocking(value.content,blockingContext(material,plan,value.key??"",readings));return read.ok?null:read.error;}catch(error){return problem(error);}},
  /* The artist's layout, compiled again: every zone, set-up and path is held to the place, the cast and the scene's slots; a version-2 zone to its place's current reading. */
  artistEdit:async(value)=>{try{const version2=filmBlockingDecisionInputs(value.content)===blockingInputs;
    const context=await currentFilmStageContext(value.project,value.key,"film-blocking",version2?blockingInputs:planInputs,value.artifact),{material,plan}=recordedFilmScenePlan(context);
    if(version2){const ctx=blockingContext(material,plan,value.key,recordedBlockingReadings(context,material,plan,value.key).measures),answer=filmBlockingAnswerV2(value.content,ctx);if(!answer.ok)return {error:answer.error};
      const compiled=compileFilmBlockingV2(answer.value,ctx);return compiled.ok?{content:planningJsonValue(compiled.value)}:{error:compiled.error};}
    const ctx=blockingContext(material,plan,value.key),raw=value.content as unknown as FilmBlocking;
    const answer=raw&&typeof raw==="object"&&Array.isArray(raw.scenes)?filmBlockingAnswer(raw as Parameters<typeof filmBlockingAnswer>[0]):raw;
    const compiled=compileFilmBlocking(answer,ctx);return compiled.ok?{content:planningJsonValue(compiled.value)}:{error:compiled.error};
  }catch(error){return {error:problem(error)};}},
};
/** A page's answer, read against its own slots (`compileFilmShotPage`); `merge` joins the pages' rows into one list. */
interface FilmShotsPagePart { readonly page: FilmShotsPage; readonly rows: readonly unknown[]; /** Taken from the version a Fix revises, never asked of the planner. */ readonly kept?: true }
type FilmShotsPassValue = FilmShotProposalV1 | FilmShotsPagePart;
const isShotsPage=(value:FilmShotsPassValue):value is FilmShotsPagePart=>Object.hasOwn(value,"rows");
/** Only a whole list is checked, recorded or summarised: the kit merges a paged pass before it checks it. */
function wholeShotList(value:FilmShotsPassValue):FilmShotProposalV1{if(isShotsPage(value))throw new Error("A page of a Film shot list is merged into the whole list before it is checked or recorded.");return value;}
const NOT_VERSION_2="The Film shot answer must be version 2: each shot planned from the scene's blocking, with its continuity.";
/**
 * NO BREATHING IN A NEW SHOT LIST (Four Seasons take 2, 2026-11-19). The Motion step holds a clip whose words breathe
 * (prompt-advisories BREATHING, the owner's "heavy with deep breaths... kinda gross"), but the shot list let them through,
 * so six of 36 shots stopped there, and the one rendered as written showed open-mouthed breathing with steam. Asked of a
 * NEW answer only, here in the parse, so the Director rewrites the line in the same pass; a recorded list reads as it was.
 */
export function filmShotsBreathingRefusal(answer:unknown):string|null{
  const shots=answer&&typeof answer==="object"&&Array.isArray((answer as {shots?:unknown}).shots)?(answer as {shots:unknown[]}).shots:[];
  const found:string[]=[];
  shots.forEach((shot,at)=>{
    const motion=(shot as {visual?:{motion?:{subject?:unknown;envStems?:unknown}}}|null)?.visual?.motion;
    const lines=[["subject",motion?.subject],...(Array.isArray(motion?.envStems)?motion!.envStems as unknown[]:[]).map((text,index)=>[`envStems[${index}]`,text])] as [string,unknown][];
    for(const [field,text] of lines){
      if(typeof text!=="string")continue;
      const hit=applyAdvisories(text,MOTION_PROMPT_RULES).find(row=>row.code==="breathing");
      if(hit)found.push(`shots[${at}].visual.motion.${field}: "${hit.match}" renders heavy, open-mouthed breathing. Write what moves around the person instead ("The wind stirs her hair.", "Snow drifts past her.").`);
    }
  });
  return found.length?found.join(" "):null;
}
function parseShotsPage(answer:unknown,value:ShotsMaterial,page:FilmShotsPage):PlanningParse<FilmShotsPagePart>{
  if(!answer||typeof answer!=="object"||(answer as {version?:unknown}).version!==2)return {ok:false,error:NOT_VERSION_2};
  if((answer as {sceneId?:unknown}).sceneId!==value.sceneId)return {ok:false,error:"The Film shot answer names another source scene."};
  const read=compileFilmShotPage(answer,value.plan,value.material,value.blocking,page);if(!read.ok)return read;
  const breathing=filmShotsBreathingRefusal(answer);if(breathing)return {ok:false,error:breathing};
  return {ok:true,value:{page,rows:[...(answer as {shots:readonly unknown[]}).shots]}};
}
/** The slot a message about the whole list names (`shots[slot]`), or null. */
function refusedSlot(message:string):number|null{const at=/shots\[(\d+)\]/.exec(message)?.[1];return at===undefined?null:Number(at);}
/** A message about the whole list's `shots[slot]` said in the page's own terms (`shots[k] (slot n)`), or null when it names none. */
function pageRefusals(messages:readonly string[],pages:readonly FilmShotsPagePart[]):{page:number;error:string}[]|null{
  const out=new Map<number,string[]>();
  for(const message of messages){
    const slot=refusedSlot(message),part=slot===null?undefined:pages.find(row=>slot>=row.page.firstSlot&&slot<row.page.firstSlot+row.page.slotCount);
    if(slot===null||!part)return null;
    const said=message.replace(/^The Film shots: /,"").replace(/shots\[(\d+)\]/g,(_,n:string)=>`shots[${Number(n)-part.page.firstSlot}] (slot ${n})`);
    out.set(part.page.index,[...(out.get(part.page.index)??[]),said]);
  }
  return [...out].map(([page,errors])=>({page,error:errors.join(" ")}));
}
/**
 * EVERY LINE OWNED ONCE, IN SOURCE ORDER, ACROSS THE PAGES. Each page's lines are already one run (`compileFilmShotPage`);
 * the runs must follow one another and end on the last line. The first page that breaks the chain is sent back.
 */
function dialogueRefusal(pages:readonly FilmShotsPagePart[],lineIds:readonly string[]):{page:number;error:string}|null{
  let next=0;
  for(const part of pages){
    const owned=part.rows.flatMap(row=>(row as {dialogueLineIds:readonly string[]}).dialogueLineIds);
    if(!owned.length)continue;
    const at=lineIds.indexOf(owned[0]);
    if(at<next)return {page:part.page.index,error:`dialogueLineIds: ${JSON.stringify(owned[0])} is already owned by a shot on an earlier page. Every line has one owner; the lines no earlier page owns are, in order, ${JSON.stringify(lineIds.slice(next))}: own a run of them from the first, or none.`};
    if(at>next)return {page:part.page.index,error:`dialogueLineIds: ${JSON.stringify(lineIds.slice(next,at))} come before ${JSON.stringify(owned[0])} in the source and no shot owns them. Owners keep source order: own them first, on this page, before ${JSON.stringify(owned[0])}.`};
    next=at+owned.length;
  }
  return next<lineIds.length?{page:pages[pages.length-1].page.index,error:`dialogueLineIds: ${JSON.stringify(lineIds.slice(next))} are owned by no shot. Every line has one owner; the last page owns every line no earlier page owns.`}:null;
}
/**
 * A FIX CHANGES ONLY WHAT ITS CHECKS FOUND (Four Seasons take 3, 2026-11-20). Shown the version it revised, the planner
 * still rewrote 30 of 32 shots for 17 findings, renaming the very furniture the checks asked it to name ("stone bridge"
 * to "the span", "snowy path" to "frozen track"): blocks went 17 to 17 and CONT-NAMED 10 to 13. For the Director's
 * Fix (`filmShotsFixSlots`), every shot no block or gate finding named comes back exactly as the revised version had it.
 *
 * AND IT ASKS ONLY FOR WHAT IT CHANGES (2026-12-04, #230). Every page was still sent to the planner, and the answers for
 * shots no finding named were thrown away: 25 to 28 minutes a round to change 7, 4 and 1 shots of take 5. Now a page with
 * no flagged shot is not sent at all (`shotsKeptPages`).
 *
 * WHAT MAY CHANGE, read from the records and nothing guessed: the slots the version's own findings name, then those this
 * pass itself finds (a kept shot the composer refuses, whose page is then asked for; on a one-page list's retake, its new
 * findings). A Fix never moves a spoken line: each shot keeps the lines it owned and covered, the id it was stored with
 * and the speakers the artist bound.
 *
 * Null when this is not a Fix, or when the revised list no longer compiles against what is accepted now (an older form,
 * another blocking): then none of it can stand, and every page is written as before.
 */
interface ShotsFix {readonly slots:ReadonlySet<number>;readonly before:FilmShotPlanV1;readonly rows:ReadonlyMap<number,Record<string,unknown>>}
function shotsFix(value:ShotsMaterial,revising:PlannerMergeRevision|null|undefined):ShotsFix|null{
  const slots=revising?filmShotsFixSlots(revising.content,revising.findings,revising.guidance):null;if(!revising||!slots)return null;
  const before=(revising.content as {plan:FilmShotPlanV1}).plan;if(before.version!==2||before.sceneId!==value.sceneId)return null;
  const rows=before.shots.map(shot=>filmShotProposalRow(shot,2));
  return compileFilmShotPlan({version:2,sceneId:value.sceneId,shots:rows},value.plan,value.material,value.blocking).ok
    ?{slots,before,rows:new Map(before.shots.map((shot,at)=>[shot.slot,rows[at]] as const))}:null;
}
const pageSlots=(page:FilmShotsPage)=>Array.from({length:page.slotCount},(_,k)=>page.firstSlot+k);
/** Each page with no slot this Fix may change, as the revised list has it; null for a page to ask the planner for. */
function shotsKeptPages(value:ShotsMaterial,pages:readonly (FilmShotsPage|null)[],revising:PlannerMergeRevision):readonly (FilmShotsPassValue|null)[]{
  const fix=shotsFix(value,revising);
  return pages.map(page=>page&&fix&&!pageSlots(page).some(slot=>fix.slots.has(slot))?{page,rows:pageSlots(page).map(slot=>fix.rows.get(slot)!),kept:true as const}:null);
}
/** What the composer refuses in a whole list, in its words; empty when every shot composes. */
function shotListRefusals(shots:FilmShotPlanV1,value:ShotsMaterial):readonly string[]{
  const composed=composeFilmScene({shots,scenePlan:value.plan,material:value.material,artifactId:`film.shots:${shots.sceneId}`,runSeed:value.snapshot.runSeed,
    names:value.snapshot.names,referenceSha256ByCharacter:value.snapshot.wardrobeReferenceSha256ByCharacter,trainedAdapters:value.snapshot.trainedAdapters});
  return composed.ok?[]:composed.errors.map(row=>row.message);
}
/**
 * The list a Fix makes of the planner's rows: the revised list, its changing slots taken from the new answer. A kept shot
 * that can no longer be composed is taken from the new answer when there is one; otherwise the refusals are returned and
 * its page is asked for.
 */
function fixedShots(fix:ShotsFix,written:ReadonlyMap<number,unknown>,value:ShotsMaterial):{readonly ok:true;readonly value:FilmShotPlanV1}|{readonly ok:false;readonly errors:readonly string[]}{
  const stored=fix.before.shotIds==="stored",changing=new Set(fix.slots);
  const speakers=new Map(fix.before.shots.flatMap(shot=>shot.dialogue.flatMap(line=>line.speakerBinding.origin==="artist"?[[line.line.id,line.speakerBinding] as const]:[])));
  for(;;){
    const shots=fix.before.shots.map(shot=>{
      const before=fix.rows.get(shot.slot)!,row=changing.has(shot.slot)?written.get(shot.slot) as Record<string,unknown>|undefined:undefined;
      return {...(row?{...row,dialogueLineIds:before.dialogueLineIds,coverageLineIds:before.coverageLineIds}:before),...(stored?{id:shot.id}:{})};
    });
    const plan=(stored?compileFilmShotPlanWithIds:compileFilmShotPlan)({version:2,sceneId:value.sceneId,shots},value.plan,value.material,value.blocking);
    let errors:readonly string[];
    if(!plan.ok)errors=[plan.error];
    else{
      const bound=speakers.size?{...plan.value,shots:plan.value.shots.map(shot=>({...shot,dialogue:shot.dialogue.map(line=>({...line,speakerBinding:speakers.get(line.line.id)??line.speakerBinding}))}))}:plan.value;
      errors=shotListRefusals(bound,value);if(!errors.length)return {ok:true,value:bound};
    }
    const refused=errors.flatMap(error=>{const slot=refusedSlot(error);return slot!==null&&!changing.has(slot)&&written.has(slot)?[slot]:[];});
    if(!refused.length)return {ok:false,errors};
    for(const slot of refused)changing.add(slot);
  }
}
/**
 * THE PAGES, JOINED INTO ONE LIST (`film-shots@6`): the same compile and the same composer as a one-page answer, so the
 * recorded proposal is whole-unit and every reader, guard, edit and projection reads it unchanged. A line owned twice or
 * by no one, or a shot the composer refuses, sends its page back with the refusal (`PlannerPageRefusal`); a page a Fix had
 * kept is asked for the same way.
 */
function mergeShotPages(parts:readonly FilmShotsPassValue[],value:ShotsMaterial,revising?:PlannerMergeRevision|null):FilmShotProposalV1{
  const pages=parts.map(part=>{if(!isShotsPage(part))throw new Error("A paged Film shot pass merges only its pages.");return part;});
  const refuse=(errors:readonly string[]):never=>{const sent=pageRefusals(errors,pages);if(sent)throw new PlannerPageRefusal(sent);throw new Error(errors.join(" "));};
  const fix=shotsFix(value,revising);let shots:FilmShotPlanV1;
  if(fix){
    const written=new Map(pages.flatMap(part=>part.kept?[]:part.rows.map(row=>[(row as {slot:number}).slot,row] as const)));
    const fixed=fixedShots(fix,written,value);shots=fixed.ok?fixed.value:refuse(fixed.errors);
  }else{
    const lineIds=value.material.notes.scenes.find(row=>row.id===value.sceneId)?.dialogue.map(line=>line.id)??[];
    const dialogue=dialogueRefusal(pages,lineIds);if(dialogue)throw new PlannerPageRefusal([dialogue]);
    const plan=compileFilmShotPlan({version:2,sceneId:value.sceneId,shots:pages.flatMap(part=>part.rows)},value.plan,value.material,value.blocking);
    shots=plan.ok?plan.value:refuse([plan.error]);
    const refused=shotListRefusals(shots,value);if(refused.length)refuse(refused);
  }
  const proposal=createFilmShotProposal(shots,value.plan,value.material,value.snapshot);if(!proposal.ok)throw new Error(proposal.error);
  return proposal.value;
}
/** A one-page Fix keeps the shots its checks did not name too; the planner's own list stands when that cannot be composed. */
function keepRevisedShots(passValue:FilmShotsPassValue,value:ShotsMaterial,revising:PlannerMergeRevision):FilmShotsPassValue{
  const fix=shotsFix(value,revising);if(!fix)return passValue;
  const written=new Map(wholeShotList(passValue).plan.shots.map(shot=>[shot.slot,filmShotProposalRow(shot,2)] as const)),fixed=fixedShots(fix,written,value);
  const proposal=fixed.ok?createFilmShotProposal(fixed.value,value.plan,value.material,value.snapshot):null;
  return proposal?.ok?proposal.value:passValue;
}
/**
 * `film-shots@6` (2026-11-19): a unit of more than `FILM_SHOTS_PAGE_SLOTS` shots is written a page at a time
 * (`filmShotsPages`), each page asked only for its slots under a tuple grammar, read on its own, and joined into one
 * whole-unit proposal that is checked once. A unit of up to that many is one page, read exactly as before. The still
 * is drawn at each person's start zone (the prompt's opening-frame sentence).
 * `film-shots@16` (2026-12-06, owner: "continue from a shot... AI director or manual"): the prompt says what a
 * `continuous` cut on the shot before's own set-up does: the built Shot opens on that shot's last frame and carries the
 * take on (`filmShotContinuesPrevious`). `@15` drafts are not reused.
 * `film-shots@17` (2026-12-07, owner: "the chars should always interact with the location"; "should not say things like walking
 * fast slowly"): the prompt says the person always walks through the place or does something with it, and a subject line
 * that only stands, waits, looks or listens (IDLE), gives the person a speed (PACE) or names breathing (BREATH) is a block
 * on the written list (`filmShotRenderFindings`). `@16` drafts are not reused.
 */
export const filmShotsStage: PlannerStageDefinition<ShotsMaterial,FilmShotsPage|null,FilmShotsPassValue> = {
  /* @7 (2026-11-19): a pause is written as what still moves, and a centred person's gaze goes in the words (Four Seasons take 2's first paged list was refused on both, 29 min lost).
     @8 (2026-11-19): no breath or breathing; @7's own example ("Her breath clouds…") put open-mouthed breathing in take 2's clips.
     @9 (2026-11-19): a shot keeps its scene's light; take 2's shot 28 ("as the evening dark settles") faded to black over her.
     @10 (2026-11-20): a scene ends on its people leaving by their exit, never on the empty place after; take 2 ended every season on an empty hold (9, 18, 27, 36) and played as four vignettes.
     @11 (2026-11-20): the forbidden motion words are listed, and a direction is given by the place; take 3's list failed whole twice, on "past the lens" and then "away from the camera". A forbidden word is now a MOTION-WORD block on the written list, not a refusal of its page.
     @12 (2026-11-20): the Director's Fix of a paged list keeps every shot its checks did not name exactly as revised (shotsFix); take 3's Fix rewrote 30 of 32 shots and renamed the furniture it was asked to name.
     @13 (2026-11-20): furniture is named in its own words, never a synonym; take 3's Fix rounds kept writing "base ledge" for "stone step" and "timber entrance" for "heavy timber door", and CONT-NAMED stuck at 9.
     @14 (2026-11-21, §8de): with anyone in frame, the words are about the people and never describe the place on its own; take 5 wrote 21 such sentences in 15 of 36 shots, and the stills drew a gate and wall, a cairn and a boardwalk the pictures lack (PLACE-DESCRIBED).
     @15 (2026-11-23, owner decision C): going through a door is the last shot in the place left, at its passage furniture, and the next shot opens in the place it leads into; an outdoor shot never says what is inside (take 7 wrote the room and the fire into its hillside). Each blocking scene's place carries its setting and passages. INSIDE-OUT's message names the inside a passage joins to the place; its block and words are unchanged. No composer change: every recorded list composes byte for byte. */
  stage:"film-shots",kind:FILM_ARTIFACT_KINDS.shots,passVersion:"film-shots@17",order:170,roomPass:"film-shots",appliesTo:filmPlanningApplies,
  brain:{thinking:true,maxTokens:20000,temperature:0.8},inputs:shotInputs,keys:unitKeys,describeKey:describeUnit,
  gather:async(context)=>{const {material,plan}=recordedFilmScenePlan(context);if(plan.status!=="ready"||!plan.scenes.some(scene=>scene.sceneId===context.key))throw new Error("Resolve the exact Film scene frame budgets before planning these shots.");
    const blocking=recordedFilmBlocking(context,material,plan,context.key),cast=(await recordedCast(context)).characters;
    /* film-panel@8: the cast's finalized trained adapters, recorded with the list so its words recompose byte for byte (`filmShotAdapterLane`). */
    const trainedAdapters=filmCastTrainedAdapters(cast.map(row=>row.id));
    /* What each measured place's picture shows, where its accepted design recorded a listing (CONT-UNSEEN, #254). */
    const placeListings=filmPlaceListings(context,blockingPictures(blocking));
    return {material,plan,sceneId:context.key,blocking,castNames:Object.fromEntries(cast.map(row=>[row.id,row.name])),placeListings,snapshot:{runSeed:directorRunSeed(context.projectId),names:cast.map(row=>row.name),wardrobeReferenceSha256ByCharacter:await planningReferenceShas(),
      ...(trainedAdapters.length?{trainedAdapters}:{})}};},
  pages:(value)=>filmShotsPages(value.plan,value.sceneId)??[null],
  messages:(value,page,retake)=>page?filmShotsPageMessagesV2(value.material,value.plan,value.sceneId,value.blocking,page,retake):filmShotsMessagesV2(value.material,value.plan,value.sceneId,value.blocking,retake),
  jsonSchema:(value,page)=>filmShotsGenerationSchema(value,page??null),
  parse:(answer,value,page)=>{
    if(page)return parseShotsPage(answer,value,page);
    if(!answer||typeof answer!=="object"||(answer as {version?:unknown}).version!==2)return {ok:false,error:NOT_VERSION_2};
    const plan=compileFilmShotPlan(answer,value.plan,value.material,value.blocking);if(!plan.ok)return plan;if(plan.value.sceneId!==value.sceneId)return {ok:false,error:"The Film shot answer names another source scene."};
    const breathing=filmShotsBreathingRefusal(answer);if(breathing)return {ok:false,error:breathing};
    return createFilmShotProposal(plan.value,value.plan,value.material,value.snapshot);},
  merge:mergeShotPages,keptPages:shotsKeptPages,keepRevised:keepRevisedShots,
  /* A correction's base, shown to each page as its own slots of the list (`filmShotsRevisionView`), every slot on a one-page pass. */
  revisionView:(base,value,page,revising)=>{const fix=shotsFix(value,revising),view=filmShotsRevisionView(base,page,fix?.slots??null);
    return page&&isFilmFixNote(revising?.guidance)?{...view,covers:path=>{const slot=filmShotsFindingSlot(base,path);return slot===null||pageSlots(page).includes(slot);}}:view;},
  /*
   * The composer's notes are reports; what the render is measured to fail on is a block, and the Director writes the shot
   * again (film-shot-render-checks). So is a break in the chain of states (film-continuity): a jump in position, a crossed
   * line, a jump cut, a person who is not there, a zone the still never names. A paged list is checked once, whole.
   */
  check:(passValue,material)=>{const value=wholeShotList(passValue);return {value,findings:[...value.preview.notes.map(note=>({code:note.code,severity:"report" as const,path:"preview",message:note.message})),...filmShotRenderFindings(value,material.material),...shotContinuityFindings(value,material.material,material.castNames,material.placeListings)]};},
  /* A run made only of the film's own furniture, lights and prop words is its own vocabulary, not a leak (take 5, 2026-11-21). */
  ownNames:(material)=>[...material.material.places.flatMap(place=>[...place.furniture,...place.practicalLights]),...material.material.props.props.map(prop=>prop.phrase)],
  leakFields:(passValue)=>wholeShotList(passValue).plan.shots.flatMap((shot,at)=>[{path:`shots[${at}].visual.words`,text:shot.visual.words},...(shot.visual.motion.subject?[{path:`shots[${at}].visual.motion.subject`,text:shot.visual.motion.subject}]:[]),...shot.visual.motion.envStems.map((text,index)=>({path:`shots[${at}].visual.motion.envStems[${index}]`,text}))]),
  validate:(content:JsonValue)=>content&&typeof content==="object"&&!Array.isArray(content)&&content.version===1&&content.plan&&content.preview?null:"The Film shots need the recorded plan and exact preview.",
  summary:(passValue)=>{const value=wholeShotList(passValue);return `${value.plan.shots.length} shots · ${value.plan.durationFrames} frames · ${value.plan.shots.reduce((n,shot)=>n+shot.dialogue.length,0)} unvoiced lines`;},
  guard:async(value)=>{try{const context=await currentFilmStageContext(value.project,value.key??"","film-shots",filmShotDecisionInputs(value.content),value.artifact),{material,plan}=recordedFilmScenePlan(context),read=readFilmShotProposal(value.content,plan,material);
    if(!read.ok)return read.error;if(read.value.plan.sceneId!==value.key)return "The Film shot key differs from its source scene.";
    if(read.value.plan.version===2&&read.value.plan.blockingSha256!==context.inputs[filmBlockingRef(value.key??"")])return "This shot list was planned from another blocking than the scene's accepted one. Plan the shots again from the accepted blocking.";
    return null;}catch(error){return problem(error);}},
  artistEdit:async(value)=>{try{const context=await currentFilmStageContext(value.project,value.key,"film-shots",filmShotDecisionInputs(value.content),value.artifact),{material,plan}=recordedFilmScenePlan(context);
    const old=readFilmShotProposal(value.artifact?.content,plan,material);if(!old.ok)return {error:old.error};
    const raw=value.content as unknown as FilmShotProposalV1;
    /* A version-2 edit is compiled again against the accepted blocking, so the derived picture follows an edited continuity. */
    const edited=raw?.plan?.version===2?recompileFilmShotPlanV2(raw.plan,plan,material,recordedFilmBlocking(context,material,plan,value.key)):readFilmShotPlan(raw.plan,plan,material);if(!edited.ok)return {error:edited.error};
    const rebuilt=createFilmShotProposal(edited.value,plan,material,filmPreviewContextOf(old.value.preview));
    return rebuilt.ok?{content:planningJsonValue(rebuilt.value)}:{error:rebuilt.error};
  }catch(error){return {error:problem(error)};}},
  project:projectFilmSceneShots,
};
/** No side-effect registration. Offered only when the complete Film UI path is enabled. */
export function registerFilmPlanStages():()=>void {
  const off=[registerFilmPlannerStage(filmSceneStage),registerFilmPlannerStage(filmBlockingStage,{decisionInputs:filmBlockingDecisionInputs}),registerFilmPlannerStage(filmShotsStage,{decisionInputs:filmShotDecisionInputs})];
  return()=>off.forEach(fn=>fn());
}
