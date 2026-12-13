/**
 * From-library cards are official with no proof. The table that only painted
 * proof.art showed a blank on a board whose library records had pictures.
 * Broken on purpose at the bottom.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  castingCardDisplayRef,
  castingCardPlaceholder,
  characterCastingPicture,
  locationCastingPicture,
} from "@/lib/projects/casting-card-display";

const ref = (filename) => ({ filename, subfolder: "lib", type: "output" });

const card = (over) => ({
  id: "card",
  kind: "character",
  name: "Zero",
  role: "from the library",
  description: "a wisp",
  picture: "",
  status: "kept",
  proofConceptId: null,
  officialId: "c1",
  createdAt: "t",
  updatedAt: "t",
  ...over,
});

test("a from-library character card shows the Full Body, then the headshot; a place shows its establishing view", () => {
  const body = ref("body.png");
  const head = ref("head.png");
  const ocean = ref("ocean.png");
  const zero = { id: "c1", name: "Zero", image: head, views: { headshot: head, body }, promptId: null, createdAt: "t", updatedAt: "t" };
  const place = { id: "l1", name: "The Ocean of Rings", description: "", image: ocean, promptId: null, lastRenderRunId: null, imageRunId: null, renderError: null, createdAt: "t", updatedAt: "t" };

  assert.equal(characterCastingPicture(zero), body);
  assert.equal(locationCastingPicture(place), ocean);
  assert.equal(
    castingCardDisplayRef(card({ kind: "character", officialId: "c1" }), { characters: [zero] }),
    body,
  );
  assert.equal(
    castingCardDisplayRef(card({ kind: "place", officialId: "l1", name: "The Ocean of Rings" }), { locations: [place] }),
    ocean,
  );
  assert.equal(castingCardPlaceholder(card({ officialId: "c1" })), "official; the library record has no picture yet");
  assert.equal(castingCardPlaceholder(card({ officialId: null })), "no proof yet");
});

test("a drawn proof still wins over the library picture, and a proposed card with no proof stays empty", () => {
  const body = ref("body.png");
  const proofArt = ref("proof.png");
  const zero = { id: "c1", name: "Zero", image: body, views: { body }, promptId: null, createdAt: "t", updatedAt: "t" };
  const proof = { id: "p1", art: { ref: proofArt } };
  assert.equal(
    castingCardDisplayRef(card({ proofConceptId: "p1", officialId: "c1" }), { concepts: [proof], characters: [zero] }),
    proofArt,
  );
  assert.equal(castingCardDisplayRef(card({ officialId: null, proofConceptId: null }), { characters: [zero] }), null);
  assert.equal(castingCardDisplayRef(card({ officialId: "missing" }), { characters: [zero] }), null);
});

/*
 * BREAKS WATCHED FAIL:
 *  - display reading only proof.art → from-library card is null with a body on the record
 *  - headshot beating body → characterCastingPicture returns head.png
 */
