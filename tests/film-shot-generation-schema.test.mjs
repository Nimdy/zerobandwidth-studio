import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { installPlannerStub } from './director-planner-stub.mjs';
import { filmPlanFixture, sceneProposal, shotProposal, blockingProposal, shotProposalV2 } from './film-plan-fixture.mjs';
import { mkProject } from './helpers.mjs';

const planner = installPlannerStub({});
after(() => planner.restore());
const { runPlannerStage } = await import('@/lib/projects/planning/stage-kit');
const { filmShotsStage, filmSceneStage } = await import('@/lib/projects/planning/stages/film-plan');
const { compileFilmScenePlan, filmDirectorScenes } = await import('@/lib/projects/planning/film-plan');
const { compileFilmBlocking } = await import('@/lib/projects/planning/film-blocking');
const { STORYBOARD_MAX_SKETCH_PROMPT_CHARS } = await import('@/lib/projects/storyboard-board-types');

test('an opted-in planning stage sends the same material schema on its written answer and repair without changing legacy request fields', async () => {
  const project = mkProject([], { id: randomUUID(), kind: 'visual', song: null });
  const schema = { type: 'object', additionalProperties: false, required: ['choice'], properties: { choice: { type: 'string', enum: ['kept'] } } };
  const definition = {
    stage: 'film-shots', kind: 'film.shots', passVersion: 'fixture', roomPass: 'film-shots', order: 170,
    brain: { thinking: true, maxTokens: 600, temperature: 0.7 },
    inputs: async () => ({}), gather: async () => ({ choice: 'kept' }),
    jsonSchema: material => ({ ...schema, properties: { choice: { type: 'string', enum: [material.choice] } } }),
    messages: () => [{ role: 'system', content: 'Return this synthetic contract.' }, { role: 'user', content: "=== YOUR TASK: ONE SECTION'S SHOTS ===\nReturn the choice." }],
    parse: answer => answer.choice === 'kept' ? { ok: true, value: answer } : { ok: false, error: 'choice must be kept' },
    check: value => ({ value, findings: [] }), leakFields: () => [], validate: () => null, summary: () => 'Synthetic contract',
  };
  const context = { project, projectId: project.id, jobId: randomUUID(), stage: definition.stage, key: '', inputs: {},
    readInput: () => null, signal: new AbortController().signal, ensurePlanner: async () => {} };
  planner.queue('shots', { choice: 'wrong' }, { choice: 'kept' }, { choice: 'kept' });
  const before = planner.completionsFor('shots').length;
  const result = await runPlannerStage(definition, context);
  const [written, repair] = planner.completionsFor('shots').slice(before).map(row => row.body);
  assert.deepEqual(result.content, { choice: 'kept' });
  assert.equal(result.metrics.calls, 2); assert.equal(result.metrics.repairs, 1);
  for (const body of [written, repair]) assert.deepEqual(body.response_format, { type: 'json_object', schema });
  assert.equal(written.chat_template_kwargs.enable_thinking, true); assert.equal(repair.chat_template_kwargs.enable_thinking, false);
  assert.ok(repair.messages[1].content.includes('choice must be kept'));
  const { jsonSchema: omitted, ...legacy } = definition;
  await runPlannerStage(legacy, { ...context, jobId: randomUUID() });
  const legacyBody = planner.completionsFor('shots').at(-1).body;
  const { response_format, ...writtenWithoutSchema } = written;
  assert.deepEqual(legacyBody, writtenWithoutSchema, 'non-opted stages retain their exact completion body');
});

function materialFixture() {
  const material = filmPlanFixture();
  material.props.props.push({ id: 'floor-crystal', phrase: 'A cracked translucent crystal embedded in the stone floor', sizeAnchor: 'detail', allowedPlaceIds: ['hall'], maxShare: 0.7, kind: 'object', nearHead: 'never' });
  material.presence.people.push({ characterId: 'person-2', form: 'a shifting light form', pronoun: 'he', wardrobe: null });
  material.pitch.cast.push({ characterId: 'person-2', form: 'a shifting light form', why: 'Second accepted identity.' });
  const parsed = compileFilmScenePlan(sceneProposal(material), material); assert.equal(parsed.ok, true, parsed.error);
  const unit = parsed.value.scenes[0];
  const blocking = compileFilmBlocking(blockingProposal(material), { unit, directorScenes: filmDirectorScenes(parsed.value), material }); assert.equal(blocking.ok, true, blocking.error);
  return { material, plan: parsed.value, sceneId: unit.sceneId, blocking: blocking.value, snapshot: { runSeed: 7, names: [], wardrobeReferenceSha256ByCharacter: {} } };
}

