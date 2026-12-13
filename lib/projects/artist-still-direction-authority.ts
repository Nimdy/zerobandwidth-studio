import "server-only";
import { stableJsonSha256 } from "@/lib/comfy/template-parity";
import { frozenFullBodyArtifact, isValidCharacterSourceArtifact } from "./character-source";
import { stillCompositionLine, parseStillDirection, MAX_STILL_DIRECTION_INPUTS, type StillDirection, type StillDirectionContent, type StillDirectionDraft, type StillDirectionInput, type StillReferenceView } from "./artist-still-direction";
import type { ComfyRef, Project, Shot } from "./types";
import { LOCATION_ANGLE_KINDS, type LocationAngleKind, type LocationAngleSide } from "./location-angles";
import { isLocationCoverageId } from "./location-coverage";
import { STILL_LOCATION_VIEWS, isStillLocationView, stillLocationViewLabel, stillLocationViewPhrase, type PlannedStillLocationView, type StillLocationViewId } from "./still-location-view";
import { storyboardStillFinishClause } from "./storyboard-style-contract";
import { journeyPreviousInScene } from "@/lib/continuity/plan";

/** A still direction input that cannot be resolved; its message is written for the artist (P0 #18). */
export class StillDirectionInputError extends Error {
  constructor(message: string) { super(message); this.name = "StillDirectionInputError"; }
}

