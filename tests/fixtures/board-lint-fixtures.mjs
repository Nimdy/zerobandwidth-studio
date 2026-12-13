/**
 * FIXTURES FOR THE BOARD CHECKS (design §8.4, First slice acceptance).
 *
 * Two real boards calibrate the rules, and neither is read here: tests are
 * hermetic and never touch the live cockpit.
 *
 *   `e20174a7`, the REJECTED film. Its contract is copied verbatim below (the
 *   design quotes it, §1.4): it named Zero, dressed him, set a condition on a
 *   person, a framing, a bloom and two times of day in fields that compose into
 *   every panel.
 *
 *   `decdcc9d`, the APPROVED hand board. Its contract is copied verbatim (the
 *   design quotes it, §1.2). Its 51 panel texts derive from the owner's private
 *   bible, so they are NOT copied (design §8.4: "never an npm test fixture");
 *   `scripts/board-lint-precision.mjs` reads them locally. What is copied is its
 *   SHAPE -- each panel's scene, stored hold, nobody flag, size and placement,
 *   which are numbers and ids -- dressed in neutral stand-in words written for
 *   this fixture, plus the short revision-1 phrases the design names as the
 *   failures its revisions fixed (`panels5.py` revision 2/3 comments).
 */

export const CASTING = Object.freeze([
  { id: "c1", kind: "character", name: "Zero", role: "", description: "", picture: "", status: "kept", proofConceptId: null, officialId: "char-zero", createdAt: "", updatedAt: "" },
]);

function contract(fields) {
  return { version: 3, world: "", staging: "", light: "", filmLook: "", tags: "", styleTags: "", finish: "unset", ...fields };
}

/* e20174a7's contract, verbatim (GET .../storyboard-board, 2026-09-24). */
export const E20174A7_CONTRACT = contract({
  world: "A real natural world with light moving through it: dark ground and shallow water at night, open air at first light, and an enormous bright sky. Warm light travels through the water, the ground and the air as fine living threads.",
  staging: "Distance changes constantly. Some frames are a pair of hands filling the picture, some are an open horizon. Where a person stands the ground in front of them is visible. Zero is a man and wears a dark denim jacket over a black shirt.",
  light: "Light comes from the thing being given rather than from the sky. The film runs dark at the start and blazing at its peak, and every surface it touches glows from inside.",
  filmLook: "Warm gold and amber against deep blue-black, high contrast, the brightest light blooming, fine grain, deep colour held in the shadows.",
  tags: "warm, luminous, dark, contrast, threads, water, gift, circulation",
});

/* decdcc9d's contract, verbatim (GET .../storyboard-board, 2026-09-24). */
export const DECDCC9D_CONTRACT = contract({
  world: "Real places in the humid tropics, each one lit only by the light sources standing inside it",
  staging: "Anamorphic widescreen framing, one sharp subject against a background that dissolves into large soft round bokeh",
  light: "Low key and high contrast, deep shadow across most of the frame, a strong rim of light separating the subject from the dark",
  filmLook: "Dual tone purple and cyan from practical neon, high saturation in the highlights, deep cool shadows",
  tags: "Cinematic film still, narrative photography, neon aesthetic",
  finish: "photoreal",
});

/*
 * decdcc9d's SHAPE: [scene, stored hold, nobody, shotSize, placement] per panel,
 * in board order (GET 2026-09-24). Holds sum to 214.755 s; the song is 214.75 s.
 */
export const DECDCC9D_SHAPE = Object.freeze([
  [1, 5.683, 1, "unset", "unset"], [1, 5.485, 1, "unset", "unset"], [1, 5.485, 1, "wide", "left"],
  [2, 5.485, 1, "unset", "unset"], [2, 5.485, 0, "detail", "unset"], [2, 5.485, 0, "close", "unset"],
  [3, 2.743, 1, "unset", "unset"], [3, 4.114, 1, "unset", "unset"], [3, 4.114, 0, "medium", "left"],
  [3, 2.743, 1, "unset", "unset"], [3, 4.114, 1, "unset", "unset"], [3, 4.114, 0, "medium", "left"],
  [4, 5.485, 1, "unset", "unset"], [4, 4.114, 0, "medium", "unset"], [4, 5.485, 1, "unset", "unset"],
  [4, 4.114, 0, "close", "unset"], [5, 2.743, 1, "unset", "unset"], [6, 5.485, 1, "unset", "unset"],
  [6, 4.114, 0, "medium", "unset"], [6, 4.114, 0, "detail", "unset"], [6, 5.485, 1, "unset", "unset"],
  [7, 2.743, 1, "unset", "unset"], [8, 4.114, 0, "medium", "right"], [8, 5.485, 1, "unset", "unset"],
  [8, 4.114, 0, "close", "unset"], [8, 5.485, 1, "unset", "unset"], [9, 5.485, 1, "unset", "unset"],
  [9, 5.485, 1, "unset", "unset"], [9, 5.485, 0, "close", "unset"], [9, 4.114, 0, "medium", "unset"],
  [9, 4.114, 1, "unset", "unset"], [10, 5.485, 1, "unset", "unset"], [10, 2.743, 0, "medium", "unset"],
  [10, 2.743, 1, "unset", "unset"], [10, 2.743, 0, "detail", "unset"], [10, 2.743, 0, "medium", "unset"],
  [10, 5.485, 1, "unset", "unset"], [11, 5.485, 1, "unset", "unset"], [11, 5.485, 0, "medium", "unset"],
  [11, 5.485, 1, "unset", "unset"], [11, 5.485, 0, "close", "unset"], [12, 2.743, 1, "unset", "unset"],
  [12, 2.743, 0, "medium", "unset"], [12, 2.743, 1, "unset", "unset"], [12, 2.743, 0, "medium", "unset"],
  [12, 2.743, 1, "unset", "unset"], [12, 2.743, 0, "detail", "unset"], [12, 2.743, 1, "unset", "unset"],
  [12, 2.743, 0, "medium", "left"], [13, 3.428, 0, "close", "unset"], [13, 2.688, 1, "unset", "unset"],
]);

