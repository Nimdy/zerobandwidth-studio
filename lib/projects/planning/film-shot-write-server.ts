import "server-only";
import type {Project} from "@/lib/projects/types";
import {listCharacters} from "@/lib/projects/character-store";
import {storyboardApprovalState,storyboardBoardContentSha256} from "@/lib/projects/board-approval";
import {planStoryboardShots} from "@/lib/projects/storyboard-shot-plan";
import {CAST_POLICY_LIMIT,projectCastPolicy} from "@/lib/projects/cast-policy";
import {storyboardHandEditedPanelIds} from "./compose-panel";
import {prepareFilmBoardProjection} from "./film-board-projection-server";

/** Internal write precondition, never a generic HTTP ShotPatch or creative acceptance. */
export interface FilmBoardWriteExpectation {readonly contentSha256:string;readonly panelId:string}
/** Runs inside the existing project write lock; caller supplies that exact in-lock project. */
export async function prepareFilmShotWrite(project:Project,expected:FilmBoardWriteExpectation,requireApproval:boolean){
 const board=project.storyboardBoard;
 if(!board||storyboardBoardContentSha256(project)!==expected.contentSha256)throw new Error("The Film board changed after its Shot preview. Review the current board before writing Shots.");
 if(requireApproval&&!storyboardApprovalState(project).approved)throw new Error("Approve this exact Film board before building its Shots.");
 const assertCurrent=await prepareFilmBoardProjection(project);
 if(!assertCurrent)throw new Error("This write needs the complete current Film board.");
 const characters=await listCharacters();
 const plan=planStoryboardShots({board,characters:characters.map(c=>({id:c.id,name:c.name})),castLimit:CAST_POLICY_LIMIT[projectCastPolicy(project)],handEditedPanelIds:storyboardHandEditedPanelIds(board.panels),shots:project.shots});
 const planned=plan.shots.find(row=>row.panelId===expected.panelId);
 if(!planned?.film?.draftInstructions)throw new Error("The Film Shot has no exact recorded instruction draft.");
 assertCurrent();return{planned,assertCurrent};
}
