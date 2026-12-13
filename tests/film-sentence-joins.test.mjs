/**
 * FILM WORDS ARE SENTENCES; THE COMPOSITION AROUND THEM IS GRAMMAR (film-panel@13, 2026-11-23, #256). Four Seasons take 7's
 * still words carried two composition defects the planner did not write:
 *   - shot 17, an `open` frame with nobody in it: "A wide shot of The wooden jetty stretches into the lake, …". A Film
 *     keeps the planner's words as written, so the board composer's own join (`afterOpener`, the article in lower case)
 *     was skipped; take 3's shots 17 and 22 did the same with her in shot ("A wide shot of Sunlight filters through …").
 *   - shot 16: "… near the fixed bench. Glass-sheltered lanterns." The words named the assigned prop's lanterns by the
 *     place's furniture name ("glass lanterns"), and the composer added the prop's phrase again as a label of its own,
 *     because it reads "the words already carry it" as the whole phrase, word for word.
 * From @13 an opener closes on the person in shot before a sentence (the join it already wrote for a pronoun), or takes
 * the words' leading article in lower case with nobody in shot; and a prop the words name by a shorter form of its own
 * bare-name phrase is not added again. No word of the planner's is added or dropped. @1 to @12 compose as recorded.
 *
 * Take 7's other two reported still-word defects are not the composer's and are not changed here: shot 33's "detail"
 * size has no size sentence because the composer writes none for a detail by design (`filmShotSizeSentence`), and shot
 * 10's "empty after she has passed" is the planner's own sentence. The fixture is take 7's accepted list
 * (`fixtures/film-take7-walks.json`, read through the app's GET routes on 2026-11-23).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { composeFilmScene } from '../lib/projects/planning/film-compose.ts';
import { filmOpenerJoin, propNamedShorter } from '../lib/projects/planning/compose-panel.ts';
import { readFilmShotProposal, createFilmShotProposal, filmPreviewContextOf } from '../lib/projects/planning/film-shot-proposal.ts';
import { compileFilmScenePlan, compileFilmShotPlan } from '../lib/projects/planning/film-plan.ts';
import { planningJsonValue, planningSha } from '../lib/projects/planning/staleness.ts';
import { filmPlanFixture, sceneProposal, shotProposal, filmVisualFixture } from './film-plan-fixture.mjs';

const fx = JSON.parse(readFileSync(new URL('./fixtures/film-take7-walks.json', import.meta.url), 'utf8'));
const good = (r) => { assert.equal(r.ok, true, r.error ?? JSON.stringify(r.errors)); return r.value ?? r; };
const shotOf = (proposal, n) => proposal.preview.shots.find((shot) => shot.slot === n - 1);
const recorded = () => good(readFilmShotProposal(fx.content, fx.scenePlan, fx.material));
const at = (version) => good(createFilmShotProposal(recorded().plan, fx.scenePlan, fx.material, filmPreviewContextOf(fx.content.preview), version));
const NEW = new Set(['opener-sentence', 'prop-named']);

const STILL_17 = "naturalistic documentary photography. A wide shot of the wooden jetty stretches into the lake, flanked by tall golden wheat stalks swaying in the heat, capturing the environment's living texture.";
const STILL_16 = 'naturalistic documentary photography. The glass lanterns cast a soft glow over the amber-tinted water, their reflections dancing across the still surface near the fixed bench.';

test("take 7's accepted film-panel@11 list still reads byte for byte, and @12 still binds shots 16 and 17 as recorded", () => {
  assert.equal(fx.content.preview.composerVersion, 'film-panel@11');
  assert.equal(planningSha(planningJsonValue(recorded())), fx.source.shots.contentSha, 'reading it changes no byte');
  assert.equal(shotOf(fx.content, 17).stillInstruction, STILL_17.replace('A wide shot of the wooden', 'A wide shot of The wooden'));
  assert.equal(shotOf(fx.content, 16).stillInstruction, `${STILL_16} Glass-sheltered lanterns.`);
  const at12 = at('film-panel@12');
  for (const n of [16, 17]) {
    assert.equal(shotOf(at12, n).stillInstruction, shotOf(fx.content, n).stillInstruction, `shot ${n}: @12 as recorded`);
    assert.equal(shotOf(at12, n).sketchPrompt, shotOf(fx.content, n).sketchPrompt, `shot ${n}: @12 sketch as recorded`);
  }
  assert.equal(at12.preview.notes.some((note) => NEW.has(note.code)), false, '@12 writes no @13 note');
});

test('film-panel@13 changes the still and sketch words of take 7 shots 16 and 17 only, and says why in two notes', () => {
  const before = at('film-panel@12'), after = at('film-panel@13');
  assert.equal(after.preview.composerVersion, 'film-panel@13');
  for (const shot of after.preview.shots) {
    const was = before.preview.shots.find((row) => row.slot === shot.slot), n = shot.slot + 1;
    assert.equal(shot.motionInstruction, was.motionInstruction, `shot ${n}: clip words unchanged`);
    assert.deepEqual(shot.adapter, was.adapter, `shot ${n}: adapter unchanged`);
    assert.equal(shot.seed, was.seed, `shot ${n}: seed unchanged`);
    assert.deepEqual(shot.picture, was.picture, `shot ${n}: picture fields unchanged`);
    if (n === 16 || n === 17) continue;
    assert.equal(shot.stillInstruction, was.stillInstruction, `shot ${n}: still unchanged`);
    assert.equal(shot.sketchPrompt, was.sketchPrompt, `shot ${n}: sketch unchanged`);
  }
  assert.equal(shotOf(after, 17).stillInstruction, STILL_17);
  assert.equal(shotOf(after, 17).sketchPrompt, shotOf(before, 17).sketchPrompt.replace('A wide shot of The wooden jetty', 'A wide shot of the wooden jetty'));
  assert.equal(shotOf(after, 16).stillInstruction, STILL_16);
  assert.equal(shotOf(after, 16).sketchPrompt, shotOf(before, 16).sketchPrompt.replace(' Glass-sheltered lanterns.', ''), 'the label leaves the sketch words too; the place paragraph stays');
  assert.deepEqual(after.preview.notes.filter((note) => !NEW.has(note.code)), before.preview.notes, 'every other note as @12 wrote it');
  assert.deepEqual(after.preview.notes.filter((note) => NEW.has(note.code)), [
    { code: 'prop-named', message: 'Shot 16: its words already name the assigned prop “Glass-sheltered lanterns” as “glass lanterns”, so the prop\'s phrase is not added again as a sentence of its own.' },
    { code: 'opener-sentence', message: 'Shot 17: its words begin a sentence (“The wooden jetty …”), so “A wide shot of” runs into them with their first word in lower case: “A wide shot of the wooden jetty …”.' },
  ]);
  /* The camera still ends on the lanterns the words name (film-panel@3), and the planner's words are all still there. */
  assert.match(shotOf(after, 16).motionInstruction, /The view pushes slowly in toward the glass lanterns\.$/);
  for (const n of [16, 17]) {
    const words = recorded().plan.shots[n - 1].visual.words;
    assert.ok(shotOf(after, n).stillInstruction.toLowerCase().includes(words.toLowerCase()), `shot ${n}: the planner's words, case of the first letter aside`);
  }
  /* Take 7's other open frames open on "She": the join they already had, unchanged and unnoted. */
  for (const n of [20, 31, 34]) assert.match(shotOf(after, n).stillInstruction, /(?:An extreme wide|A wide) shot of the woman\. /);
  assert.ok(readFilmShotProposal(JSON.parse(JSON.stringify(after)), fx.scenePlan, fx.material).ok, 'the @13 proposal reads back as recorded');
});

