/**
 * A PLACE'S LIBRARY CANDIDATES, ITS OWN NAME FIRST (wave 2, the critic's F12 gap, 2026-11-24). The evaluation's "Lake
 * Jetty" was offered Stone Farmhouse first: ranked by shared words alone, the farmhouse's words and world shared more with
 * the jetty's paragraph and the film's brief than "wheat-and-lake" did, the record the artist then chose. The three records
 * are the evaluation's library locations by name; their descriptions are written here to share words the way the eval's
 * did (the library's own text is not in Git), so word-only ranking puts the farmhouse first, as it did live.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { locationMatches } from "@/lib/director/project-conversation-server";

const BRIEF = "Bandwidth leaves the Stone Farmhouse at dawn, walks the path through the Golden Wheat Field to the jetty at the lake, and stops to watch the still water. Quiet and unhurried. About 30 seconds, six shots, two places.";
const project = { name: "Director evaluation 2026-11-23 (agent test)", brief: BRIEF };
const LIBRARY = [
  { id: "d58e5951", name: "Golden Wheat Field", description: "Tall golden wheat sways in a wide field under a warm afternoon sky; a dirt path runs through the stalks.", parentId: null },
  { id: "a743e73c", name: "wheat-and-lake", description: "A wheat field slopes down to a calm lake with a wooden dock and lamps along the bank.", parentId: null },
  { id: "0793d82d", name: "Stone Farmhouse", description: "A weathered stone farmhouse at dawn: a wooden gate opens onto a stone path, still morning light washing over the weathered walls.", parentId: null },
];
const JETTY = { name: "Lake Jetty", paragraph: "Dawn light washes over the weathered wooden platform extending into the still lake. A wooden gate marks the entry point, opening onto a weathered plank walkway that stretches toward the water." };

test("a library location named like the place comes before one ranked by paragraph words: Lake Jetty is offered wheat-and-lake first", () => {
  assert.deepEqual(locationMatches(project, JETTY, LIBRARY).map((row) => row.name), ["wheat-and-lake", "Stone Farmhouse", "Golden Wheat Field"]);
  /* The exact name leads a partial one. */
  const exact = [...LIBRARY, { id: "e1", name: "Lake Jetty", description: "", parentId: null }];
  assert.equal(locationMatches(project, JETTY, exact)[0].name, "Lake Jetty");
  /* The exact name leads whatever the words say: a bare "The Hall" before a richly described "Grand Hall of Mirrors". */
  const halls = [{ id: "h1", name: "The Hall", description: "", parentId: null },
    { id: "h2", name: "Grand Hall of Mirrors", description: "A grand hall of mirrors with gilt frames and a long red carpet.", parentId: null }];
  assert.equal(locationMatches({ name: "A short", brief: "" }, { name: "Hall", paragraph: "A grand hall of mirrors with gilt frames and a long red carpet." }, halls)[0].name, "The Hall");
  /* A picture another place shows still goes last. */
  assert.equal(locationMatches(project, JETTY, LIBRARY, new Map([["a743e73c", "Golden Wheat Field"]])).at(-1).name, "wheat-and-lake");
});

test("with no name in common, the place's words rank the library (fix round part 2, finding 11)", () => {
  const mill = { name: "Old Mill", paragraph: "Tall golden stalks sway in a wide field under a warm afternoon sky, a dirt path through them." };
  assert.deepEqual(locationMatches({ name: "A short", brief: "" }, mill, LIBRARY).map((row) => row.name)[0], "Golden Wheat Field");
});

test("a name word every library name shares cannot outrank better evidence: a common 'Room' loses to the words (fix round part 2, finding 11)", () => {
  const rooms = [
    { id: "r1", name: "Blue Room", description: "A small blue room.", parentId: null },
    { id: "r2", name: "Red Room", description: "A red room.", parentId: null },
    { id: "r3", name: "Night Room", description: "A room at night.", parentId: null },
    { id: "r4", name: "Reading Library", description: "Tall shelves of books, a green lamp and leather chairs by the window.", parentId: null },
  ];
  const green = { name: "Green Room", paragraph: "Tall shelves of books and leather chairs by the window under a green lamp." };
  assert.equal(locationMatches({ name: "A short", brief: "" }, green, rooms)[0].name, "Reading Library", "'room' is in three of four names: it counts for almost nothing");
  /* A rare shared name word still leads: one name of four has "green". */
  const greens = [...rooms, { id: "r5", name: "Green Hall", description: "A hall.", parentId: null }];
  assert.equal(locationMatches({ name: "A short", brief: "" }, { name: "Green Room", paragraph: "A quiet room." }, greens)[0].name, "Green Hall");
});
