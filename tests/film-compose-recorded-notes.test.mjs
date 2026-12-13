/**
 * A FILM COMPOSER'S NOTES ARE RECORDED WORDS (2026-11-23). A Film shot list records its composer's notes in its preview
 * beside the still and motion words, and `readFilmShotProposal` recomposes the whole preview with the recorded composer
 * version and compares the hash. On 2026-11-20 d231a1e reworded the seen-from-behind note for every version at once
 * ("faces the the far end of the path" became "faces the far end of the path"), and Four Seasons take 4's accepted
 * film-panel@7 list stopped reading: "The Film preview differs from its recorded words…", so its board could not be
 * projected or refreshed. Read on the Spark through GET routes on 2026-11-23, every other Film list (takes 2-7 and The
 * Road That Remembers, every version) still read; take 4's four versions all failed, on those two notes alone.
 *
 * So the composer words each note by the version that wrote it (`filmComposerNote`), and this file pins:
 *   - take 4's accepted list (`fixtures/film-take4-recorded-notes.json`), read byte for byte and projected;
 *   - every Film composer note's words for every composer version, from sample inputs;
 *   - the adapter lane's reasons and the shared panel composer's notes, which a Film list records as its notes too;
 *   - what every composer version writes for two real accepted lists (take 4 and take 7): their notes and their words.
 * A wording changed for versions that already recorded it fails here. Word the change from a new composer version
 * (FILM_COMPOSER_VERSIONS) and pin it from that version; the versions before it keep theirs, typos included.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { composeFilmScene, filmComposerNote, FILM_COMPOSER_NOTE_CODES, FILM_COMPOSER_VERSION } from '../lib/projects/planning/film-compose.ts';
import { composeVisualPanel } from '../lib/projects/planning/compose-panel.ts';
import { readFilmShotProposal, createFilmShotProposal, composeRecordedFilmShotProposal, filmPreviewContextOf } from '../lib/projects/planning/film-shot-proposal.ts';
import { readFilmShotPlan } from '../lib/projects/planning/film-plan.ts';
import { FILM_COMPOSER_VERSIONS } from '../lib/projects/film-board-types.ts';
import { filmShotAdapterLane } from '../lib/projects/film-adapter-lane.ts';
import { planningJsonValue, planningSha } from '../lib/projects/planning/staleness.ts';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const take4 = fixture('film-take4-recorded-notes.json'), take7 = fixture('film-take7-walks.json');
const good = (r) => { assert.equal(r.ok, true, r.error ?? JSON.stringify(r.errors)); return r.value ?? r; };
const sha = (value) => planningSha(planningJsonValue(value)).slice(0, 16);
const BUMP = 'a recorded wording changed for a version that already wrote it: word the change from a new composer version and pin it from there';
/** The pinned text at a version: the last entry whose first version is at or before it. */
const at = (pins, version) => pins.filter(([from]) => FILM_COMPOSER_VERSIONS.indexOf(from) <= FILM_COMPOSER_VERSIONS.indexOf(version)).at(-1)?.[1];
const wellFormed = (pins) => {
  assert.equal(pins[0][0], 'film-panel@1', 'every pin starts at the first version');
  for (const [from] of pins) assert.ok(FILM_COMPOSER_VERSIONS.includes(from), from);
  assert.deepEqual(pins.map(([from]) => FILM_COMPOSER_VERSIONS.indexOf(from)), pins.map(([from]) => FILM_COMPOSER_VERSIONS.indexOf(from)).sort((a, b) => a - b));
};

