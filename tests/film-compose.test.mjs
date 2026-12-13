import test from 'node:test';
import assert from 'node:assert/strict';
import { composeFilmScene } from '../lib/projects/planning/film-compose.ts';
import { compileFilmScenePlan, compileFilmShotPlan } from '../lib/projects/planning/film-plan.ts';
import { parseStoryboardPanelPlan } from '../lib/projects/storyboard-board-types.ts';
import { composeDirectorMotionText } from '../lib/projects/planning/director-motion.ts';
import { filmPlanFixture, sceneProposal, shotProposal } from './film-plan-fixture.mjs';
import { parseFilmStyleProposal } from '../lib/projects/planning/film-design.ts';
import { deriveStoryboardStyleContract } from '../lib/projects/planning/contract-derivation.ts';
import { filmStyleFixture } from './film-design-fixture.mjs';
const good = r => { assert.equal(r.ok,true,r.error ?? JSON.stringify(r.errors));return r.value ?? r; };
const PLACE='A concrete hall with a steel door and a ceiling lamp.';
function fixture(change = () => {}) { const material=filmPlanFixture(), proposal=shotProposal(material); change(material,proposal);
  const scenePlan=good(compileFilmScenePlan(sceneProposal(material),material)),shots=good(compileFilmShotPlan(proposal,scenePlan,material));
  return {material,scenePlan,shots,artifactId:'film-artifact',runSeed:70707,names:[]}; }