/*
 * STAND-IN PLACES, written for this fixture in the recipe's FORM (one paragraph
 * per place, appended verbatim to every panel set there) and not its words.
 * Their palettes differ the way the approved board's groups do: a neon night,
 * a white room, a dawn interior, a sunrise coast.
 */
export const STAND_IN_PLACES = Object.freeze({
  night: "The place is a two-lane road through palms after dark. Purple and cyan neon glows low between the trunks.",
  white: "The place is a bright white room with no corners. A warm gold glow gathers at its edges.",
  dawn: "The place is a wooden house open to the sea at dawn. Warm gold light and soft violet shadow lie across the floor.",
  coast: "The place is a coast road at sunrise beside the sea. The horizon is amber and gold under an indigo sky.",
});

/* Which stand-in place each scene is set in, following the approved board's section plan. */
const SCENE_PLACE = { 1: "white", 2: "night", 3: "night", 4: "night", 5: "night", 6: "night", 7: "night", 8: "night", 9: "dawn", 10: "coast", 11: "coast", 12: "coast", 13: "coast" };

/* The recipe's terminal wardrobe sentences in FORM ("Zero is a man. He wears ..."), stand-in garments. */
export const STAND_IN_WARDROBE = "Zero is a man. He wears a dark coat, closed. A thin cord hangs at his neck.";

/* Stand-in own words, varied per panel so the board is not one sentence repeated. */
const EMPTY_WORDS = [
  "A small light forms in the middle of the frame",
  "The view runs low along the ground toward the far glow",
  "The fronds tremble in the wind against the dark",
  "A ripple spreads across a black puddle",
  "The pumps stand in a row under the canopy",
  "A handset rests in its cradle",
  "A line of light passes behind a window",
  "A cracked mirror catches a warm glow",
  "Small lights drift out along a walkway",
  "A thin gold line runs down the middle of the asphalt",
  "A tube flickers in the canopy",
  "An aerial view of the road running toward the sea",
  "The curtains swell inward on the breeze",
  "A low table holds a closed notebook and a glass of water",
  "The hem of a curtain lifts on the breeze",
  "The coast road runs toward the sunrise",
  "Seen from the edge of the sand, the road curves beside the water",
  "A wide view of the open sea from the sand",
  "A ring of light spreads across still water from one point",
  "A thin gold line crosses the surface of the water",
  "The whole coast at full sunrise from the beach",
  "Small lights stream along the road surface at speed",
  "Foam curls across the frame where the road ends at the beach",
  "An aerial view from high above the curve of the shore",
  "The road runs on toward the horizon",
  "Palms lean over the beach at the very end of the night",
  "The light on the water trembles and settles",
  "A spray of small lights rises into the sky",
];
const CAST_WORDS = [
  "An extreme close-up of Zero's open hand, a small light settling in the palm",
  "A close-up of Zero in three-quarter view, looking down at the light below the frame",
  "A walking medium shot of Zero seen from the side, at the left third of the frame, his face in profile turned toward the right edge of the frame",
  "A medium close-up of Zero standing still, placed at the left third of the frame and turned in three-quarter view toward the right",
  "A walking medium close-up of Zero from the side, waist up, eyes forward",
  "A close-up of Zero in three-quarter view facing the left of the frame, looking up at light passing overhead",
  "A medium close-up of Zero, waist up, his palm pressed flat against a wall, his head lowered",
  "An extreme close-up of the thin cord lying on Zero's coat",
  "A medium shot of Zero walking toward the lens, placed at the right third of the frame, his head turned a little to the left",
  "A close-up of Zero, his eyes half closed in a slow blink",
  "A close-up of Zero in three-quarter view facing the left of the frame, his eyes resting on a small light",
  "A medium shot of Zero standing in an open doorframe, his outline edged in gold",
  "A walking medium close-up of Zero along the coast road",
  "An extreme close-up of Zero's hand opening, small lights leaving the palm",
  "A medium close-up of Zero in profile facing the left edge of the frame, his chin lifted toward the light",
  "A medium shot of Zero, waist up, standing in shallow water at the right third of the frame",
  "A close-up of Zero in three-quarter view facing the right of the frame, his eyes on the far horizon",
  "A medium shot of Zero seen from behind, walking away down the coast road",
  "A medium close-up of Zero in three-quarter view, the sea bright behind him",
  "An extreme close-up of Zero's open hand, palm up and empty",
  "A low-angle medium shot of Zero at the left third of the frame, his face in profile turned toward the right edge of the frame",
  "A close-up of Zero, warm light on his face, a small light drifting past his cheek",
];