/* The synthetic hall: a man ("he"), a steel door, one place paragraph; the composer's own fixture. */
function hall({ visual = {}, props = [] } = {}, composerVersion) {
  const material = filmPlanFixture(), proposal = shotProposal(material);
  material.props = { props };
  for (const shot of proposal.shots) shot.visual = { ...filmVisualFixture(), ...visual };
  const scenePlan = good(compileFilmScenePlan(sceneProposal(material), material));
  const shots = good(compileFilmShotPlan(proposal, scenePlan, material));
  return good(composeFilmScene({ material, scenePlan, shots, artifactId: 'film-artifact', runSeed: 70707, names: [], ...(composerVersion ? { composerVersion } : {}) }));
}
const PLACE = 'A concrete hall with a steel door and a ceiling lamp.';
const OPEN = { frame: { kind: 'open', distance: 'wide' } };
const EMPTY = { presence: { kind: 'none' }, placement: 'unset', motion: { subject: null, envStems: ['Dust drifts through the lamplight.'], move: 'pull-back', destination: 'steel door' } };

test('@13: with someone in shot, an opener before a sentence names them and closes, as it already did before a pronoun', () => {
  const words = 'Dust hangs in the lamplight as he waits beside the steel door.';
  const now = hall({ visual: { ...OPEN, words } }), was = hall({ visual: { ...OPEN, words } }, 'film-panel@12');
  assert.equal(was.shots[0].panel.sketchPrompt, `A wide shot of ${words} The man is at the left third of the frame. ${PLACE}`, '@12 as it composed');
  assert.equal(now.shots[0].panel.sketchPrompt, `A wide shot of the man. The man is at the left third of the frame. ${words} ${PLACE}`);
  assert.ok(now.shots[0].stillInstruction.endsWith(`A wide shot of the man. The man is at the left third of the frame. ${words}`), now.shots[0].stillInstruction);
  assert.equal(now.notes.filter((note) => note.code === 'opener-sentence')[0].message,
    'Shot 1: its words begin a sentence of their own (“Dust hangs in …”), which “A wide shot of” cannot run into, so it names the person in frame and ends before them: “A wide shot of the man.”');
  /* A pronoun had this join before @13; nothing changes and nothing is noted. */
  const pronoun = (version) => hall({ visual: { ...OPEN, words: 'He waits beside the steel door.' } }, version);
  assert.equal(pronoun().shots[0].panel.sketchPrompt, pronoun('film-panel@12').shots[0].panel.sketchPrompt);
  assert.match(pronoun().shots[0].panel.sketchPrompt, /^A wide shot of the man\. The man is at the left third of the frame\. He waits/);
  assert.equal(pronoun().notes.some((note) => note.code === 'opener-sentence'), false);
  /* Words in lower case continue the opener's noun phrase, as written. */
  const phrase = 'the man beside the steel door, waiting under the ceiling lamp.';
  assert.equal(hall({ visual: { ...OPEN, words: phrase } }).shots[0].panel.sketchPrompt, hall({ visual: { ...OPEN, words: phrase } }, 'film-panel@12').shots[0].panel.sketchPrompt);
  /* A sized frame has no opener: unchanged. */
  const sized = 'Dust hangs in the lamplight as he waits beside the steel door.';
  assert.equal(hall({ visual: { words: sized } }).shots[0].stillInstruction, hall({ visual: { words: sized } }, 'film-panel@12').shots[0].stillInstruction);
});

