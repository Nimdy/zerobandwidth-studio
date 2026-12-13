import {after,mock} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {filmPlanFixture,sceneProposal,shotProposal} from './film-plan-fixture.mjs';
import {filmLookFixture} from './film-design-fixture.mjs';
// Shared isolated store fixture. Imports register cleanup only, never test cases.
export const sandbox=await fs.mkdtemp(path.join(os.tmpdir(),'film-projection-writer-'));
process.env.ZB_TEST_PROJECT_DATA_DIR=sandbox;process.env.ZB_TEST_INGREDIENTS_DATA_DIR=sandbox;process.env.COCKPIT_DB_PATH=path.join(sandbox,'cockpit.db');
after(async()=>{mock.restoreAll();await fs.rm(sandbox,{recursive:true,force:true});});
export const store=await import('@/lib/projects/store'),characters=await import('@/lib/projects/character-store');
export const artifacts=await import('@/lib/projects/planning/artifact-store'),sources=await import('@/lib/projects/planning/sources-server');
export const server=await import('@/lib/projects/planning/film-board-projection-server'),writer=await import('@/lib/projects/planning/film-shots-projection-server');
export const pure=await import('@/lib/projects/planning/film-plan'),preview=await import('@/lib/projects/planning/film-shot-proposal');
const {filmNotesPages}=await import('@/lib/projects/planning/film-notes');
const {parseFilmLookV1}=await import('@/lib/projects/planning/film-look-types');
const good=r=>{assert.equal(r.ok,true,r.error??JSON.stringify(r.errors));return r.value??r;};
export function accepted(projectId,kind,key,content,inputs){return artifacts.planningTransaction(()=>artifacts.insertPlanningArtifactInTransaction({projectId,kind,key,content,inputs,schemaVersion:1,passVersion:'test@1',origin:'artist-edit'},'accepted',{decidedBy:'artist'}));}
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=','base64');
/**
 * THE HALL KEPT AS A LIBRARY PLACE WITH A PICTURE, AND THAT PICTURE READ (`film-blocking@2`): a library location holding a
 * picture, and a recorded reading of it, boxes by mark (null: not in the picture), recorded the way the reader records
 * one. Returns the reading's sha, the location and the picture.
 */
export async function pictureThePlace(projectId,place,boxes={'steel door':[700,300,760,800]},{read=true}={}){
 const locations=await import('@/lib/projects/location-store'),{saveOutputFile}=await import('@/lib/comfy/comfy-io');
 const reading=await import('@/lib/projects/planning/film-place-reading-server'),pure=await import('@/lib/projects/planning/film-place-reading');
 const location=await locations.createLocation({name:`${place.name} ${randomUUID()}`,description:place.paragraph});
 const bytes=Buffer.concat([PNG,Buffer.from(randomUUID())]),ref=await saveOutputFile(`location-library/${location.id}`,'establishing_00001_.png',bytes);
 await locations.updateLocation(location.id,{image:ref});
 const sha256=(await import('node:crypto')).createHash('sha256').update(bytes).digest('hex'),marks=[...place.furniture],{key,keySha}=reading.filmPlaceReadingKey(sha256,marks);
 if(!read)return {location,ref,sha256,keySha,reading:null};
 const answer='```json\n'+JSON.stringify(Object.entries(boxes).filter(([,box])=>box).map(([label,box])=>({label,bbox_2d:box})))+'\n```',ts=new Date().toISOString();
 const request={schema:'film-place-reading-request@1',keySha,key,projectId,placeId:place.id,placeName:place.name,locationId:location.id,picture:{ref,sha256,byteLength:bytes.byteLength},marks,
  status:'queued',attempts:0,retryAfter:null,failure:null,error:null,readingSha256:null,requestedAt:ts,updatedAt:ts};
 const record={schema:'film-place-reading@1',key,marks,prompt:pure.filmPlaceReadingPrompt(marks),request:{temperature:0,maxTokens:700},picture:{sha256,byteLength:bytes.byteLength,width:1,height:1},
  sent:{format:'jpeg',quality:90,sha256:'0'.repeat(64),byteLength:1,width:1,height:1},model:{listed:pure.FILM_PLACE_READING_INSTRUMENT.model,answered:null},answer,
  read:good(pure.parseFilmPlaceGroundingAnswer(answer,marks)),durationMs:1,readAt:ts};
 const saved=reading.recordFilmPlaceReading(request,record,ts);
 return {location,ref,sha256,keySha,reading:saved.sha256};
}
/**
 * THE HALL'S PICTURE, LISTED (`film-place-inventory@1`, #254): a recorded listing of the picture `pictureThePlace` kept,
 * the model's answer being `things` ([label, box] each), recorded the way the place reader records one. Returns the
 * listing's input ref and sha, which a place designed from it records.
 */
