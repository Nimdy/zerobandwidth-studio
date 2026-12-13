import test from 'node:test';
import assert from 'node:assert/strict';
import { filmLookFixture, filmLibraryFixture } from './film-design-fixture.mjs';
import { parseFilmLookV1, chooseFilmLook, chooseRecordedFilmLook } from '../lib/projects/planning/film-look-types.ts';
import { filmLookStyleCatalog, parseFilmLookProposal, applyFilmLookStyles, filmLookSceneError, filmLookFindings, filmLookProseFields, filmLookArtistStyleError } from '../lib/projects/planning/film-look.ts';
import { filmLookMessages } from '../lib/projects/planning/prompts/film-look.ts';
import { createFilmNotes, createFilmSourceSpan } from '../lib/projects/planning/film-sources.ts';
import { filmNotesPages } from '../lib/projects/planning/film-notes.ts';
import { MEDIUM_CASTS, productionCastFindings } from '../lib/projects/planning/look-types.ts';
import { namedColourNames, namedColour } from '../lib/projects/planning/named-colours.ts';
import { planningSha } from '../lib/projects/planning/staleness.ts';
function material(brief = 'Keep this exact brief.  ') {
  const source = { version: 1, treatment: 'SCENE 1\r\nZERO:  Wait here. 🛰\r\n', brief };
  const note = createFilmNotes(source, [{ source: createFilmSourceSpan(source, 'treatment', 0, source.treatment.length), heading: createFilmSourceSpan(source, 'treatment', 0, 7), duration: null,
    dialogue: [{ speaker: createFilmSourceSpan(source, 'treatment', 9, 14), spoken: createFilmSourceSpan(source, 'treatment', 14, source.treatment.length - 2), characterId: null }] }], [{ code: "unassigned-source", reason: "The brief is context outside the scene.", spans: [createFilmSourceSpan(source, "brief", 0, source.brief.length)] }]);
  return { notes: { version: 1, notes: note, coverage: { pageChars: 6000, pages: filmNotesPages(source) } }, cast: filmLibraryFixture(), styles: { styles: [] }, colourNames: ['amber'] };
}
function answer(m = material()) { return filmLookFixture(m.notes.notes.scenes[0].id); }

test('a Film proposal cannot select itself, rewrite accepted scene IDs or mutate the source dialogue', () => {
  const m = material(), hash = planningSha(m.notes), value = answer(m); value.chosen = 'C';
  const result = parseFilmLookProposal(value, m);
  assert.equal(result.ok, true, result.error); assert.equal(result.value.chosen, null);
  assert.equal(planningSha(m.notes), hash); assert.equal(m.notes.notes.scenes[0].dialogue[0].characterId, null);
  assert.equal(value.chosen, 'C', 'the model answer is left as evidence');
  const bad = answer(m); bad.pitches[0].story[0].sceneId = 'foreign'; bad.pitches[0].keyFrames[0].sceneId = 'foreign';
  assert.equal(parseFilmLookProposal(bad, m).ok, false);
  assert.match(filmLookSceneError(result.value, { ...m.notes, notes: { ...m.notes.notes, scenes: [] } }), /no resolved/);
});

test('artist style strings remain byte-exact through proposal, parser and explicit choice', () => {
  const m = material(); m.styles.styles.push({ id: 'style-1', name: '  Artist style  ', tags: ['  ink drawing', 'blue-black  '], styleTags: ['  soft edges  '], proof: true });
  const value = answer(m); for (const pitch of value.pitches) { pitch.styleId = 'style-1'; pitch.styleName = 'model name'; pitch.medium.family = 'drawn'; pitch.castForm = 'nobody'; pitch.cast = []; pitch.keyFrames[0].presence = 'none'; pitch.keyFrames[0].characterId = null; }
  const parsed = parseFilmLookProposal(value, m); assert.equal(parsed.ok, true, parsed.error);
  const expected = parsed.value.pitches[0];
  assert.equal(expected.medium.phrase, '  ink drawing, blue-black  '); assert.equal(expected.capture, '  soft edges  '); assert.equal(expected.styleName, '  Artist style  ');
  const before = planningSha(parsed.value.pitches);
  const chosen = chooseFilmLook(parsed.value, 'B'); assert.equal(chosen.ok, true, chosen.error);
  assert.equal(chosen.value.chosen, 'B'); assert.equal(planningSha(chosen.value.pitches), before);
  assert.equal(parseFilmLookV1(chosen.value).value.pitches[0].capture, expected.capture);
  assert.equal(filmLookArtistStyleError(chosen.value, m.styles), null);
  const edited = structuredClone(chosen.value); edited.pitches[0].capture = 'different';
  assert.match(filmLookArtistStyleError(edited, m.styles), /exact words/);
  edited.pitches[0].styleId = null; edited.pitches[0].styleName = null;
  assert.equal(filmLookArtistStyleError(edited, m.styles), null, 'the artist may explicitly author an independent medium');
});