test('Film composes exact frame holds and immutable unvoiced dialogue without invented bars or musical layers', () => {
  const input=fixture(), before=JSON.stringify(input), result=good(composeFilmScene(input));
  assert.equal(JSON.stringify(input),before); assert.deepEqual(composeFilmScene(input),result);
  const first=result.shots[0];assert.equal(first.panel.holdSeconds,150/25);assert.equal(first.panel.plan.timing,'frames');
  assert.equal(first.panel.film.durationFrames,150);assert.deepEqual(first.panel.film.dialogue,input.shots.shots[0].dialogue);
  assert.equal(first.panel.plan.motion.basis,'film');assert.equal(Object.hasOwn(first.panel.plan.motion,'layers'),false);
  assert.ok(parseStoryboardPanelPlan(first.panel.plan)); const sparse=structuredClone(first.panel.plan); sparse.motion.envStems=[, 'Dust moves.']; assert.equal(parseStoryboardPanelPlan(sparse),null);assert.equal(parseStoryboardPanelPlan({...first.panel.plan,timing:'bars'}),null);
  assert.ok(first.panel.sketchPrompt.includes(input.shots.shots[0].visual.words));assert.equal(first.motionInstruction,composeDirectorMotionText(first.panel.plan));
  assert.equal(first.stillInstruction.includes('A thin edge of light'),false,'no automatic single-person lighting formula');
});
test('both friends stay in the same proposed panel and share an explicitly plural selected framing', () => {
  const input=fixture((m,p)=>{m.presence.people.push({characterId:'person-2',form:'a woman',pronoun:'she',wardrobe:null});m.pitch.cast.push({characterId:'person-2',form:'a woman',why:'The other friend.'});
    p.shots[0].visual={...p.shots[0].visual,presence:{kind:'ensemble',members:[{characterId:'person-1',wardrobe:'upper'},{characterId:'person-2',wardrobe:'upper'}]},placement:'unset',
      words:'A man and a woman lift the chest together.\r\nLight crosses both faces.',motion:{subject:'They lift the chest together.',envStems:[],move:'push-in',destination:'steel door'}};});
  const result=good(composeFilmScene(input)),first=result.shots[0];assert.equal(result.shots.length,input.shots.shots.length);
  assert.deepEqual(first.panel.plan.presence,input.shots.shots[0].visual.presence);assert.equal(first.panel.castExcluded,false);
  assert.equal(first.panel.shotSize,'unset','the old single-figure clause must not append to the shared framing');
  assert.match(first.panel.sketchPrompt,/Both people fill/);assert.match(first.panel.sketchPrompt,/their faces/);
  assert.ok(first.panel.sketchPrompt.includes(input.shots.shots[0].visual.words));assert.ok(result.notes.some(row=>row.code==='ensemble-frame'));
});
test('Film world motion keeps declared lines with no song layers and refuses instead of silently dropping a third or forbidden line', () => {
  const input=fixture((_m,p)=>{p.shots[0].visual.motion.envStems=['Dust drifts through the doorway.','Light flickers on the steel door.'];});
  const result=good(composeFilmScene(input));for(const line of input.shots.shots[0].visual.motion.envStems)assert.ok(result.shots[0].motionInstruction.includes(line));
  {const bad=fixture((_m,p)=>{p.shots[0].visual.motion.envStems=['Dust moves.','Light moves.','Smoke moves.'];});assert.equal(composeFilmScene(bad).ok,false);}
  /* A forbidden word composes with its line left out of the clip words; the render check blocks it (MOTION-WORD, 2026-11-20). */
  {const tripod=good(composeFilmScene(fixture((_m,p)=>{p.shots[0].visual.motion.envStems=['A tripod moves.'];})));assert.doesNotMatch(tripod.shots[0].motionInstruction,/tripod/);}
  const none=fixture((_m,p)=>{p.shots[0].visual.presence={kind:'none'};p.shots[0].visual.placement='unset';});assert.equal(composeFilmScene(none).ok,false);
});
test('Film composition refuses stale source timing and input-reference talk without rewriting the proposal',()=>{
  const changed=fixture();changed.material.clock.fps=30;assert.equal(composeFilmScene(changed).ok,false);
  const reference=fixture((_m,p)=>{p.shots[0].visual.words='Use Image 1 to draw a man beside the steel door.';});const before=JSON.stringify(reference);assert.equal(composeFilmScene(reference).ok,false);assert.equal(JSON.stringify(reference),before);
});
test('a proposed global photographic finish reaches Film stills without rewriting the accepted macro direction',()=>{
  const input=fixture(),pitch=input.material.pitch;
  pitch.medium.phrase='macro lens close-up photography';
  pitch.idea='Study the crystal contact through macro framing.';
  const acceptedBefore=structuredClone(pitch),proposal={...filmStyleFixture(),formatTags:'photographic film still'};
  const style=good(parseFilmStyleProposal(proposal,pitch,['quick']));
  assert.equal(style.formatTags,'photographic film still');
  assert.equal(style.paletteGroups[0].finishSentence,'photographic film still, in amber');
  const derived=deriveStoryboardStyleContract({style,places:input.material.places,casting:[]});
  assert.deepEqual(derived.refusals,[]);
  input.material.style=style;
  const composed=good(composeFilmScene(input));
  for(const shot of composed.shots){
    /* film-panel@10 (§8df): the finish keeps the medium and leaves the place's own colours to its picture. */
    assert.ok(shot.stillInstruction.startsWith('photographic film still. '),'the finish closes as its own sentence');
    assert.ok(!shot.stillInstruction.includes('macro lens close-up photography'));
    assert.equal(shot.panel.plan.frame.size,'medium','the shot keeps its own selected framing');
  }
  assert.deepEqual(pitch,acceptedBefore);
  const invalid=good(parseFilmStyleProposal({...proposal,formatTags:'macro lens close-up photography'},pitch,['quick']));
  assert.ok(deriveStoryboardStyleContract({style:invalid,places:input.material.places,casting:[]}).refusals.some(row=>row.code==='S4'));
});
test('a proposed Film execution medium cannot replace its accepted family or bound artist style',()=>{
  const input=fixture(),pitch=input.material.pitch;
  pitch.medium.phrase='macro lens close-up photography';
  const before=structuredClone(pitch);
  for(const formatTags of ['watercolour painting','photographic ink drawing','clay sculpture','unclassified finish','',null,['photographic film still']]){
    assert.equal(parseFilmStyleProposal({...filmStyleFixture(),formatTags},pitch,['quick']).ok,false,JSON.stringify(formatTags));
  }
  const artistPitch={...pitch,styleId:'artist-style',styleName:'Exact artist medium'};
  assert.equal(parseFilmStyleProposal({...filmStyleFixture(),formatTags:'photographic film still'},artistPitch,['quick']).ok,false);
  const preserved=good(parseFilmStyleProposal({...filmStyleFixture(),formatTags:artistPitch.medium.phrase},artistPitch,['quick']));
  assert.equal(preserved.formatTags,artistPitch.medium.phrase);
  for(const family of ['drawn','abstract']){
    const opaque={...pitch,medium:{family,phrase:'an exact accepted opaque technique'}};
    assert.equal(good(parseFilmStyleProposal(filmStyleFixture(),opaque,['quick'])).formatTags,opaque.medium.phrase);
    assert.equal(good(parseFilmStyleProposal({...filmStyleFixture(),formatTags:opaque.medium.phrase},opaque,['quick'])).formatTags,opaque.medium.phrase);
    assert.equal(parseFilmStyleProposal({...filmStyleFixture(),formatTags:'a different unknown technique'},opaque,['quick']).ok,false);
  }
  assert.deepEqual(pitch,before);
});