/* SOMEONE IS IN SHOT, SO THE WORDS MUST SAY SO (compose-panel's no-person-in-words): a cast shot whose words name nobody is
   refused for the writer to fix, never rescued. The opener names only a person the words already put in shot. */
test('@13: the opener never names a person the words leave out; such a shot is refused exactly as at @12', () => {
  const nobody = 'The stone walls enclose the steel door.';
  const centred = (version) => {
    const material = filmPlanFixture(), proposal = shotProposal(material);
    for (const shot of proposal.shots) shot.visual = { ...filmVisualFixture(), ...OPEN, placement: 'centre', words: nobody };
    const scenePlan = good(compileFilmScenePlan(sceneProposal(material), material));
    return composeFilmScene({ material, scenePlan, shots: good(compileFilmShotPlan(proposal, scenePlan, material)), artifactId: 'film-artifact', runSeed: 70707, names: [],
      ...(version ? { composerVersion: version } : {}) });
  };
  for (const version of [undefined, 'film-panel@12']) {
    const result = centred(version);
    assert.equal(result.ok, false, `${version ?? 'current'}: refused`);
    assert.match(result.errors.map((row) => row.message).join('\n'), /shots\[0\]\.visual\.words: Someone is in this shot, and nothing in its words says so/);
  }
  /* Placed at a third, the figure sentence names him already, so it composes at both; @13 only lowers the article. */
  const placed = (version) => hall({ visual: { ...OPEN, words: nobody } }, version).shots[0].panel.sketchPrompt;
  assert.equal(placed('film-panel@12'), `A wide shot of ${nobody} The man is at the left third of the frame. ${PLACE}`);
  assert.equal(placed(), `A wide shot of the stone walls enclose the steel door. The man is at the left third of the frame. ${PLACE}`);
});