/**
 * The approved board's shape in stand-in words. Panel index 2 keeps its known
 * defect: marked nobody, sized wide, placed left, and its words name Zero as a
 * small silhouette far down the road (design §7.5: a P2 finding, recorded as a
 * known defect, not a new presence kind).
 */
export function approvedBoardShape() {
  let empty = 0;
  let cast = 0;
  const panels = DECDCC9D_SHAPE.map(([sceneNumber, holdSeconds, nobody, shotSize, subjectPlacement], order) => {
    const place = STAND_IN_PLACES[SCENE_PLACE[sceneNumber]];
    let words;
    if (order === 2) words = "A wide shot from low on the road. Zero is a small dark silhouette far down the road, standing at the left third of the frame";
    else if (nobody) words = EMPTY_WORDS[empty++ % EMPTY_WORDS.length];
    else words = CAST_WORDS[cast++ % CAST_WORDS.length];
    const sketchPrompt = `${words}. ${place}${nobody ? "" : ` ${STAND_IN_WARDROBE}`}`;
    return {
      id: `d${order}`,
      order,
      sceneNumber,
      beat: "",
      sketchPrompt,
      holdSeconds,
      seed: order,
      camera: "static",
      subjectArrows: [],
      ...(nobody ? { castExcluded: true } : {}),
      ...(shotSize !== "unset" ? { shotSize } : {}),
      ...(subjectPlacement !== "unset" ? { subjectPlacement } : {}),
    };
  });
  return {
    panels,
    casting: CASTING,
    styleContract: DECDCC9D_CONTRACT,
    sketchMedium: "graphite-spot-colour",
    sketchFidelity: "drawn",
    sketchFigures: "people",
  };
}

/*
 * REVISION-1 FAILURES, as the design names them (Appendix B; `panels5.py`
 * revision 2/3 comments), and the revisions that fixed them.
 */
export const REVISION_1 = Object.freeze({
  /* Panel 15: "a warm amber key on his face" drew a gold key in his mouth. */
  key: "A close-up of Zero, chin to brow, three-quarter view, a warm amber key on his face and a cyan rim on his jaw, his chin lifted a few degrees.",
  keyFixed: "A close-up of Zero, chin to brow, in three-quarter view facing the left of the frame. Warm amber light falls across one cheek and a cyan rim traces the opposite jaw.",
  /* Panel 22 revision 2: "... arc above him" grew a halo. */
  halo: "A medium shot of Zero walking toward the lens down the road, waist up, placed at the right third of the frame. Luminous ribbons of cyan and violet light, arc above him.",
  haloFixed: "A medium shot of Zero walking toward the lens down the road, waist up, placed at the right third of the frame. Ribbons of cyan and violet light race along the road far behind him, low over the asphalt.",
  /* Lettering: a sign and a price board carry writing, drawn garbled. */
  sign: "A medium shot of the motel office at night, the motel sign buzzing above the door.",
  prices: "The gas station forecourt under its canopy, the price signs glowing over the pumps.",
  signFixed: "A medium shot of the motel office at night, a violet glow buzzing above the door.",
  /* Panel 22 revision 1: frontal and posed to the lens, with the gaze out of frame. */
  frontal: "A medium shot of Zero from the front, waist up, walking toward the lens down the middle of the road, his eyes on the road ahead past the lens.",
  frontalFixed: "A walking medium shot of Zero seen from the side, waist up, at the left third of the frame, his face in profile turned toward the right edge of the frame, his eyes on the palms along the road.",
});

/* The one-point road that dragged panels back onto the road in revision 1 (stand-in words, the recipe's form). */
export const ONE_POINT_ROAD = "The place is an empty road at night running inland in strict one-point perspective. The asphalt shines black. Neon glows far away at the vanishing point.";