test("take 4's accepted film-panel@7 list reads byte for byte, its doubled article included, and its board projects", () => {
  assert.equal(take4.source.shots.status, 'accepted');
  assert.equal(planningSha(take4.content), take4.source.shots.contentSha, 'the fixture is the accepted bytes');
  assert.equal(take4.content.preview.composerVersion, 'film-panel@7');
  const doubled = take4.content.preview.notes.filter((note) => note.message.includes('faces the the far end of the path'));
  assert.deepEqual(doubled.map((note) => note.message.slice(0, note.message.indexOf(':'))), ['Shot 17', 'Shot 20'], 'the recorded words carry the typo');
  const read = good(readFilmShotProposal(take4.content, take4.scenePlan, take4.material));
  assert.deepEqual(read, take4.content);
  const projected = good(composeRecordedFilmShotProposal(take4.content, take4.scenePlan, take4.material, 'film-artifact'));
  assert.deepEqual(projected.notes, take4.content.preview.notes, 'the board projection recomposes the recorded notes');
  assert.deepEqual(projected.shots.map((shot) => [shot.stillInstruction, shot.motionInstruction]),
    take4.content.preview.shots.map((shot) => [shot.stillInstruction, shot.motionInstruction]));
  /* A list composed today from the same plan words the mark with its own article. */
  const now = good(createFilmShotProposal(read.plan, take4.scenePlan, take4.material, filmPreviewContextOf(take4.content.preview)));
  assert.equal(now.preview.composerVersion, FILM_COMPOSER_VERSION);
  assert.ok(now.preview.notes.some((note) => note.message === 'Shot 17: the person in frame faces the far end of the path, beyond where they stand from the camera, so the still shows them from behind.'));
  assert.equal(now.preview.notes.some((note) => note.message.includes('the the ')), false);
});

const ADAPTER = { sha256: `ab12cd34ef56${'0'.repeat(52)}`, subject: 'Bandwidth', trigger: 'bndwdth', strength: 1 };
const FACES = (toward) => `Shot 17: the person in frame faces ${toward}, beyond where they stand from the camera, so the still shows them from behind.`;
/** Each note the Film composer writes, from a sample input, and its exact words from the version that first wrote them. */
const PINNED_NOTES = [
  [{ code: 'seen-from-behind', slot: 16, toward: 'the far end of the path' }, [['film-panel@1', FACES('the the far end of the path')], ['film-panel@8', FACES('the far end of the path')]]],
  [{ code: 'seen-from-behind', slot: 16, toward: 'a wooden bench' }, [['film-panel@1', FACES('the a wooden bench')], ['film-panel@8', FACES('a wooden bench')]]],
  [{ code: 'seen-from-behind', slot: 16, toward: 'Stone steps' }, [['film-panel@1', FACES('the Stone steps')], ['film-panel@8', FACES('the stone steps')]]],
  [{ code: 'seen-from-behind', slot: 16, toward: 'mossy wooden bench' }, [['film-panel@1', FACES('the mossy wooden bench')]]],
  [{ code: 'destination-shown', slot: 16, chosen: 'the foot of the trail', derived: 'the far end of the path' },
    [['film-panel@1', 'Shot 17: the camera ends on "the foot of the trail", which its picture shows; the plan\'s "the far end of the path" is not in it.']]],
  [{ code: 'destination-none', slot: 2, derived: 'mossy wooden bench' },
    [['film-panel@1', 'Shot 3: its picture names nothing for the camera to end on (the plan\'s "mossy wooden bench" is not in it), so the move is left to the model.']]],
  [{ code: 'push-in-person', slot: 0, destination: 'weathered stone step' },
    [['film-panel@1', 'Shot 1: a push-in toward the weathered stone step with someone in frame leaves them, so the clip\'s words say no camera move and the move is left to the model.']]],
  [{ code: 'pull-back-person', slot: 8, destination: 'the far end of the jetty' },
    [['film-panel@1', 'Shot 9: a pull-back from the far end of the jetty with someone in frame loses them as often as it keeps them, so the clip\'s words say no camera move and the move is left to the model.']]],
  [{ code: 'start-named', slot: 2, removed: ['from the foot of a path', 'at the wooden gate'] },
    [['film-panel@1', 'Shot 3: the clip\'s words said where the person starts (“from the foot of a path”, “at the wooden gate”). The still already shows where they are, and a start named in a clip\'s words is drawn as someone else standing there or walked back to, so the words keep what they do and where they go.']]],
  [{ code: 'walk-end-behind', slot: 0, removed: ['onto the weathered stone step'] },
    [['film-panel@1', 'Shot 1: its still shows the person facing the camera, already in front of where the clip\'s words ended the walk (“onto the weathered stone step”). A clip told to end a walk behind them turns them round and walks them back to it, so the words keep the walk and leave its end to the picture.']]],
  [{ code: 'trained-adapter', slot: 0, adapter: ADAPTER },
    [['film-panel@1', 'Shot 1: renders with Bandwidth\'s trained LoRA · trigger “bndwdth” · ab12cd34ef56 · strength 1; “bndwdth” is the subject of its motion words.']]],
  [{ code: 'trained-adapter-not-used', slot: 12, dropped: ADAPTER },
    [['film-panel@1', 'Shot 13: its motion subject line is dropped from the clip\'s words, so “bndwdth” has nothing to be the subject of; it renders without Bandwidth\'s adapter.']]],
  [{ code: 'trained-adapter-not-used', slot: 12, reason: 'The lane says why.' }, [['film-panel@1', 'Shot 13: The lane says why.']]],
  /* Written from film-panel@13 on (film-sentence-joins.test.mjs); their words are the same whichever version asks. */
  [{ code: 'opener-sentence', slot: 16, join: 'names-person', wording: 'A wide shot of', asWritten: 'Sunlight filters through', composed: 'A wide shot of the woman.' },
    [['film-panel@1', 'Shot 17: its words begin a sentence of their own (“Sunlight filters through …”), which “A wide shot of” cannot run into, so it names the person in frame and ends before them: “A wide shot of the woman.”']]],
  [{ code: 'opener-sentence', slot: 16, join: 'article', wording: 'A wide shot of', asWritten: 'The wooden jetty', composed: 'A wide shot of the wooden jetty' },
    [['film-panel@1', 'Shot 17: its words begin a sentence (“The wooden jetty …”), so “A wide shot of” runs into them with their first word in lower case: “A wide shot of the wooden jetty …”.']]],
  [{ code: 'prop-named', slot: 15, phrase: 'Glass-sheltered lanterns', named: 'glass lanterns' },
    [['film-panel@1', 'Shot 16: its words already name the assigned prop “Glass-sheltered lanterns” as “glass lanterns”, so the prop\'s phrase is not added again as a sentence of its own.']]],
];