test('the planned size of a one-person shot is said in its still words, by the person\'s form, with the outfit still last',()=>{
  const composed=good(composeFilmScene(fixture((m,p)=>{p.shots[0].visual.frame={kind:'size',size:'wide'};p.shots[1].visual.frame={kind:'size',size:'close'};}))),[wide,close]=composed.shots;
  const medium=good(composeFilmScene(fixture((m,p)=>{p.shots[0].visual.frame={kind:'size',size:'medium'};}))).shots[0];
  assert.ok(wide.stillInstruction.includes('The man is small in the frame, with the space around him filling most of the picture.'),wide.stillInstruction);
  assert.ok(medium.stillInstruction.includes('The man fills the frame from the waist up, the face large enough to read clearly.'),medium.stillInstruction);
  assert.ok(close.stillInstruction.includes('The man fills the frame from the shoulders up, seen from close range, the face large and the background soft behind.'),close.stillInstruction);
  for(const shot of [...composed.shots,medium]){
    assert.doesNotMatch(shot.stillInstruction,/\bfigure\b/i,'"the figure" is drawn as a cut-out');
    assert.ok(shot.panel.sketchPrompt.endsWith(PLACE),'the board sketch keeps the place paragraph');
    assert.ok(shot.stillInstruction.endsWith(shot.panel.sketchPrompt.slice(0,-PLACE.length).trim()),'the panel words, and any confirmed wardrobe, stay last');
    assert.ok(!shot.stillInstruction.includes(PLACE),'film-panel@4: the still leaves the place to its picture');
    assert.equal(shot.panel.film.draftInstructions.composerVersion, 'film-panel@14');
    assert.equal(shot.panel.film.draftInstructions.still,shot.stillInstruction);
  }
  const detail=good(composeFilmScene(fixture((m,p)=>{p.shots[0].visual.frame={kind:'size',size:'detail'};}))).shots[0];
  assert.doesNotMatch(detail.stillInstruction,/equipment|fill the whole frame/,'the detail clause names hands and equipment no Film shot asked for');
});
test('a proposal recorded by the first Film composer recomposes to its exact recorded bytes',()=>{
  const input=fixture(),recorded=good(composeFilmScene({...input,composerVersion:'film-panel@1'}));
  for(const shot of recorded.shots){
    const finish=input.material.style.paletteGroups.find(row=>row.id===input.material.places.find(place=>place.id===input.shots.shots[shot.slot].visual.placeId).paletteGroupId)?.finishSentence??'';
    assert.equal(shot.stillInstruction,[finish,shot.panel.sketchPrompt].filter(Boolean).join(' '),'film-panel@1 bytes are never rewritten');
    assert.equal(shot.panel.film.draftInstructions.composerVersion,'film-panel@1');
  }
  assert.notEqual(good(composeFilmScene(input)).shots[0].stillInstruction,recorded.shots[0].stillInstruction,'the current composer is a new version, not an in-place rewrite');
});
/* Owner's film, 2026-11-19: twelve Shots labelled by their scene's title, three alike per scene. The fixture's two shots
   share one title, as the Planner wrote them; each panel's beat (the built Shot's label) is now its own. */
test('shots that share one title get beats told apart by their place among them, and their render words are unchanged', () => {
  const input=fixture(), result=good(composeFilmScene(input));
  assert.deepEqual(input.shots.shots.map(shot=>shot.title),['He waits.','He waits.']);
  assert.deepEqual(result.shots.map(shot=>shot.panel.beat),['He waits. · 1 of 2','He waits. · 2 of 2']);
  const recorded=good(composeFilmScene({...fixture(),composerVersion:'film-panel@1'}));
  assert.deepEqual(recorded.shots.map(shot=>shot.panel.beat),['He waits.','He waits.'],'a film-panel@1 proposal keeps the beats its accepted board stored');
  for(const shot of result.shots)assert.equal(shot.stillInstruction.includes(' of 2'),false,'a label reaches no render text');
});