test('unavailable styles and physical substrates refuse, while artist-owned style words are not repainted', () => {
  const m = material(), value = parseFilmLookV1(answer(m)).value;
  const missing = structuredClone(value); missing.pitches[0].styleId = 'missing'; assert.equal(applyFilmLookStyles(missing, m.styles).ok, false);
  const substrate = structuredClone(value); substrate.pitches[0].medium.phrase = 'gouache on toned paper'; assert.equal(applyFilmLookStyles(substrate, m.styles).ok, false);
  const photo = structuredClone(value); photo.pitches[0].capture = 'invented grain';
  const checked = filmLookFindings(photo, m.cast); assert.equal(checked.value.pitches[0].capture, null); assert.ok(checked.findings.some((row) => row.code === 'SURFACE-PHOTO'));
  photo.pitches[0].styleId = 'artist-owned'; const kept = filmLookFindings(photo, m.cast); assert.equal(kept.value.pitches[0].capture, 'invented grain');
  assert.ok(filmLookProseFields(kept.value, true).some((row) => row.text === 'invented grain'));
  assert.equal(filmLookProseFields(kept.value).some((row) => row.path === 'pitches[0].capture'), false);
});

/* Four Seasons take 5, 2026-11-20: a pitch named eight places and set two of them in its one scene. */
test('a pitch that names a place no scene of its story is set in is gated, and retaken once', () => {
  const m = material(), value = parseFilmLookProposal(answer(m), m).value;
  assert.equal(filmLookFindings(value, m.cast).findings.some((row) => row.code === 'FILM-PLACE-UNSET'), false, 'the fixture sets every place');
  const unset = structuredClone(value);
  unset.pitches[1].places = [...unset.pitches[1].places, { ...unset.pitches[1].places[0], id: 'snowy-hill', name: 'Snowy Hill' }];
  const found = filmLookFindings(unset, m.cast).findings.filter((row) => row.code === 'FILM-PLACE-UNSET');
  assert.deepEqual(found.map((row) => [row.severity, row.retake, row.path]), [['gate', 'once', 'pitches[1].story']]);
  assert.match(found[0].message, /names "Snowy Hill" but no scene of its story is set there/);
});

test('duplicate designs and incompatible references stay visible, without inventing novelty measurements', () => {
  const m = material(), value = parseFilmLookProposal(answer(m), m).value;
  assert.ok(filmLookFindings(value, m.cast).findings.some((row) => row.code === 'FILM-DUPLICATE-CHOICE'));
  const changed = structuredClone(value); changed.pitches[1].idea = 'A different visual interpretation of the same source.'; changed.pitches[2].idea = 'A third visual interpretation of the same source.';
  assert.equal(filmLookFindings(changed, m.cast).findings.some((row) => row.code === 'FILM-DUPLICATE-CHOICE'), false);
  changed.pitches[0].medium = { family: 'drawn', phrase: 'ink drawing' };
  assert.ok(filmLookFindings(changed, m.cast).findings.some((row) => row.code === 'CAST' && row.severity === 'block'));
});

test('Film look prompt carries every raw source byte and exact dialogue as data, not a truncated synopsis', () => {
  const m = material(' a\r\n'.repeat(10000));
  const prompt = filmLookMessages(m, null)[1].content;
  const line = prompt.split('\n').find((line) => line.startsWith('RECORDED_FILM_NOTES_JSON: '));
  const recorded = JSON.parse(line.slice('RECORDED_FILM_NOTES_JSON: '.length));
  assert.equal(recorded.notes.source.brief, m.notes.notes.source.brief);
  assert.deepEqual(recorded.notes.scenes[0].dialogue, m.notes.notes.scenes[0].dialogue);
});

test('accepting a recorded artist choice changes only chosen, retaining every exact prose byte', () => {
  const value = parseFilmLookV1(answer()).value;
  value.pitches[0].title = '  My exact title  \r\n';
  value.pitches[0].keyFrames[0].words = '  My exact shot words. \r\n';
  const before = planningSha(value.pitches);
  const selected = chooseRecordedFilmLook(value, 'C'); assert.equal(selected.ok, true, selected.error);
  assert.equal(selected.value.chosen, 'C'); assert.equal(planningSha(selected.value.pitches), before);
  assert.deepEqual(selected.value, { ...value, chosen: 'C' }); assert.equal(value.chosen, null);
  assert.equal(chooseRecordedFilmLook(value, 'not-a-choice').ok, false);
});