test('every note the Film composer writes is pinned word for word, for every composer version', () => {
  assert.deepEqual([...new Set(PINNED_NOTES.map(([input]) => input.code))].sort(), [...FILM_COMPOSER_NOTE_CODES].sort(), 'every note code has a pinned sample');
  for (const [, pins] of PINNED_NOTES) wellFormed(pins);
  for (const version of FILM_COMPOSER_VERSIONS) for (const [input, pins] of PINNED_NOTES) {
    assert.deepEqual(filmComposerNote(version, input), { code: input.code, message: at(pins, version) }, `${version} ${JSON.stringify(input)}: ${BUMP}`);
  }
});

/* The trained-adapter lane's reasons are the words of an @8-and-later "trained-adapter-not-used" note. */
const LANE = { presence: { kind: 'cast', characterId: 'c1' }, person: { pronoun: 'she', form: 'a woman' }, subjectLine: 'She walks to the gate.' };
const OWN = (state, over = {}) => ({ characterId: 'c1', sha256: ADAPTER.sha256, subject: 'Bandwidth', trigger: 'bndwdth', state, ...over });
const PINNED_REASONS = [
  [{ adapters: [OWN('candidate')] }, 'Bandwidth has trained adapters, but none is finalized (available in Train → Use), so this shot renders without one.'],
  [{ adapters: [OWN('available'), OWN('available', { sha256: `cd34ef56ab12${'0'.repeat(52)}` })] },
    'Bandwidth has 2 finalized adapters (ab12cd34ef56, cd34ef56ab12); with no single one to choose, this shot renders without one. Retire all but one in Train → Use.'],
  [{ adapters: [OWN('available', { trigger: '' })] }, 'Bandwidth\'s adapter ab12cd34ef56 records no usable trigger, so this shot renders without it.'],
  [{ adapters: [OWN('available')], subjectLine: null }, 'This shot has no motion subject line for “bndwdth” to be the subject of, so it renders without Bandwidth\'s adapter.'],
  [{ adapters: [OWN('available')], subjectLine: 'Snow drifts past her as she looks up.' },
    'Its motion subject line does not open on Bandwidth (“Snow drifts past her…”), so “bndwdth” cannot be its subject, and a trigger that is not the subject draws the place without her (MEASURED_REFERENCE §8co). It renders without Bandwidth\'s adapter.'],
];