/* Four Seasons take 2, 2026-11-19: its first paged shot list failed on these two refusals, which told the planner to
   write a placement it cannot write and gave no way to write a pause, so every page repair failed the same way. */
test('a refused centred gaze and a refused stillness line each tell the planner the change it can make', () => {
  const centred = composeFilmScene(fixture((_m,p)=>{p.shots[0].visual.placement='centre';p.shots[0].visual.gazeTarget='the steel door';}));
  assert.equal(centred.ok,false);
  const gaze=centred.errors.find(row=>row.code==='gaze-needs-staging');
  assert.ok(gaze,JSON.stringify(centred.errors));
  assert.match(gaze.message,/Set head and gazeTarget to null and say where they look in visual\.words/);
  /* A stillness line composes without it now; the render check's MOTION-WORD block carries the pause advice (2026-11-20). */
  const still = good(composeFilmScene(fixture((_m,p)=>{p.shots[0].visual.motion.subject='She stands still in the cool air.';})));
  assert.doesNotMatch(still.shots[0].motionInstruction,/stands still/);
});

/* Four Seasons take 2, 2026-11-19: a walk ends where the opening still does not show, and two clips drew the unseen "fence post" over her face. */
test('film-panel@3 ends the camera on a thing the still names: the plan\'s end when shown, else the set-up\'s target or named furniture, else no end', async () => {
  const { filmShownDestination } = await import('../lib/projects/planning/film-compose.ts');
  const still = 'She waits at the foot of the snowy path, the cabin porch above her, a wooden railing along the steps.';
  const base = { still, propPhrases: ['a brass lantern'], setupToward: 'cabin porch', furniture: ['foot of the snowy path', 'wooden railing', 'stone bench'] };
  assert.equal(filmShownDestination({ ...base, derived: 'wooden railing' }), 'wooden railing', 'shown: kept');
  assert.equal(filmShownDestination({ ...base, derived: 'a brass lantern' }), 'a brass lantern', 'an assigned prop is always composed: kept');
  assert.equal(filmShownDestination({ ...base, derived: 'stone bench' }), 'cabin porch', 'not shown: the set-up\'s own target, which the still names');
  assert.equal(filmShownDestination({ ...base, derived: 'stone bench', setupToward: 'wooden door' }), 'foot of the snowy path', 'else the first furniture the still names');
  assert.equal(filmShownDestination({ ...base, still: 'Snow falls on an open hillside.', derived: 'stone bench' }), null, 'nothing named: no end');
  assert.equal(filmShownDestination({ ...base, derived: null }), null);
  /* The current composer is @14; @1–@13 proposals compose exactly as recorded. */
  const input = fixture();
  assert.equal(good(composeFilmScene(input)).shots[0].panel.film.draftInstructions.composerVersion, 'film-panel@14');
  const at2 = good(composeFilmScene({ ...input, composerVersion: 'film-panel@2' })).shots;
  assert.ok(at2.every((shot) => shot.panel.film.draftInstructions.composerVersion === 'film-panel@2'));
});

/* §8cv (2026-11-20): a facet paragraph describing the bridge as flat slabs rebuilt it in every still; the picture drew an arch. */
test('film-panel@4 binds a still without the place paragraph its picture shows, while @3 still carries it byte for byte', async () => {
  const { filmStillWithoutPlaceParagraph } = await import('../lib/projects/planning/film-compose.ts');
  const input = fixture();
  /* Pinned at @9: from @10 the place's own colours also leave the still (§8df), which is not this rule. */
  const now = good(composeFilmScene({ ...input, composerVersion: 'film-panel@9' })).shots[0], at3 = good(composeFilmScene({ ...input, composerVersion: 'film-panel@3' })).shots[0];
  assert.equal(at3.panel.film.draftInstructions.composerVersion, 'film-panel@3');
  assert.ok(at3.stillInstruction.endsWith(at3.panel.sketchPrompt), '@3 is exactly as recorded');
  assert.ok(at3.stillInstruction.includes(PLACE));
  assert.equal(now.panel.sketchPrompt, at3.panel.sketchPrompt, 'the board sketch is the same in both');
  assert.equal(now.stillInstruction, at3.stillInstruction.replace(' ' + PLACE, ''), 'only the place paragraph leaves the still');
  const at8 = good(composeFilmScene({ ...input, composerVersion: 'film-panel@8' })).shots[0];
  assert.equal(at8.motionInstruction, at3.motionInstruction, 'the camera still ends on what the place shows');
  assert.equal(now.motionInstruction, at3.motionInstruction.replace(/ The view pushes slowly in toward [^.]+\.$/, ''), '@9: no push-in with someone in frame');
  assert.equal(filmStillWithoutPlaceParagraph('She waits at the door. A hall. She wears a coat.', 'A hall.'), 'She waits at the door. She wears a coat.');
  assert.equal(filmStillWithoutPlaceParagraph('She waits.', ''), 'She waits.');
});