export async function listThePicture(projectId,place,picture,things){
 const inventory=await import('@/lib/projects/planning/film-place-inventory-server'),pure=await import('@/lib/projects/planning/film-place-inventory');
 const {key,keySha}=inventory.filmPlaceInventoryKey(picture.sha256),ts=new Date().toISOString();
 const answer='```json\n'+JSON.stringify(things.map(([label,box])=>({label,bbox_2d:box})))+'\n```';
 const request={schema:'film-place-inventory-request@1',keySha,key,projectId,placeId:place.id,placeName:place.name,locationId:picture.location.id,picture:{ref:picture.ref,sha256:picture.sha256,byteLength:1},
  status:'queued',attempts:0,retryAfter:null,failure:null,error:null,inventorySha256:null,requestedAt:ts,updatedAt:ts};
 const record={schema:'film-place-inventory@1',key,prompt:pure.FILM_PLACE_INVENTORY_PROMPT,request:{temperature:0,maxTokens:1200},picture:{sha256:picture.sha256,byteLength:1,width:1,height:1},
  sent:{format:'jpeg',quality:90,sha256:'0'.repeat(64),byteLength:1,width:1,height:1},model:{listed:pure.FILM_PLACE_INVENTORY_INSTRUMENT.model,answered:null},answer,finish:'stop',
  read:good(pure.parseFilmPlaceInventoryAnswer(answer)),durationMs:1,readAt:ts};
 const saved=inventory.recordFilmPlaceInventory(request,record,ts);
 return {ref:pure.filmPlaceInventoryRef(keySha),sha256:saved.sha256};
}
/**
 * `scenes(material)` supplies the accepted scene timing (default: the flat fixture proposal, compiled now). `pictured`
 * keeps the hall as a library place with a picture and records a reading of it (boxes by mark, `pictureThePlace`);
 * `'unread'` keeps the picture and records no reading. `listed` (with `pictured`) also records a listing of that picture
 * (`{ things, carried }`, `listThePicture`) after the other inputs are read; the hall's accepted design records it as
 * an input, as a place designed at film-design-place@7 does, unless `carried` is false (a design made before listings).
 */
export async function fixture({source=false,scenes=null,pictured=null,listed=null}={}){
 const character=await characters.createCharacter({name:`Actor ${randomUUID()}`,description:''});
 await characters.updateCharacter(character.id,{castForm:{embodiment:'human',form:'a man',pronoun:'he'}});
 let sourceRef=null;
 if(source){const {saveOutputFile}=await import('@/lib/comfy/comfy-io');
  sourceRef=await saveOutputFile(`film-test/${character.id}`,'source.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=','base64'));
  await characters.replaceManagedCharacterReference(character.id,{view:'headshot',ref:sourceRef,expectedCurrent:null});
  await characters.selectCharacterSourceArtifact(character.id,{view:'headshot',expectedRef:sourceRef,expectedSourceSha256:null});}
 const rename=value=>JSON.parse(JSON.stringify(value).replaceAll('person-1',character.id));
 const material=rename(filmPlanFixture(25,30.16)),created=await store.createProject({name:'Exact Film',kind:'visual',castPolicy:'ensemble'});
 const picture=pictured?await pictureThePlace(created.id,material.places[0],pictured===true||pictured==='unread'?undefined:pictured,{read:pictured!=='unread'}):null;
 if(picture)material.places[0].locationId=picture.location.id;
 await store.updateProject(created.id,{fps:25,targetDurationSeconds:30.16,treatment:material.notes.source.treatment,brief:material.notes.source.brief});
 await store.createStoryboardBoard(created.id,'Film');const project=await store.getProject(created.id),inputs=Object.fromEntries(await sources.currentPlanningInputShas(project));
 const listing=picture&&listed?await listThePicture(project.id,material.places[0],picture,listed.things):null;
 const rows=[];function add(kind,key,content,deps=inputs){const row=accepted(project.id,kind,key,content,{...deps});inputs[`${kind}:${key}`]=row.contentSha;rows.push(row);return row;}
 add('film.notes','',{version:1,notes:material.notes,coverage:{pageChars:6000,pages:filmNotesPages(material.notes.source)}},{'source.film-words:':material.notes.sourceSha256});
 const look=rename(filmLookFixture(material.notes.scenes[0].id));look.chosen='A';for(const pitch of look.pitches)pitch.story=material.pitch.story;
 add('film.look','',good(parseFilmLookV1(look)));
 const design={...inputs};delete design['source.film-clock:'];
 add('film.design.style','',material.style,design);add('film.design.presence','',material.presence,design);
 /* With `listed`, the hall records only its own picture's listing, as a place pass does, never another test's. */
 const placeInputs=listed?Object.fromEntries(Object.entries(design).filter(([ref])=>!ref.startsWith('source.place-inventory:'))):design;
 add('film.design.place','hall',material.places[0],{...placeInputs,'film.design.style:':inputs['film.design.style:'],...(listing&&listed.carried!==false?{[listing.ref]:listing.sha256}:{})});
 add('film.design.props','',material.props,{...design,'film.design.style:':inputs['film.design.style:'],'film.design.presence:':inputs['film.design.presence:'],'film.design.place:hall':inputs['film.design.place:hall']});
 const scenePlan=scenes?scenes(material):good(pure.compileFilmScenePlan(sceneProposal(material),material));add('film.scenes','',scenePlan);
 const shots=[];for(let at=0;at<material.notes.scenes.length;at++){
  const proposed=rename(shotProposal(material,at));proposed.shots[0].title='  He waits.  ';proposed.shots[0].visual.words=' A man stands beside the steel door.  ';
  const plan=good(pure.compileFilmShotPlan(proposed,scenePlan,material)),content=good(preview.createFilmShotProposal(plan,scenePlan,material,{runSeed:9,names:[character.name],wardrobeReferenceSha256ByCharacter:{}}));
  shots.push(add('film.shots',plan.sceneId,content,Object.fromEntries(Object.entries(inputs).filter(([ref])=>!ref.startsWith('film.shots:'))))); }
 return {project,material,scenePlan,shots,rows,inputs,add,character,sourceRef,picture,listing};
}
export const composed=(f,row)=>good(preview.composeRecordedFilmShotProposal(row.content,f.scenePlan,f.material,row.id)).shots.map(r=>r.panel);
export const board=async f=>await store.getStoryboardBoard(f.project.id);
export async function projectAll(f){for(const artifact of f.shots)await writer.projectFilmSceneShots({projectId:f.project.id,artifact,confirm:[]});}