test('the trained-adapter lane\'s reasons, which @8 and later record as notes, are pinned word for word', () => {
  for (const [over, reason] of PINNED_REASONS) {
    const lane = filmShotAdapterLane({ ...LANE, ...over, enabled: true });
    assert.equal(lane.reason, reason, BUMP);
    for (const version of FILM_COMPOSER_VERSIONS) assert.equal(filmComposerNote(version, { code: 'trained-adapter-not-used', slot: 0, reason: lane.reason }).message, `Shot 1: ${reason}`);
  }
});

/* The shared panel composer's notes reach a Film list's recorded notes unchanged; they are the same for every Film version. */
const PANEL = (() => {
  const plan = good(readFilmShotPlan(take7.content.plan, take7.scenePlan, take7.material));
  const visual = plan.shots[1].visual, person = take7.material.presence.people[0];
  const second = { characterId: 'second-person', pronoun: 'he', form: 'a man', wardrobe: null };
  const dressed = { ...person, wardrobe: { origin: 'artist', text: { upper: 'She wears a grey wool coat.', full: 'She wears a grey wool coat and boots.', hand: 'A grey wool cuff shows at her wrist.', back: 'Her grey wool coat hangs to her knees.' } } };
  const design = (people) => ({ places: take7.material.places, props: take7.material.props.props, presence: { ...take7.material.presence, people } });
  const filler = ' She keeps walking slowly along the straight stone path toward the wooden gate in the cool dawn light.'.repeat(5);
  return [
    ['cast, no confirmed wardrobe', visual, design([person]), [['P15', 'No confirmed wardrobe for this cast member, so none is composed (D5). Confirm it against the reference.']]],
    ['hand wardrobe asked for a person in frame', { ...visual, presence: { ...visual.presence, wardrobe: 'hand' } }, design([dressed]),
      [['WARDROBE-VIEW', 'The hand wardrobe was asked for a panel that places the person in frame; the upper wardrobe is composed.']]],
    ['nobody in a sized view', { ...visual, presence: { kind: 'none' }, placement: 'unset', words: 'The straight stone path lies empty in the dawn light.' }, design([person]),
      [['size-in-words', 'A medium view with nobody in it: the words carry the framing; no size clause is composed.']]],
    ['two people', { ...visual, presence: { kind: 'ensemble', members: [{ characterId: person.characterId, wardrobe: 'upper' }, { characterId: 'second-person', wardrobe: 'upper' }] },
      placement: 'unset', words: 'The woman and the man walk together along the straight stone path.' }, design([person, second]),
      [['P15', `No confirmed wardrobe for ${person.characterId}, so none is composed.`], ['P15', 'No confirmed wardrobe for second-person, so none is composed.'],
        ['ensemble-frame', 'The selected framing is composed for both people; this plural wording has not been visually qualified.']]],
  ].map(([name, spec, panelDesign, notes]) => ({ name, spec, design: panelDesign, notes }))
    .concat([{ name: 'over the budget', spec: { ...visual, words: `${visual.words}${filler}` }, design: design([person]), notes: 'budget' }]);
})();

test('the shared panel composer\'s notes a Film list records are pinned word for word, for every composer version', () => {
  for (const version of FILM_COMPOSER_VERSIONS) for (const sample of PANEL) {
    const composed = good(composeVisualPanel({ spec: sample.spec, slot: 1, title: 'Sample', key: 'film:sample', design: sample.design,
      timing: { sceneNumber: 1, holdSeconds: 5, description: '120 frames at 24 fps' }, timingKind: 'frames', composerVersion: version, preserveWords: true,
      artifactId: 'film-artifact', runSeed: 70707, mode: 'director', castNames: [], referenceSha256ByCharacter: {} }));
    if (sample.notes === 'budget') {
      assert.deepEqual(composed.notes.filter((note) => note.code === 'budget'),
        [{ code: 'budget', message: `The composed text is ${composed.panel.sketchPrompt.length} characters, over the 1400-character budget.` }], `${version} ${sample.name}: ${BUMP}`);
      assert.ok(composed.panel.sketchPrompt.length > 1400);
    } else assert.deepEqual(composed.notes.map((note) => [note.code, note.message]), sample.notes, `${version} ${sample.name}: ${BUMP}`);
  }
});