export function stillDirectionRevision(content: StillDirectionContent): string {
  return stableJsonSha256({version:content.version,exactInstruction:content.exactInstruction,inputs:content.inputs,
    treatment:content.treatment,compositionText:content.compositionText,subjectText:content.subjectText});
}
function sameRef(a:ComfyRef|null|undefined,b:ComfyRef):boolean {
  return !!a && a.filename===b.filename && a.subfolder===b.subfolder && a.type===b.type;
}
export interface StillIdentityOption {
  characterId:string;name:string;description:string;
  views:{view:StillReferenceView;ref:ComfyRef;sha256:string;byteLength:number}[];
}
export function stillIdentityOptions(project:Project,shot:Shot):StillIdentityOption[] {
  return (shot.castMemberIds??[]).map(characterId=>{
    const descriptor=project.castDescriptors?.[characterId];
    const views:StillIdentityOption["views"]=[];
    const source=descriptor?.sourceArtifact;
    if(isValidCharacterSourceArtifact(source)) views.push({view:"source",ref:source.ref,sha256:source.artifactSha256,byteLength:source.byteLength});
    for(const view of ["body","side","back"] as const){
      const artifact=view==="body"?frozenFullBodyArtifact(descriptor):descriptor?.viewArtifacts?.[view];
      if(artifact) views.push({view,...artifact});
    }
    return {characterId,name:descriptor?.name??characterId,description:descriptor?.description??"",views};
  });
}
/** Only selected, frozen source facts can invalidate accepted art direction. */
export function stillDirectionInputConflict(project:Project,shot:Shot,value:StillDirection):string|null {
  const direction=parseStillDirection(value);
  if(!direction || stillDirectionRevision(direction)!==direction.revision) return "The accepted still direction is invalid. Review its exact instructions again.";
  const cast=shot.castMemberIds??[];
  const selected=direction.inputs.flatMap(i=>i.origin.kind==="character"?[i.origin.characterId]:[]);
  const landing=direction.inputs.find(i=>i.origin.kind==="landing")?.origin;
  if(landing?.kind==="landing" && selected.length===0){
    /*
     * A LANDING MAY CARRY ITS CAST IN THE PICTURE IT EDITS. Its still is the
     * opening's still with one change (§8bw), and the measured edit bound that
     * one picture and no reference; a second picture of the same person invites
     * a second figure (the model ADDS rather than transforms, §8ag). So a
     * landing with no identity reference is held to the opening holding the
     * same cast, which is what put that person in the picture -- and one whose
     * opening holds somebody cannot claim to hold nobody.
     */
    const theirs=project.shots.find(s=>s.id===landing.shotId)?.castMemberIds??[];
    if(theirs.length!==cast.length || cast.some(id=>!theirs.includes(id)))
      return "This landing edits the still of the shot before it, and that shot holds different people. Give both shots the same cast, or choose an identity reference for each cast member.";
  } else if(cast.length!==selected.length || cast.some(id=>!selected.includes(id))) return "The Shot cast changed. Choose the identity references and review the still direction again.";
  for(const input of direction.inputs){
    if(input.origin.kind==="character"){
      const origin=input.origin;
      const source=stillIdentityOptions(project,shot).find(c=>c.characterId===origin.characterId)?.views.find(v=>v.view===origin.view);
      if(!source || !sameRef(source.ref,input.ref) || source.sha256!==input.sha256 || source.byteLength!==input.byteLength)
        return "A chosen character reference changed. Review the new reference before rendering.";
    } else if(input.origin.kind==="drawing"){
      const origin=input.origin;
      const panel=project.storyboardBoard?.panels.find(p=>p.id===origin.panelId);
      if(shot.storyboardPanelId!==origin.panelId || panel?.art?.runId!==origin.runId || !sameRef(panel?.art?.ref,input.ref))
        return "The chosen drawing changed. Review the composition image again.";
    } else if(input.origin.kind==="location" && input.origin.view===undefined){
      const location=stillLocationOption(project,input.origin.locationId);
      if(!location || !sameRef(location.ref,input.ref) || location.sha256!==input.sha256 || location.byteLength!==input.byteLength)
        return "The chosen location image changed. Review the place again.";
    } else if(input.origin.kind==="location"){
      /*
       * A KEPT ANGLE IS HELD TO ITS OWN FROZEN BYTES, never to the wide's
       * (2026-11-17): the place's picture beside it may stand unchanged while
       * the view this still binds is gone or another picture.
       */
      const view=input.origin.view!;
      const location=stillLocationOption(project,input.origin.locationId);
      /* A slot reads as it always did ("the Closer view"); a coverage view says what it looks toward. */
      const phrase=isStillLocationView(view)?`${stillLocationViewLabel(view)} view`:stillLocationViewPhrase(view,location??project.locationDescriptors?.[input.origin.locationId]);
      if(!location) return `The place whose ${phrase} this still uses is no longer on the board with a frozen picture. Review the place again.`;
      const picture=stillLocationPicture(location,view);
      if(!picture) return `This still uses the ${phrase} of ${location.name}, which this project no longer holds. Choose the place's view again.`;
      if(!sameRef(picture.ref,input.ref) || picture.sha256!==input.sha256 || picture.byteLength!==input.byteLength)
        return `The ${phrase} of ${location.name} changed. Review the place again.`;
    } else if(input.origin.kind==="landing"){
      /*
       * A LANDING STAYS BOUND TO ITS OPENING, unlike a plate. Redrawing the
       * opening's still, clearing it, or moving another shot between them makes
       * this edit describe a picture the cut no longer holds.
       */
      const origin=input.origin;
      const opening=journeyPreviousInScene(project,shot);
      if(!opening || opening.id!==origin.shotId)
        return "The shot this landing's still edits no longer comes before it in its scene. Choose its composition again.";
      if(!opening.keyframe || (opening.keyframeRunId??null)!==origin.runId || !sameRef(opening.keyframe,input.ref))
        return `The still of “${opening.label}” that this landing edits has been redrawn since. Bind the landing again from its new still.`;
    } else if(input.origin.shotId!==shot.id) return "The chosen plate belongs to another Shot.";
    // A plate is deliberately frozen at acceptance. Later adoption never swaps it.
  }
  return null;
}
/**
 * One kept view of a board place, as frozen on the project: what a still names as its `view`. A slot view is named by
 * its slot and carries exactly the fields it always had; a COVERAGE view (2026-11-18) is named by its id and also says
 * its kind and what it looks toward, so the panel can say which it is.
 */
export interface StillLocationViewOption {view:StillLocationViewId;ref:ComfyRef;sha256:string;byteLength:number;runId:string;
  kind?:LocationAngleKind;toward?:string;from?:LocationAngleSide|null}
