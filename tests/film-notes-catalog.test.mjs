import test from 'node:test';
import assert from 'node:assert/strict';
import { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, parseFilmNotesReading } from '../lib/projects/planning/film-notes.ts';
import { filmNotesMessages } from '../lib/projects/planning/prompts/film-notes.ts';

const source = { version: 1, treatment: '# Entry\r\nDuration: 4.02 seconds\r\nAL:  Wait. 🛰️\r\nAL:  Wait. 🛰️\r\n# Exit\r\nBEA: 日本語。\r\n', brief: '' };
const page = filmNotesPages(source)[0];
const answer = () => ({ version: 2, pageId: page.pageId, headings: ['L1', 'L5'], dialogue: [
  { speaker: 'L3:prefix', spoken: 'L3:after' }, { speaker: 'L4:prefix', spoken: 'L4:after' },
  { speaker: 'L6:prefix', spoken: 'L6:after' },
], durations: [{ value: 'L2:number1', context: 'L2' }], ambiguities: [] });

test('catalog-selected citations preserve repeated turns, CRLF, whitespace and Unicode without model offsets', () => {
  const reading = mergeFilmNotesPages([parseFilmNotesPage(answer(), page, source)], source);
  assert.deepEqual(reading.notes.scenes.flatMap(scene => scene.dialogue).map(line => line.text), ['  Wait. 🛰️', '  Wait. 🛰️', ' 日本語。']);
  assert.deepEqual(reading.notes.source, source);
  assert.equal(reading.notes.scenes[0].dialogue[0].speakerText, 'AL:');
  assert.notEqual(reading.notes.scenes[0].dialogue[0].id, reading.notes.scenes[0].dialogue[1].id);
  assert.deepEqual(parseFilmNotesReading(JSON.parse(JSON.stringify(reading))), reading);
});

test('the actual prompt exposes exact held spans; copied identifiers reach the real parser', () => {
  const user = filmNotesMessages(page, null)[1].content;
  const catalog = JSON.parse(user.split('\n').find(line => line.startsWith('CITATION_CATALOG_JSON: ')).slice('CITATION_CATALOG_JSON: '.length));
  assert.equal(new Set(catalog.map(row => row.id)).size, catalog.length);
  for (const row of catalog) assert.equal(row.text, page.text.slice(row.start, row.end));
  assert.equal(catalog.find(row => row.id === 'L3:after').text, '  Wait. 🛰️');
  assert.notEqual(catalog.find(row => row.id === 'L3:after').start, catalog.find(row => row.id === 'L4:after').start);
  const value = answer(); value.headings = catalog.filter(row => row.kind === 'line' && row.text.startsWith('#')).map(row => row.id);
  assert.equal(parseFilmNotesPage(value, page, source).headings.length, 2);
});

test('invented identifiers, foreign page identities, rewrites and reversed ranges refuse without repair', () => {
  for (const change of [v => v.dialogue[0].spoken = 'L999:after', v => v.pageId = 'other',
    v => v.dialogue[0].spoken = { text: 'Wait.', occurrence: 0 },
    v => v.dialogue[0].spoken = { from: 'L4', through: 'L3' },
    v => v.dialogue[0].spoken = { from: 'L3:after', through: 'L3:after', text: 'rewritten' }]) {
    const value = answer(); change(value); const before = structuredClone(value);
    assert.throws(() => parseFilmNotesPage(value, page, source)); assert.deepEqual(value, before);
  }
});

test('multiline ranges retain interior line endings and inline quoted turns remain exact unbound source', () => {
  const raw = { version: 1, treatment: '# Room\r\nAL:  First\r\n  second.\r\nShe pauses. “Then this.”\r\n', brief: '' }, held = filmNotesPages(raw)[0];
  const parsed = parseFilmNotesPage({ version: 2, pageId: held.pageId, headings: ['L1'], dialogue: [
    { speaker: 'L2:prefix', spoken: { from: 'L2:after', through: 'L3' } }, { speaker: null, spoken: 'L4:quote1' },
  ], durations: [], ambiguities: [] }, held, raw);
  const reading = mergeFilmNotesPages([parsed], raw);
  assert.deepEqual(reading.notes.scenes[0].dialogue.map(line => line.text), ['  First\r\n  second.', '“Then this.”']);
  assert.equal(reading.notes.scenes[0].dialogue[1].characterId, null);
});

test('partial page lines retain explicit unresolved source instead of becoming intact catalogue dialogue', () => {
  const raw = { version: 1, treatment: '# Hall\r\nAL: ' + 'x'.repeat(40), brief: '' }, pages = filmNotesPages(raw, 18);
  const parts = pages.map(held => parseFilmNotesPage({ version: 2, pageId: held.pageId,
    headings: held.text.startsWith('# Hall') ? ['L1'] : [], dialogue: [], durations: [], ambiguities: [] }, held, raw));
  const reading = mergeFilmNotesPages(parts, raw, 18);
  assert.ok(reading.notes.ambiguities.some(row => row.code === 'scene-boundary-unresolved'));
  assert.deepEqual(reading.notes.source, raw);
});