/*
 * What every composer version writes for two real accepted lists, notes and words apart (the first 16 hex of each sha):
 * take 4 (accepted at film-panel@7) and take 7 (accepted at film-panel@11). @1 to @5 refuse take 4's plan. A version
 * added later adds its own row; an existing row changes only if a recorded composer changed.
 */
const PINNED_LISTS = {
  take4: {
    'film-panel@1': 'refused', 'film-panel@2': 'refused', 'film-panel@3': 'refused', 'film-panel@4': 'refused', 'film-panel@5': 'refused',
    'film-panel@6': ['904ad1dc1dfb39ef', 'a6c3c4c90097fe5d'], 'film-panel@7': ['904ad1dc1dfb39ef', 'b799aaed3e967a60'],
    'film-panel@8': ['0b4863a80b2b7198', 'b799aaed3e967a60'], 'film-panel@9': ['bc5659da51d151fc', '75251db61e44dd28'],
    'film-panel@10': ['bc5659da51d151fc', '75251db61e44dd28'], 'film-panel@11': ['f1771f00eddeafb8', '3e0daf8c0eb574a2'],
    'film-panel@12': ['68e52f82b74bc7b7', '13b74fbe019180d0'], 'film-panel@13': ['68e52f82b74bc7b7', '13b74fbe019180d0'],
    'film-panel@14': ['68e52f82b74bc7b7', '13b74fbe019180d0'],
  },
  take7: {
    'film-panel@1': ['dfd518400b40ddd0', 'd416a85d76796645'], 'film-panel@2': ['dfd518400b40ddd0', 'cf7bc742d54f686c'],
    'film-panel@3': ['bee51d4a88011c38', '7eb11f5d39ae8050'], 'film-panel@4': ['bee51d4a88011c38', '118dce2985c9f4e3'],
    'film-panel@5': ['bee51d4a88011c38', '118dce2985c9f4e3'], 'film-panel@6': ['024a698ce84f02ba', 'ee2a9e1269dc1700'],
    'film-panel@7': ['024a698ce84f02ba', '22ef1d3f0eb8fa2c'], 'film-panel@8': ['ef7920ef96ae8f24', 'c8c48507805fe399'],
    'film-panel@9': ['3cdb135b9b848391', 'fb986ebeed294f80'], 'film-panel@10': ['3cdb135b9b848391', 'b6a99ef3406575ae'],
    'film-panel@11': ['9e91e4032ffa64a4', '7c0b85ee2d436b2c'], 'film-panel@12': ['c798a8f03447c567', '2bde95d9c35ca635'],
    'film-panel@13': ['26a8db3eba72e7d3', 'e310ceadc86d4ac2'], 'film-panel@14': ['26a8db3eba72e7d3', 'e310ceadc86d4ac2'],
  },
};

test('every composer version writes exactly its pinned notes and words for two real accepted lists', () => {
  for (const [name, fx] of [['take4', take4], ['take7', take7]]) {
    assert.deepEqual(Object.keys(PINNED_LISTS[name]), [...FILM_COMPOSER_VERSIONS], `${name}: a new composer version pins what it writes for this list`);
    const plan = good(readFilmShotPlan(fx.content.plan, fx.scenePlan, fx.material));
    for (const version of FILM_COMPOSER_VERSIONS) {
      const result = composeFilmScene({ shots: plan, scenePlan: fx.scenePlan, material: fx.material, artifactId: 'film-artifact', runSeed: fx.content.preview.runSeed,
        names: fx.content.preview.names, referenceSha256ByCharacter: fx.content.preview.wardrobeReferenceSha256ByCharacter,
        trainedAdapters: fx.content.preview.trainedAdapters, composerVersion: version });
      const words = result.ok ? result.shots.map((shot) => ({ slot: shot.slot, sketchPrompt: shot.panel.sketchPrompt, still: shot.stillInstruction, motion: shot.motionInstruction, adapter: shot.adapter })) : null;
      const got = result.ok ? [sha(result.notes), sha(words)] : 'refused';
      assert.deepEqual(got, PINNED_LISTS[name][version], `${name} ${version}: ${BUMP}${result.ok ? `\n${result.notes.map((note) => `${note.code}: ${note.message}`).join('\n')}` : ''}`);
      if (version === fx.content.preview.composerVersion) assert.deepEqual(result.notes, fx.content.preview.notes, `${name} recomposes its recorded notes at its own version`);
    }
  }
});
