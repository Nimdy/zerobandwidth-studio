export const filmPitchFixture = (letter = 'A', sceneId = 'scene-one') => ({
  letter, title: `Door ${letter}`, logline: 'A watcher waits for an answer.', idea: 'A patient exchange in a narrow hall.', visualLaw: 'Light crosses the doorway.', worldSentence: 'A concrete hall with a steel door.',
  anchors: ['steel door'], places: [{ name: 'Hall', oneLine: 'A concrete hall with a steel door and a ceiling lamp.', kind: 'built', timeOfDay: 'night', paletteGroup: 'warm' }],
  palette: [{ name: 'amber', role: 'the lamp', group: 'warm' }], medium: { family: 'photographic', phrase: 'photographic film still' }, capture: null, styleId: null, styleName: null,
  castForm: 'human', cast: [{ characterId: 'person-1', form: 'a man', why: 'The watcher named by the source.' }],
  story: [{ sceneId, intention: 'He waits at the door.', placeIds: ['hall'] }],
  keyFrames: [{ title: 'Waiting', sceneId, placeId: 'hall', presence: 'cast', characterId: 'person-1', size: 'medium', words: 'A man stands beside the closed steel door.' }], risks: [],
});
export const filmLookFixture = (sceneId = 'scene-one') => ({ version: 1, pitches: ['A', 'B', 'C'].map((letter) => filmPitchFixture(letter, sceneId)), chosen: null });
export const filmStyleFixture = () => ({
  styleName: 'Quiet hall', world: 'A concrete hall with steel doors.', lightLaw: 'Soft light against deep shadows.', grade: 'Low saturation.', treatment: '', paletteGroups: [{ id: 'warm', names: ['amber'], groupPhrase: 'warm amber' }],
  sketch: { medium: 'graphite', engine: 'quick', fidelity: 'drawn', figures: 'people' },
  pieceRules: { maxPeoplePerShot: 1, figurelessShare: null, castSizeFloor: 'any', headAngles: [], toCameraShare: 0,
    placementMix: { left: 1, right: 1, centre: 1 }, inFrameGazeShare: 1, actionsAllowed: [], actionsForbidden: [], moodsForbidden: [], imageryForbidden: [], allowLettering: false, hard: [], source: {} },
});
export const filmPresenceFixture = () => ({ embodiment: 'human', people: [{ characterId: 'person-1', form: 'a man', pronoun: 'he', wardrobe: null }], nonPerson: [] });
export const filmPlaceFixture = () => ({ id: 'hall', name: 'Hall', kind: 'built', paragraph: 'A concrete hall with a steel door and a ceiling lamp.', practicalLights: ['ceiling lamp'], furniture: ['steel door'], timeOfDay: 'night', paletteGroupId: 'warm', surfaces: ['dry'], allowedSceneIds: ['scene-one'], facets: [] });
export const filmLibraryFixture = () => ({ characters: [{ id: 'person-1', name: 'Person', castForm: { embodiment: 'human', form: 'a man', pronoun: 'he' } }], pieceOnly: false });
