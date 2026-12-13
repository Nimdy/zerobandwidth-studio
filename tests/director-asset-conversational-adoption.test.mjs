import test from 'node:test';
import assert from 'node:assert/strict';
import { typedDirectorAssetCommand } from '@/lib/director/asset-development-server';

const sha = 'a'.repeat(64), imageSha = 'b'.repeat(64);
const binding = { projectId: 'film-project', storyMessageId: 'story', storyContentSha: sha, sourceSha: sha,
  lookArtifactId: 'look', lookContentSha: sha, lookInputsSha: sha, styleArtifactId: 'style', styleContentSha: sha, styleInputsSha: sha };
const form = { embodiment: 'human', form: 'a woman', pronoun: 'she' };
function reading() {
  return { binding, error: null, castNeeds: [{ index: 0, needs: 'The beacon keeper', why: 'Keeps the light burning', embodiment: 'human' }],
    cards: [{ cardId: 'mira-card', cardSha: sha, kind: 'character', name: 'Mira', role: 'Keeps the light burning',
      officialId: null, selectedConceptId: 'selected-concept', reviewed: true, proposedCastForm: form,
      candidates: [{ conceptId: 'selected-concept', artSha256: imageSha, runId: 'selected-run', status: 'completed' }] }] };
}
const wording = "I reviewed Mira's selected full-figure image. Make Mira official using the proposed form and story role for the first listed role.";
const command = { kind: 'make-asset-official', binding, cardId: 'mira-card', cardSha: sha, conceptId: 'selected-concept',
  artSha256: imageSha, castForm: form, pitchNeedIndex: 0 };

test('ordinary and simulated filmmaker review can adopt the exact selected character through the existing command', () => {
  for (const prefix of ['', 'As the simulated filmmaker, ']) {
    const source = reading(), before = structuredClone(source);
    assert.deepEqual(typedDirectorAssetCommand(prefix + wording, source), command);
    assert.deepEqual(source, before, 'parsing cannot pick, create or adopt an asset');
  }
});

test('an explicit current cast-need name is equivalent to its displayed role number', () => {
  const text = wording.replace('the first listed role', 'the "The beacon keeper" role');
  assert.deepEqual(typedDirectorAssetCommand(text, reading()), command);
});

test('a reviewed new location uses its exact selected image without character anatomy or a cast role', () => {
  const source = reading();
  source.cards[0] = { ...source.cards[0], kind: 'place', name: 'Beacon', role: 'Story location', proposedCastForm: null };
  const result = typedDirectorAssetCommand("I reviewed Beacon's selected image. Make Beacon official.", source);
  assert.deepEqual(result, { kind: 'make-asset-official', binding, cardId: 'mira-card', cardSha: sha,
    conceptId: 'selected-concept', artSha256: imageSha });
});

test('adoption requires an explicit visual review and an existing exact completed pick', () => {
  assert.throws(() => typedDirectorAssetCommand(wording.split('. ')[1], reading()), /review.*selected.*image/i);
  for (const change of [
    card => { card.reviewed = false; },
    card => { card.selectedConceptId = null; },
    card => { card.candidates[0].status = 'idle'; },
    card => { card.candidates[0].artSha256 = null; },
  ]) {
    const source = reading(); change(source.cards[0]);
    assert.throws(() => typedDirectorAssetCommand(wording, source), /selected|pick|completed|review/i);
  }
});

test('a name alone cannot silently approve a form or assign an artist role', () => {
  assert.throws(() => typedDirectorAssetCommand("I reviewed Mira's selected full-figure image. Make Mira official.", reading()), /form.*story role/i);
  assert.throws(() => typedDirectorAssetCommand(wording.replace(' for the first listed role', ''), reading()), /cast.*role|listed role/i);
  const source = reading(); source.cards[0].proposedCastForm = null;
  assert.throws(() => typedDirectorAssetCommand(wording, source), /proposed.*form/i);
});

test('ambiguous, missing and out-of-range cast needs refuse rather than guess a role', () => {
  const duplicate = reading(); duplicate.castNeeds.push({ ...duplicate.castNeeds[0], index: 1 });
  const named = wording.replace('the first listed role', 'the "The beacon keeper" role');
  assert.throws(() => typedDirectorAssetCommand(named, duplicate), /one exact|ambiguous/i);
  assert.throws(() => typedDirectorAssetCommand(wording.replace('first', 'third'), reading()), /cast.*role|listed role/i);
  const absent = reading(); absent.castNeeds = [];
  assert.throws(() => typedDirectorAssetCommand(wording, absent), /cast.*role|listed role/i);
});

test('a stale phase and an unknown asset name cannot fall through to invented adoption', () => {
  const stale = reading(); stale.error = 'The exact Film direction changed.';
  assert.throws(() => typedDirectorAssetCommand(wording, stale), /direction changed/i);
  assert.throws(() => typedDirectorAssetCommand(wording.replaceAll('Mira', 'Unknown'), reading()), /one.*asset|current.*asset/i);
  assert.equal(typedDirectorAssetCommand("Do not make Mira official.", reading()), null);
});

test('questions, hedges and conditional review discussion are not an adoption instruction', () => {
  const question = wording.replace('Make Mira', 'Should I make Mira');
  for (const text of [question, question.replace('Should I', 'Could we'),
    wording.replace('Make Mira', 'Maybe make Mira'), wording.replace('Make Mira', 'If it is ready, make Mira'),
    wording.replace('official using', 'official if it is ready using'), wording.replace(/\.$/, '?')]) {
    for (const prefix of ['', 'As the simulated filmmaker, ']) {
      assert.equal(typedDirectorAssetCommand(prefix + text, reading()), null, text);
    }
  }
  assert.deepEqual(typedDirectorAssetCommand(wording.replace('Make Mira', 'Please make Mira'), reading()), command);
});