export interface StillLocationOption {
  locationId:string;name:string;ref:ComfyRef;sha256:string;byteLength:number;
  /** Only where the project holds kept views of the place (slots first, then coverage), so every other place's options hash as before. */
  views?:StillLocationViewOption[];
}
const SHA256=/^[a-f0-9]{64}$/;
/** The frozen kept angles of one place, in the angles' order; only well-formed entries, exactly as frozen. */
function frozenLocationViews(snap:NonNullable<Project["locationDescriptors"]>[string]):StillLocationViewOption[]{
  const out:StillLocationViewOption[]=[];
  for(const view of STILL_LOCATION_VIEWS){
    const frozen=snap.views?.[view];
    if(!frozen?.ref || typeof frozen.artifactSha256!=="string" || !SHA256.test(frozen.artifactSha256)
      || !Number.isSafeInteger(frozen.byteLength) || frozen.byteLength<=0 || typeof frozen.runId!=="string" || !frozen.runId) continue;
    out.push({view,ref:frozen.ref,sha256:frozen.artifactSha256,byteLength:frozen.byteLength,runId:frozen.runId});
  }
  /* Then the frozen coverage views, in the order the project froze them; only well-formed entries, exactly as frozen. */
  const seen=new Set<string>();
  for(const frozen of snap.coverage??[]){
    if(!frozen?.ref || !isLocationCoverageId(frozen.id) || seen.has(frozen.id) || frozen.runId!==frozen.id || typeof frozen.artifactSha256!=="string" || !SHA256.test(frozen.artifactSha256)
      || !Number.isSafeInteger(frozen.byteLength) || frozen.byteLength<=0 || !(LOCATION_ANGLE_KINDS as readonly string[]).includes(frozen.kind) || typeof frozen.toward!=="string") continue;
    seen.add(frozen.id);
    out.push({view:frozen.id,ref:frozen.ref,sha256:frozen.artifactSha256,byteLength:frozen.byteLength,runId:frozen.runId,kind:frozen.kind,toward:frozen.toward,from:frozen.from??null});
  }
  return out;
}
export function stillLocationOptions(project:Project):StillLocationOption[]{
  const cards=(project.storyboardBoard?.casting??[]).filter(card=>card.kind==="place"&&typeof card.officialId==="string"&&card.officialId);
  const out:StillLocationOption[]=[];
  for(const card of cards){
    const snap=project.locationDescriptors?.[card.officialId!];
    if(!snap?.image || typeof snap.artifactSha256!=="string" || !SHA256.test(snap.artifactSha256)
      || !Number.isSafeInteger(snap.byteLength) || (snap.byteLength??0)<=0) continue;
    const views=frozenLocationViews(snap);
    out.push({locationId:card.officialId!,name:snap.name||card.name,ref:snap.image,sha256:snap.artifactSha256,byteLength:snap.byteLength!,...(views.length?{views}:{})});
  }
  return out;
}
export function stillLocationOption(project:Project,locationId?:string){
  const all=stillLocationOptions(project);
  if(locationId) return all.find(entry=>entry.locationId===locationId)??null;
  return all.length===1?all[0]:null;
}
/** The picture a location input names: its kept view (a slot or a coverage view) when it names one, else its wide. Null when the project holds neither. */
export function stillLocationPicture(location:StillLocationOption,view?:StillLocationViewId|null):{ref:ComfyRef;sha256:string;byteLength:number}|null{
  if(!view) return {ref:location.ref,sha256:location.sha256,byteLength:location.byteLength};
  return location.views?.find(entry=>entry.view===view)??null;
}
/**
 * THE STILL A LANDING EDITS: the shot before this one in its scene, when a Run
 * drew its current still (`journeyPreviousInScene`). A still with no Run (an
 * upload) is no landing's opening: the direction binds the Run as well as the
 * bytes.
 */