test('@13: with nobody in shot, the opener runs into the words with their leading article in lower case, and nothing else', () => {
  const words = 'The steel door stands closed under the ceiling lamp.';
  const now = hall({ visual: { ...OPEN, ...EMPTY, words } }), was = hall({ visual: { ...OPEN, ...EMPTY, words } }, 'film-panel@12');
  assert.equal(was.shots[0].panel.sketchPrompt, `A wide shot of ${words} ${PLACE}`);
  assert.equal(now.shots[0].panel.sketchPrompt, `A wide shot of the steel door stands closed under the ceiling lamp. ${PLACE}`);
  assert.equal(now.shots[0].motionInstruction, was.shots[0].motionInstruction);
  assert.equal(now.notes.filter((note) => note.code === 'opener-sentence')[0].message,
    'Shot 1: its words begin a sentence (“The steel door …”), so “A wide shot of” runs into them with their first word in lower case: “A wide shot of the steel door …”.');
  /* Any other first word is left as written: lowering it would guess at a proper noun, and the join stays ungrammatical (open, #256). */
  const other = 'Dust hangs over the steel door.';
  assert.equal(hall({ visual: { ...OPEN, ...EMPTY, words: other } }).shots[0].panel.sketchPrompt, `A wide shot of ${other} ${PLACE}`);
  assert.equal(hall({ visual: { ...OPEN, ...EMPTY, words: other } }).notes.some((note) => note.code === 'opener-sentence'), false);
});

const LANTERNS = { id: 'hall-lanterns', phrase: 'Glass-sheltered lanterns', sizeAnchor: 'overhead', allowedPlaceIds: ['hall'], maxShare: 1, kind: 'light', nearHead: 'never' };

test('@13: a prop the words name by a shorter form of its own phrase is not added again; @12 adds it as recorded', () => {
  const words = 'The glass lanterns glow beside the steel door.';
  const composed = (version, over = words) => hall({ visual: { ...EMPTY, props: [LANTERNS.id], words: over }, props: [LANTERNS] }, version);
  assert.equal(composed('film-panel@12').shots[0].panel.sketchPrompt, `${words} Glass-sheltered lanterns. ${PLACE}`);
  assert.equal(composed().shots[0].panel.sketchPrompt, `${words} ${PLACE}`);
  assert.ok(composed().shots[0].stillInstruction.endsWith(words), composed().shots[0].stillInstruction);
  /* The fixture's two shots carry the same picture, so each says it. */
  assert.deepEqual(composed().notes.filter((note) => note.code === 'prop-named').map((note) => note.message), [1, 2].map((n) =>
    `Shot ${n}: its words already name the assigned prop “Glass-sheltered lanterns” as “glass lanterns”, so the prop's phrase is not added again as a sentence of its own.`));
  /* Not named by a shorter form: the phrase is added at @13 as before, and no note says otherwise. */
  for (const unnamed of ['The lanterns glow beside the steel door.', 'A glass lantern glows beside the steel door.', 'Dust drifts past the steel door.']) {
    assert.equal(composed(undefined, unnamed).shots[0].panel.sketchPrompt, `${unnamed} Glass-sheltered lanterns. ${PLACE}`, unnamed);
    assert.equal(composed(undefined, unnamed).notes.some((note) => note.code === 'prop-named'), false, unnamed);
  }
  /* Named whole, it was never added. */
  const whole = 'Glass-sheltered lanterns glow beside the steel door.';
  assert.equal(composed(undefined, whole).shots[0].panel.sketchPrompt, `${whole} ${PLACE}`);
  assert.equal(composed('film-panel@12', whole).shots[0].panel.sketchPrompt, `${whole} ${PLACE}`);
});

