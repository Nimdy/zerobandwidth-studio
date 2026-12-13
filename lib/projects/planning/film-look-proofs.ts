import { CAST_POLICY_LIMIT } from "@/lib/projects/cast-policy";
import type { FilmPitchV1, FilmLookV1 } from "./film-look-types";
import type { FilmCastPolicySourceV1 } from "./film-visual";
import { pitchProofConceptMatches, type PitchProofBlocks } from "./look-types";
import type { StoryboardConceptV1 } from "@/lib/projects/storyboard-board-types";
export function filmLookCastPolicyError(look:FilmLookV1,policy:FilmCastPolicySourceV1):string|null{
  for(const pitch of look.pitches)for(const frame of pitch.keyFrames){const count=frame.presence==="ensemble"?frame.characterIds?.length??0:frame.presence==="cast"?1:0;
    if(count>CAST_POLICY_LIMIT[policy.policy])return `Film pitch ${pitch.letter}'s shared frame requires ${count} identities under ${policy.policy} cast policy. Change the explicit policy or the artist's picture; never drop or split a friend automatically.`;}
  return null;
}
/** How many pictures asking for looks draws of each look (its first key frames), and of all three: what the buttons and replies say. */
export const FILM_LOOK_PICTURES_EACH=4,FILM_LOOK_PICTURES_MAX=3*FILM_LOOK_PICTURES_EACH;
/** Exact Film source fields into the existing concept preview owner; no song-shaped adapter or cast reference binding. */
export function filmPitchProofBlocks(pitch:FilmPitchV1,index:number):PitchProofBlocks{
  const frame=pitch.keyFrames[index];if(!frame)throw new Error("The Film pitch has no such proof frame.");
  const group=pitch.places.find(place=>place.id===frame.placeId)?.paletteGroup;
  const colours=[...new Set(pitch.palette.filter(colour=>colour.group===group).map(colour=>colour.name))];
  return {title:`${pitch.letter} · ${frame.title}`.slice(0,80),tags:[pitch.medium.phrase],target:[],design:frame.words,
    style:[...(pitch.capture===null?[]:[pitch.capture]),...(colours.length?[`palette of ${colours.join(", ")}`]:[])]};
}
export function filmPitchProofConcept(concepts:readonly StoryboardConceptV1[]|undefined,pitch:FilmPitchV1,index:number):StoryboardConceptV1|null{
  const blocks=filmPitchProofBlocks(pitch,index);
  return [...(concepts??[])].filter(row=>pitchProofConceptMatches(row,pitch.letter,index,blocks,"film-pitch"))
    .sort((a,b)=>Number(!!b.art)-Number(!!a.art)||Number(b.artRunId!==null)-Number(a.artRunId!==null)||b.updatedAt.localeCompare(a.updatedAt))[0]??null;
}
/** The first drawn key frame a look has, or has of one of its places; null when none is drawn. */
export function filmLookConcept(concepts:readonly StoryboardConceptV1[]|undefined,pitch:unknown,placeId?:string):StoryboardConceptV1|null{
  const frames=(pitch as {keyFrames?:unknown}|null)?.keyFrames;if(!Array.isArray(frames))return null;
  for(let index=0;index<frames.length;index++){
    if(placeId!==undefined&&(frames[index] as {placeId?:unknown}|null)?.placeId!==placeId)continue;
    try{const concept=filmPitchProofConcept(concepts,pitch as FilmPitchV1,index);if(concept?.art?.ref)return concept;}catch{/* a frame the proof owner cannot read has no picture */}
  }
  return null;
}
export const filmLookPicture=(concepts:readonly StoryboardConceptV1[]|undefined,pitch:unknown,placeId?:string)=>filmLookConcept(concepts,pitch,placeId)?.art?.ref??null;