/*
 * film-shots@5 (2026-11-19): the decoder no longer asks for a placement, a presence, a place, a facet or a destination;
 * code derives them from each shot's continuity, whose ids and enums the schema holds to the scene's blocking.
 */
test('Film Shots generation constrains its current count and admitted IDs, and asks for continuity instead of placement, presence or destination', () => {
  const input = materialFixture(), before = structuredClone(input);
  assert.equal(typeof filmShotsStage.jsonSchema, 'function');
  const schema = filmShotsStage.jsonSchema(input, null), top = schema.properties;
  assert.equal(schema.additionalProperties, false); assert.deepEqual(top.sceneId.enum, [input.sceneId]); assert.deepEqual(top.version.enum, [2]);
  assert.equal(top.shots.minItems, 2); assert.equal(top.shots.maxItems, 2);
  const shot = top.shots.items, visual = shot.properties.visual, fields = visual.properties;
  assert.deepEqual(shot.required, ['slot', 'title', 'visual', 'continuity', 'dialogueLineIds', 'coverageLineIds']);
  assert.deepEqual(shot.properties.slot.enum, [0, 1]);
  assert.deepEqual(fields.lane.enum, ['i2v']);
  assert.deepEqual(visual.required, ['frame', 'head', 'gazeTarget', 'action', 'props', 'words', 'motion', 'lane']);
  for (const derived of ['placeId', 'facetId', 'presence', 'placement']) assert.equal(Object.hasOwn(fields, derived), false, `${derived} is code's`);
  assert.deepEqual(fields.props.items.enum, ['floor-crystal']);
  assert.deepEqual(fields.motion.required, ['subject', 'envStems', 'move']);
  assert.equal(fields.motion.properties.envStems.maxItems, 2);
  assert.equal(fields.words.maxLength, undefined, 'large decoder repetitions are omitted; the accepted-content reader retains its limit');
  assert.ok(fields.motion.properties.subject.anyOf.some(row => row.type === 'null'));
  assert.deepEqual(fields.frame.anyOf.map(row => row.properties.kind.enum[0]), ['size', 'open']);
  const continuity = shot.properties.continuity.properties;
  assert.deepEqual(continuity.setupId.enum, ['1A', '1B']);
  assert.deepEqual(continuity.purpose.enum, ['establish', 'action', 'reaction', 'insert', 'pov']);
  assert.deepEqual(continuity.cut.enum, ['scene-start', 'continuous', 'match-on-action', 'eyeline', 'cut-in', 'cut-out', 'reaction', 'time-cut']);
  const member = continuity.cast.items.properties;
  assert.deepEqual(member.characterId.enum, ['person-1', 'person-2']);
  assert.deepEqual(member.start.properties.zone.enum, ['steel door']);
  assert.deepEqual(member.start.properties.holding.enum, [null, 'floor-crystal']);
  assert.deepEqual(member.end.properties.eyeline.enum, [null, 'steel door', 'person-1', 'person-2', 'floor-crystal']);
  assert.equal(filmSceneStage.jsonSchema, undefined, 'scene timing and legacy stages do not opt in');
  assert.deepEqual(input, before, 'building generation constraints never rewrites admitted material');
});

test('Film Shots generation keeps semantic source validation separate from its decoder schema', () => {
  const input = materialFixture(), answer = shotProposalV2(input.material);
  answer.shots[0].visual.props = ['floor-crystal'];
  answer.shots[0].continuity.cast[0].end = { ...answer.shots[0].continuity.cast[0].end, eyeline: 'floor-crystal' };
  const good = filmShotsStage.parse(answer, input); assert.equal(good.ok, true, good.error);
  assert.equal(good.value.plan.shots[0].visual.motion.destination, 'A cracked translucent crystal embedded in the stone floor', 'the move ends on what he ends up looking at');
  const unassigned = structuredClone(answer); unassigned.shots[0].visual.props = [];
  const fallback = filmShotsStage.parse(unassigned, input); assert.equal(fallback.ok, true, fallback.error);
  assert.equal(fallback.value.plan.shots[0].visual.motion.destination, 'steel door', 'an unassigned prop is never a destination: the move ends where he stands');
  const refused = filmShotsStage.parse(shotProposal(input.material), input);
  assert.equal(refused.ok, false); assert.match(refused.error, /version 2/);
  const wrongSource = structuredClone(answer); wrongSource.shots[0].slot = 1;
  assert.equal(filmShotsStage.parse(wrongSource, input).ok, false, 'the parser still enforces slot ordering');
  const oversized = structuredClone(answer); oversized.shots[0].visual.words = 'x'.repeat(STORYBOARD_MAX_SKETCH_PROMPT_CHARS + 1);
  const refusedLength = filmShotsStage.parse(oversized, input);
  assert.equal(refusedLength.ok, false); assert.match(refusedLength.error, /words|limit/);
});