test('the Film Look prompt root, registry palette and ensemble templates produce an answer the real parser accepts', () => {
  const m = material(); m.colourNames = namedColourNames();
  m.cast.characters.push({ id: 'person-2', name: 'Friend', castForm: { embodiment: 'human', form: 'a woman', pronoun: 'she' } });
  const prompt = filmLookMessages(m, null)[1].content;
  const data = (label) => JSON.parse(prompt.split('\n').find((line) => line.startsWith(label + ': ')).slice(label.length + 2));
  const root = data('ANSWER_ROOT_JSON'), identity = data('ENSEMBLE_IDENTITY_JSON'), colours = data('COLOUR_NAMES_JSON');
  assert.deepEqual(Object.keys(root), ['version', 'pitches', 'chosen']);
  assert.deepEqual(colours, namedColourNames()); assert.ok(colours.length > 1);
  assert.deepEqual(identity, { presence: 'ensemble', characterId: null, characterIds: ["<first actual ID from this pitch's cast>", "<second actual ID from this pitch's cast>"] });
  root.pitches = answer(m).pitches.map(({styleId,styleName,...pitch})=>({...pitch,styleRef:null}));
  for (const pitch of root.pitches) {
    pitch.cast.push({ characterId: 'person-2', form: 'a woman', why: 'The second person in this source.' });
    pitch.keyFrames[0] = { ...pitch.keyFrames[0], ...identity, characterIds: pitch.cast.map((entry) => entry.characterId) };
  }
  for (const name of colours) {
    root.pitches[0].palette[0].name = name;
    const parsed = parseFilmLookProposal(root, m); assert.equal(parsed.ok, true, parsed.error);
    assert.equal(parsed.value.pitches[0].palette[0].hex, namedColour(name).hex);
    assert.equal(parsed.value.pitches[0].keyFrames[0].characterId, null);
    assert.deepEqual(parsed.value.pitches[0].keyFrames[0].characterIds, ['person-1', 'person-2']);
  }
  const before = structuredClone(root);
  const failures = [
    [{ SHAPE: root }, /unsupported fields/],
    [(() => { const bad = structuredClone(root); bad.pitches[0].palette[0].name = 'warm yellow'; return bad; })(), /shared vocabulary/],
    [(() => { const bad = structuredClone(root); delete bad.pitches[0].keyFrames[0].characterId; return bad; })(), /characterId.*text/],
  ];
  for (const [value, error] of failures) { const parsed = parseFilmLookProposal(value, m); assert.equal(parsed.ok, false); assert.match(parsed.error, error); }
  assert.deepEqual(root, before, 'rejected shapes do not rewrite the retained answer');
});