test('the opener join: a sentence by its capital, the person named only when the words have them, else an article lowered', () => {
  const HER = { referent: 'The woman', pronoun: 'she' };
  for (const [words, person, join] of [
    ['The wooden jetty stretches into the lake.', null, 'article'], ['A wooden jetty stretches into the lake.', null, 'article'],
    ['An old jetty stretches into the lake.', null, 'article'], ['  The wooden jetty, at dusk.', null, 'article'],
    ['Tall golden wheat sways in the heat.', null, null], ['the wooden jetty at dusk', null, null], ['Theatre lights glow.', null, null],
    ['Sunlight filters through the canopy as she stands.', HER, 'names-person'], ['The woman stands at the gate.', HER, 'names-person'],
    ['Wind rustles the canopy as she waits.', HER, 'names-person'],
    /* Words that name nobody: never the person; the article as with nobody in shot, and the shot is refused or placed as before. */
    ['The stone walls enclose the gate.', HER, 'article'], ['Wind rustles the canopy.', HER, null],
    ['She stands at the gate.', HER, null], ['He waits.', HER, null], ['Their eyes meet.', HER, null], ['she stands at the gate.', HER, null],
    ['the woman at the gate, waiting', HER, null],
  ]) assert.equal(filmOpenerJoin(words, person), join, `${JSON.stringify(words)} ${JSON.stringify(person)}`);
});

test('a shorter name for a prop is its noun with one of its own describing words; anything else is not', () => {
  for (const [words, phrase, named] of [
    ['The glass lanterns cast a soft glow.', 'Glass-sheltered lanterns', 'glass lanterns'],
    ['THE GLASS LANTERNS', 'Glass-sheltered lanterns', 'GLASS LANTERNS'],
    ['The sheltered lanterns glow.', 'Glass-sheltered lanterns', 'sheltered lanterns'],
    ['She waits at the wooden gate.', 'Moss-framed wooden gate', 'wooden gate'],
    ['She sits on the granite bench.', 'Flat granite bench', 'granite bench'],
    ['She climbs the entry steps.', 'Timber entry steps', 'entry steps'],
    ['The lanterns glow.', 'Glass-sheltered lanterns', null],
    ['A glass lantern glows.', 'Glass-sheltered lanterns', null],
    ['The glassy lanterns glow.', 'Glass-sheltered lanterns', null],
    ['Lanterns hang.', 'Lanterns', null],
    /* A phrase that goes on past its noun: its last word is not its noun. */
    ['Warm light spills from the house.', 'Single rectangular window emitting warm interior light', null],
    ['A cool glow falls on the path.', 'Dark metal lantern casting a cool glow', null],
    ['She grips the iron railing.', 'Old stone span with wooden plank and iron railing', null],
    ['Wet ground shines.', 'fallen cherry blossoms scattered along the path and ground', null],
    ['She stands under the hanging lantern.', 'single hanging lantern', null],
  ]) assert.equal(propNamedShorter(words, phrase), named, `${JSON.stringify(words)} / ${JSON.stringify(phrase)}`);
});