export function stillLandingOption(project:Pick<Project,"shots">,shot:Pick<Shot,"id"|"sceneNumber">):{ref:ComfyRef;shotId:string;runId:string;label:string}|null{
  /* A partial project (a probe, a fixture) with no shot list has no opening to offer. */
  const opening=Array.isArray(project.shots)?journeyPreviousInScene(project,shot):null;
  if(!opening?.keyframe || !opening.keyframeRunId) return null;
  return {ref:opening.keyframe,shotId:opening.id,runId:opening.keyframeRunId,label:opening.label};
}
export function stillDirectionOptions(project:Project,shot:Shot){
  const panel=project.storyboardBoard?.panels?.find(p=>p.id===shot.storyboardPanelId);
  const look=project.storyboardBoard?.styleContract??project.styleContract;
  const palette=project.storyboardBoard?.treatmentCard?.palette.map(c=>`${c.hex}: ${c.role}`).join("; ")??"";
  const projectTreatment=look ? [look.tags,look.filmLook,look.world,look.staging,look.light,look.styleTags,storyboardStillFinishClause(look.finish),palette].filter(v=>typeof v==="string"&&v.trim()).join("\n\n") : palette;
  const locations=stillLocationOptions(project);
  /* Only where there is one, so every other shot's options and source proof hash as before. */
  const landing=stillLandingOption(project,shot);
  return {identities:stillIdentityOptions(project,shot),
    drawing:panel?.art?{ref:panel.art.ref,panelId:panel.id,runId:panel.art.runId}:null,
    plate:shot.keyframe?{ref:shot.keyframe,shotId:shot.id,runId:shot.keyframeRunId??null}:null,
    location:stillLocationOption(project),
    locations,
    ...(landing?{landing}:{}),
    projectTreatment};
}
export function stillDirectionExpected(project:Project,shot:Shot):string {
  return stableJsonSha256({projectId:project.id,shotId:shot.id,direction:shot.stillDirection??null,
    options:stillDirectionOptions(project,shot),cast:shot.castMemberIds??[],prompt:shot.prompt,
    seed:shot.seed,width:shot.width,height:shot.height});
}
/**
 * `planned` is the Director's locations plan for this shot, as the server read
 * it (`plannedStillLocationViewFor`). It only ever picks WHICH PICTURE of the
 * place this draft already binds: a kept angle the project holds for the
 * shot's part of the place, or the wide. It never chooses a place the draft
 * would not choose, and never adds a word to the instruction.
 */
