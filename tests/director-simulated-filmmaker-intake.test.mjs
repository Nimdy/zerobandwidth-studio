import test from 'node:test';
import assert from 'node:assert/strict';
import { typedDirectorStoryCommand } from '@/lib/director/story-development-server';
import { typedDirectorAssetCommand } from '@/lib/director/asset-development-server';
import { typedDirectorPlanningCommand } from '@/lib/director/project-conversation-server';
import { directorConversationEntry } from '@/lib/director/production-intent';

const prefix = text => `As the simulated filmmaker, ${text}`;
const hash = 'a'.repeat(64);
const storyBinding = { projectId: 'film-project', messageId: 'story-review', revision: 1, contentSha: hash, sourceSha: hash };
function storyReading() {
  return { sourceSha: hash, proposal: { binding: storyBinding }, adoption: null, adoptedProposal: null, stale: false };
}
const assetBinding = { projectId: 'film-project', storyMessageId: 'story-review', storyContentSha: hash, sourceSha: hash,
  lookArtifactId: 'look', lookContentSha: hash, lookInputsSha: hash, styleArtifactId: 'style', styleContentSha: hash, styleInputsSha: hash };
function assets() {
  return { binding: assetBinding, error: null, cards: ['Mira', 'Tern', 'Harbour', 'Beacon'].map((name, index) => ({
    cardId: `card-${index}`, cardSha: hash, name, officialId: null,
    candidates: [{ conceptId: `concept-${index}`, artSha256: hash, status: 'completed' }],
  })) };
}
function planning(stage = 'film-notes') {
  return { question: { binding: { messageId: 'planning-review', projectId: 'film-project', stage, key: '', artifactId: 'draft',
    artifactVersion: 1, contentSha: hash, inputsSha: hash }, options: ['A', 'B', 'C'].map(value => ({ value })) } };
}

test('simulated filmmaker story requests reach the existing exact proposal and adoption commands', () => {
  const reading = storyReading(), before = structuredClone(reading);
  for (const text of [
    'Create a new film project named A Light for the Tide lasting 40 seconds.',
    'Propose an original story. Do not adopt it or generate images yet.',
    'Adopt this exact story and start Film planning.',
    'Revise this story so the solid companion carries the lamp.',
    'Start Film Notes.',
  ]) {
    const expected = typedDirectorStoryCommand(text, reading, storyBinding.messageId);
    assert.ok(expected, text);
    assert.deepEqual(typedDirectorStoryCommand(prefix(text), reading, storyBinding.messageId), expected, text);
  }
  assert.deepEqual(reading, before);
});

test('simulated story authorship does not bypass the displayed proposal or turn a prohibition into consent', () => {
  const reading = storyReading();
  assert.throws(() => typedDirectorStoryCommand(prefix('Adopt this exact story.'), reading, 'older-review'), /current story proposal/);
  assert.throws(() => typedDirectorStoryCommand(prefix('Revise this story.'), { ...reading, proposal: null }, storyBinding.messageId), /current story proposal/);
  for (const text of ['Do not propose an original story.', 'Never write a story for this project.', 'Yes.']) {
    assert.equal(typedDirectorStoryCommand(prefix(text), reading, storyBinding.messageId), null, text);
  }
});

test('simulated asset requests retain exact card, candidate and bounded authorization identities', () => {
  const reading = assets(), before = structuredClone(reading);
  for (const text of ['Prepare the new assets.', 'Authorize asset concepts, with at most 4 new images.',
    'Draw 1 candidate for Mira.', 'Select candidate 1 for Mira.', 'Carry forward the new cast into Film pitches.']) {
    const expected = typedDirectorAssetCommand(text, reading);
    assert.ok(expected, text);
    assert.deepEqual(typedDirectorAssetCommand(prefix(text), reading), expected, text);
  }
  assert.deepEqual(reading, before);
});

test('simulated asset requests preserve source, count and completed-image refusals', () => {
  assert.throws(() => typedDirectorAssetCommand(prefix('Prepare the new assets.'), { ...assets(), binding: null }), /Adopt the story/);
  assert.throws(() => typedDirectorAssetCommand(prefix('Authorize asset concepts, with at most 5 new images.'), assets()), /one image per current new asset/);
  const unfinished = assets(); unfinished.cards[0].candidates[0].status = 'idle';
  assert.throws(() => typedDirectorAssetCommand(prefix('Select candidate 1 for Mira.'), unfinished), /no completed image/);
  assert.equal(typedDirectorAssetCommand(prefix('Do not generate 1 candidate for Mira.'), assets()), null);
});

test('simulated planning feedback reaches the currently displayed version without leaking actor wording into guidance', () => {
  for (const [stage, text] of [
    ['film-notes', 'Accept Film Notes.'],
    ['film-look', 'Choose A.'],
    ['film-look', 'Authorize A proofs, with at most 2 new images.'],
    ['film-design-style', 'Accept Film style lock.'],
    ['film-shots', 'Revise the last Shot so the companion remains separate from the lamp.'],
  ]) {
    const snapshot = planning(stage), before = structuredClone(snapshot);
    const expected = typedDirectorPlanningCommand(text, snapshot, 'planning-review');
    assert.ok(expected, text);
    assert.deepEqual(typedDirectorPlanningCommand(prefix(text), snapshot, 'planning-review'), expected, text);
    assert.deepEqual(snapshot, before);
  }
});

test('simulated planning consent still refuses missing, stale and differently named decisions', () => {
  assert.throws(() => typedDirectorPlanningCommand(prefix('Accept Film Notes.'), planning(), 'older-review'), /current question/);
  assert.throws(() => typedDirectorPlanningCommand(prefix('Choose A.'), { question: null }, 'planning-review'), /current question/);
  assert.throws(() => typedDirectorPlanningCommand(prefix('Accept Film cast.'), planning('film-design-style'), 'planning-review'), /different planning stage/);
  assert.equal(typedDirectorPlanningCommand(prefix('Do not accept Film Notes.'), planning(), 'planning-review'), null);
});

test('the explicit simulation marker preserves the raw turn and identifies the agent separately from an owner turn', () => {
  const raw = prefix('Adopt this exact story.');
  assert.deepEqual(directorConversationEntry(raw), { text: 'Adopt this exact story.', actor: 'agent', source: 'agent' });
  assert.deepEqual(directorConversationEntry('Adopt this exact story.'), { text: 'Adopt this exact story.', actor: 'human', source: 'artist' });
  assert.equal(raw, 'As the simulated filmmaker, Adopt this exact story.');
});