/* Four Seasons take 3, 2026-11-20: "…drift past the lens." was refused three times without naming "lens"; the whole list failed. */
test('a refused motion line names the word it may not use, so a retake knows what to change', async () => {
  const { motionLineForbiddenWord } = await import('../lib/projects/planning/director-motion.ts');
  assert.equal(motionLineForbiddenWord('She steps from the heavy wooden door onto the wooden gate as cherry blossom petals drift past the lens.'), 'lens');
  assert.equal(motionLineForbiddenWord('She waits at the jetty as the wind stirs her hair.'), null);
  assert.equal(motionLineForbiddenWord('The setupId changes.'), 'setupId', 'an identifier is named too');
  /* The list is written: the line is left out of the clip words, and the render check blocks it by name. */
  const input = fixture((_m, p) => { p.shots[0].visual.motion.subject = 'He crosses the hall as dust drifts past the lens.'; });
  const result = good(composeFilmScene(input));
  assert.doesNotMatch(result.shots[0].motionInstruction, /lens/);
});

/* §8cx (2026-11-20): one palette for four seasons painted the autumn stills green and her trousers olive; without its colours, red maples and her jeans. */
test('film-panel@5 leaves a shared palette group’s colours to the pictures, @10 a place’s own group’s too; @4 keeps them', async () => {
  const { filmFinishWithoutColours } = await import('../lib/projects/planning/film-compose.ts');
  assert.equal(filmFinishWithoutColours('documentary realism, in white, forest green, amber, rust and grey', ['grey', 'white', 'amber', 'forest green', 'rust']), 'documentary realism');
  assert.equal(filmFinishWithoutColours('documentary realism, in white and grey', ['white']), 'documentary realism, in white and grey', 'not the group’s own list: kept whole');
  assert.equal(filmFinishWithoutColours('in amber', ['amber']), '');
  assert.equal(filmFinishWithoutColours('oil on cabin boards', ['amber']), 'oil on cabin boards');
  /* Until @10 a place's own group kept its colours; from @10 (§8df) they go too, and the medium stays. */
  const own9 = good(composeFilmScene({ ...fixture(), composerVersion: 'film-panel@9' })).shots[0];
  assert.match(own9.stillInstruction, /in amber/, 'film-panel@9: a place with its own group keeps its colours');
  const own = good(composeFilmScene(fixture())).shots[0];
  assert.equal(own.panel.film.draftInstructions.composerVersion, 'film-panel@14');
  assert.doesNotMatch(own.stillInstruction, /amber/, 'film-panel@10: a place\u2019s own group names no colour over its picture either');
  assert.ok(own.stillInstruction.includes('photographic film still.'), 'the medium stays');
  const sharedInput = fixture((m) => { m.places.push({ ...m.places[0], id: 'yard', name: 'Yard', paragraph: 'A gravel yard behind the hall.' }); });
  const shared = good(composeFilmScene(sharedInput)).shots[0], at4 = good(composeFilmScene({ ...sharedInput, composerVersion: 'film-panel@4' })).shots[0];
  assert.equal(shared.panel.film.draftInstructions.composerVersion, 'film-panel@14');
  assert.doesNotMatch(shared.stillInstruction, /amber/, 'a group two places share names no colour over either picture');
  assert.match(shared.stillInstruction, /^Use Image 1|photographic film still\./);
  assert.ok(shared.stillInstruction.includes('photographic film still.'), 'the medium stays');
  assert.match(at4.stillInstruction, /in amber/, '@4 recomposes as recorded');
  assert.equal(shared.stillInstruction.replace('photographic film still.', ''), at4.stillInstruction.replace(/photographic film still, in amber\.?/, ''), 'only the colours leave');
  assert.equal(shared.motionInstruction, at4.motionInstruction.replace(/ The view pushes slowly in toward [^.]+\.$/, ''), 'the motion words differ only by @9\'s push-in with someone in frame');
});