export function initialStillDirectionDraft(project:Project,shot:Shot,planned?:PlannedStillLocationView|null):StillDirectionDraft {
  const accepted=parseStillDirection(shot.stillDirection);
  if(accepted){
    const composition=accepted.inputs.find(i=>i.role==="composition");
    return {version:1,composition:{source:composition?.origin.kind==="drawing"?"drawing":composition?.origin.kind==="plate"?"accepted-plate":composition?.origin.kind==="location"?"location":composition?.origin.kind==="landing"?"landing":"words",text:accepted.compositionText,
      ...(composition?.origin.kind==="location"?{locationId:composition.origin.locationId,...(composition.origin.view?{view:composition.origin.view}:{})}:{})},
      identities:accepted.inputs.flatMap(i=>i.origin.kind==="character"?[{characterId:i.origin.characterId,view:i.origin.view}]:[]),
      subjectText:accepted.subjectText,treatment:accepted.treatment,exactInstruction:accepted.exactInstruction};
  }
  // Legacy words are visible and editable; no old private composer is replayed here.
  const identities=stillIdentityOptions(project,shot).map(c=>({characterId:c.characterId,
    view:shot.conditionedReferenceView==="body"?"body" as const:"source" as const}));
  const sole=stillLocationOption(project);
  /*
   * A FILM SHOT KNOWS ITS PLACE (owner's film, 2026-11-18: two places on the board, so every still was drafted from
   * words alone and the planned views of a place could never reach one). A board with several places names none for an
   * ordinary shot; a shot of the Director's shot list was planned in one of them, so its draft uses that place, and its
   * planned view where the project holds one. Nothing is picked for the artist that the accepted shot list did not.
   */
  const location=sole ?? (planned ? stillLocationOption(project,planned.locationId) : null);
  /*
   * THE PLACE NOW FITS BESIDE TWO PEOPLE (2026-09-19).
   *
   * This read `identities.length<2`, because the direction refused a third
   * image -- so a two-hander silently lost its location and the room came from
   * words alone. `MAX_STILL_DIRECTION_INPUTS` is 3 since the three-reference
   * klein graphs shipped, and Image 1 stays the place, so the budget is what
   * decides here rather than a hardcoded two.
   */
  const useLocation=!!location && identities.length+1<=MAX_STILL_DIRECTION_INPUTS;
  /**
   * THE DRAFT'S INSTRUCTION IS THE SHOT PROMPT, VERBATIM. Do not compose here.
   *
   * On 2026-09-19 I changed this to compose the naming lines
   * ("Use Image 1 for subject 1's identity…") because a two-character still had
   * rendered both people AS FRAMED PICTURES on a table, captioned "Bandwith",
   * and its bound instruction never said what its two references were. The
   * reasoning was sound and the encoder supports it: `TextEncodeQwenImageEditPlus`
   * prepends "Picture 1: <img>Picture 2: <img>" itself and its system template
   * says to "maintain consistency with the original input".
   *
   * FIVE ARMS OF THE SAME FIVE-SHOT SCENE SAY IT MAKES THINGS WORSE. Same package,
   * same graph, same seeds; only the instruction differed.
   *
   *   A  prompt verbatim, no naming lines   1 bad shot of 5 (the framed pictures)
   *   B  naming lines                       2 of 5: the wide LOST a character, and
   *   C  naming lines, names removed        a close-up grew a sign on the table
   *   D  naming lines + stated height       same two, 3 of 3 reproducible
   *   E  naming lines, treatment line cut   same two again
   *
   * The wide shot lost the same character in B, C, D and E and never in A. The
   * likely mechanism is the one the naming lines were meant to fix, turned around:
   * this model is already primed to draw picture-like objects by the encoder's own
   * "Picture N" preamble, and an instruction that talks about "Image 1" compounds
   * it -- into a framed picture, a sign, a monitor, or a person rendered as a
   * reference rather than placed in the room.
   *
   * So the instruction stays the artist's words. The framed-picture failure in A
   * is real but intermittent (1 of 2 two-character shots), and trading it for two
   * reproducible failures is a bad trade. See MEASURED_REFERENCE §8k.
   */
  const source = useLocation ? "location" as const : "words" as const;
  /**
   * NAME A COMPOSITION REFERENCE. SAY NOTHING ABOUT COMPETING IDENTITIES.
   *
   * Both halves are measured, and they point opposite ways, which is why the
   * earlier all-or-nothing attempts both failed.
   *
   * IDENTITIES, 2026-09-19, five arms of one five-shot scene: adding
   * "Use Image 1 for subject 1's identity..." took the scene from one bad shot in
   * five to two, reproducibly, in every arm that carried the lines. The encoder
   * already prepends "Picture 1: <img>Picture 2: <img>" and is told to stay
   * consistent with its input, so more picture-talk made it draw pictures --
   * framed portraits on a table, a sign, a server rack, a character rendered as a
   * reference instead of placed in the room. Those lines stay off.
   *
   * COMPOSITION, same day, same rig: a location-bound close-up naming NEITHER
   * image rendered the man as a cut-out pasted on the room, carrying his studio
   * lighting with none of the room's. Adding the place line alone put the lamp's
   * light and the table's shadow in the frame and lit him by the room. The owner
   * called it "like a greenscreen" before any of this was diagnosed.
   *
   * The difference is asymmetry. Two identity references are the SAME kind of
   * thing and naming them adds nothing the encoder has not already said. A place
   * and a person are different kinds, and which is which cannot be guessed from
   * the pixels -- so it has to be said, once, about Image 1.
   *
   * The artist's own words follow verbatim and are never rewritten.
   */
  const compositionLine = stillCompositionLine(source);
  /*
   * THE PLANNED VIEW OF THIS PLACE (2026-11-17). Every shot of a place used to
   * start from its one picture. Where the Director's locations plan gives this
   * shot's part of the place an angle the project holds kept, the draft names
   * that view of the SAME place; otherwise it is the wide, exactly as before.
   * The words are the same either way: the place line says "the place", and
   * the view is named only where the artist reads the choice.
   */
  const view=useLocation && planned?.view && planned.locationId===location!.locationId && stillLocationPicture(location!,planned.view) ? planned.view : null;
  const named=useLocation && !sole;
  return {version:1,composition:{source,text:shot.prompt,...(view?{locationId:location!.locationId,view}:named?{locationId:location!.locationId}:{})},identities,subjectText:"",treatment:identities.length?{mode:"reference",referenceInputIndex:useLocation?1:0,text:""}:{mode:"custom",text:""},
    exactInstruction: compositionLine ? `${compositionLine}\n\n${shot.prompt}` : shot.prompt};
}
export function unresolvedStillDirectionInputs(project:Project,shot:Shot,draft:StillDirectionDraft):Omit<StillDirectionInput,"sha256"|"byteLength">[]{
  const options=stillDirectionOptions(project,shot);
  const inputs:Omit<StillDirectionInput,"sha256"|"byteLength">[]=[];
  if(draft.composition.source==="drawing"){
    const drawing=options.drawing;if(!drawing) throw new StillDirectionInputError("This Shot has no drawing. Draw its panel or choose composition from words.");
    inputs.push({role:"composition",origin:{kind:"drawing",panelId:drawing.panelId,runId:drawing.runId},ref:drawing.ref});
  }else if(draft.composition.source==="accepted-plate"){
    const plate=parseStillDirection(shot.stillDirection)?.inputs.find(input=>input.origin.kind==="plate");
    if(!plate) throw new StillDirectionInputError("There is no accepted plate to retain. Choose the current still or another composition source.");
    inputs.push({role:plate.role,origin:plate.origin,ref:plate.ref});
  }else if(draft.composition.source==="plate"){
    const plate=options.plate;
    if(!plate) throw new StillDirectionInputError("Upload a plate or choose another composition source.");
    inputs.push({role:"composition",origin:{kind:"plate",shotId:shot.id,runId:plate.runId},ref:plate.ref});
  }else if(draft.composition.source==="location"){
    // The artist names the place; a board with exactly one place needs no name.
    const chosen=draft.composition.locationId;
    const location=chosen?options.locations.find(entry=>entry.locationId===chosen)??null:options.location;
    if(!location) throw new StillDirectionInputError(chosen?"The chosen place is no longer on the board with a frozen image. Choose another place."
      :options.locations.length>1?"Choose which board place this still uses."
      :"This Shot has no frozen location image. Add a library place to the board, or choose another composition source.");
    const view=draft.composition.view;
    if(view){
      /* A named view the project does not hold is refused, never swapped for the wide. */
      const picture=stillLocationPicture(location,view);
      if(!picture) throw new StillDirectionInputError(`${location.name} has no ${isStillLocationView(view)?`${stillLocationViewLabel(view)} view`:stillLocationViewPhrase(view,project.locationDescriptors?.[location.locationId])} kept for this project. Keep it in References, or choose another view of the place.`);
      inputs.push({role:"composition",origin:{kind:"location",locationId:location.locationId,view},ref:picture.ref});
    }else inputs.push({role:"composition",origin:{kind:"location",locationId:location.locationId},ref:location.ref});
  }else if(draft.composition.source==="landing"){
    const landing=stillLandingOption(project,shot);
    if(!landing) throw new StillDirectionInputError("The shot before this one in its scene has no still drawn by a Run yet. A landing is an edit of that still: draw it first.");
    inputs.push({role:"composition",origin:{kind:"landing",shotId:landing.shotId,runId:landing.runId},ref:landing.ref});
  }
  const cast=shot.castMemberIds??[];
  /* A landing with no identity reference carries its cast in the picture it edits (checked against the opening's cast). */
  const inherits=draft.composition.source==="landing" && draft.identities.length===0;
  if(!inherits && (cast.length!==draft.identities.length || cast.some(id=>!draft.identities.some(i=>i.characterId===id)))) throw new StillDirectionInputError("Choose one identity reference for each cast member, or change the Shot cast first.");
  for(const identity of draft.identities){
    const source=options.identities.find(c=>c.characterId===identity.characterId)?.views.find(v=>v.view===identity.view);
    if(!source) throw new StillDirectionInputError("That character view is unavailable in the project. Refresh its frozen references or choose an available view.");
    inputs.push({role:"identity",origin:{kind:"character",...identity},ref:source.ref});
  }
  return inputs;
}