test('generation v2 resolves exact recorded style selectors and leaves historical v1 values unchanged', () => {
  const m=material(); m.styles.styles=[{id:'opaque-original-id',name:'  Owner style  ',tags:['  photographic still  '],styleTags:['  exact soft edges  '],proof:true}];
  const catalog=filmLookStyleCatalog(m.styles); assert.equal(catalog.length,1); assert.equal(catalog[0].styleRef,'style-1');
  assert.equal('id' in catalog[0],false,'the model selects a short recorded reference, not a UUID transcription');
  assert.deepEqual(catalog[0].tags,m.styles.styles[0].tags);
  const raw={version:2,pitches:answer(m).pitches.map(({styleId,styleName,...pitch})=>({...pitch,styleRef:catalog[0].styleRef})),chosen:'B'};
  const original=structuredClone(raw),result=parseFilmLookProposal(raw,m);assert.equal(result.ok,true,result.error);
  assert.equal(result.value.version,1);assert.equal(result.value.chosen,null);
  assert.equal(parseFilmLookV1(raw).ok,false,'generation v2 cannot masquerade as a stored historical artifact');
  assert.equal(chooseRecordedFilmLook(raw,'B').ok,false,'only the compiled v1 proposal reaches artist choice');
  for(const pitch of result.value.pitches){assert.equal(pitch.styleId,'opaque-original-id');assert.equal(pitch.styleName,'  Owner style  ');assert.equal(pitch.medium.phrase,'  photographic still  ');assert.equal(pitch.capture,'  exact soft edges  ');assert.equal('styleRef' in pitch,false);}
  assert.deepEqual(raw,original,'compilation leaves the model answer unchanged as evidence');
  assert.equal(filmLookArtistStyleError(result.value,m.styles),null);
  const selected=chooseRecordedFilmLook(result.value,'B');assert.equal(selected.ok,true,selected.error);assert.deepEqual(selected.value,{...result.value,chosen:'B'});
  const legacy=answer(m);legacy.pitches[0].title='  Historical exact words  ';
  assert.deepEqual(parseFilmLookProposal(legacy,m).value,parseFilmLookV1(legacy).value,'generation v1 still parses by its original contract');
  const independent=structuredClone(raw);for(const pitch of independent.pitches)pitch.styleRef=null;
  assert.equal(parseFilmLookProposal(independent,m).value.pitches[0].styleId,null);
  const unknown=structuredClone(raw);unknown.pitches[0].styleRef='style-01';assert.match(parseFilmLookProposal(unknown,m).error,/styleRef/);
  const absent=structuredClone(raw);delete absent.pitches[0].styleRef;assert.equal(parseFilmLookProposal(absent,m).ok,false);
  const foreign=structuredClone(raw);foreign.pitches[0].styleRef='style-2';assert.equal(parseFilmLookProposal(foreign,m).ok,false);
  const mixed=structuredClone(raw);mixed.pitches[0].styleId='opaque-original-id';assert.match(parseFilmLookProposal(mixed,m).error,/styleRef/);
  const numeric=structuredClone(raw);numeric.pitches[0].styleRef=1;assert.equal(parseFilmLookProposal(numeric,m).ok,false);
  const sparse=structuredClone(raw);delete sparse.pitches[1];assert.equal(parseFilmLookProposal(sparse,m).ok,false);
  const duplicate=structuredClone(m);duplicate.styles.styles.push({...duplicate.styles.styles[0]});assert.match(parseFilmLookProposal(raw,duplicate).error,/duplicate/);
  const typo=answer(m);typo.pitches[0].styleId='opaque-originaI-id';assert.equal(parseFilmLookProposal(typo,m).ok,false,'legacy UUID typos remain errors, not fuzzy repairs');
});

test('Film palette relationship and medium/cast tables in the prompt reach the real parser and cast authority', () => {
  const m=material();m.styles.styles=[{id:'opaque-style',name:'Drawn',tags:['ink drawing'],styleTags:['soft lines'],proof:true}];
  const prompt=filmLookMessages(m,null)[1].content;
  const data=label=>JSON.parse(prompt.split('\n').find(line=>line.startsWith(label+': ')).slice(label.length+2));
  assert.deepEqual(data('MEDIUM_CASTS_JSON'),MEDIUM_CASTS);
  const catalog=data('STYLE_CATALOG_JSON');assert.deepEqual(catalog,filmLookStyleCatalog(m.styles));assert.deepEqual(catalog[0].recognizedMediumFamilies,['drawn']);
  const link=data('PALETTE_LINK_JSON'),raw=answer(m);raw.pitches[0].palette=link.palette.map(row=>({...row,role:'A chosen lamp colour.'}));raw.pitches[0].places[0].paletteGroup=link.place.paletteGroup;
  const parsed=parseFilmLookProposal(raw,m);assert.equal(parsed.ok,true,parsed.error);assert.equal(parsed.value.pitches[0].places[0].paletteGroup,parsed.value.pitches[0].palette[0].group);
  const omitted=structuredClone(raw);delete omitted.pitches[0].palette[0].group;assert.match(parseFilmLookProposal(omitted,m).error,/palette.*group/);
  const mismatched=structuredClone(raw);mismatched.pitches[0].places[0].paletteGroup='foreign-group';assert.match(parseFilmLookProposal(mismatched,m).error,/paletteGroup/);
  for(const [family,forms] of Object.entries(data('MEDIUM_CASTS_JSON'))){for(const form of ['human','drawn','light-being','nobody']){
    const checked=productionCastFindings({letter:'A',medium:{family,phrase:'A chosen medium.'},castForm:form,cast:[]},{characters:[],pieceOnly:false});
    assert.equal(checked.findings.some(row=>row.path.endsWith('.castForm')), !forms.includes(form),family+'/'+form);
  }}
  const incompatible={version:2,pitches:answer(m).pitches.map(({styleId,styleName,...pitch})=>({...pitch,styleRef:'style-1',medium:{family:'drawn',phrase:'model paraphrase'}})),chosen:null};
  const chosen=parseFilmLookProposal(incompatible,m);assert.equal(chosen.ok,true,chosen.error);assert.equal(chosen.value.pitches[0].medium.phrase,'ink drawing');
  assert.ok(filmLookFindings(chosen.value,m.cast).findings.some(row=>row.code==='CAST'&&row.severity==='block'),'an incompatible selected style is still a visible block; no repaint or recast');
});
