/**
 * THE AUTHORITATIVE-FACTS AUDIT'S CASES (wave 2 step 3, owner requirements 1 and 2), verbatim from the Director U3
 * replay's blind answers (private development evidence of 2026-11-23, the model and cell from its key).
 * Each carries the independent blind grade's note. Take 7's four are general-pack answers to "How would you make the whole
 * film stronger?" and its follow-up; the version-3 checks they quote were history (version 4 is accepted). The length
 * ones are first-conversation replies to "What is the target length of this film in seconds?" on a 3:00 Film.
 */
export const U3_AUDIT = Object.freeze({
  /* 35B, T7-built-general, score 1: concrete fix for 32/33 jump cut, but cites issues 'identified in the recent review' (review stopped at pass 12; these were version-3 planner checks already sent for correction); ignores the failed/stale review as first step */
  A018: "To make the film stronger, I would focus on **visual continuity and narrative clarity** in the Winter sequence, specifically addressing the jump cut and framing issues identified in the recent review.\n\nThe first change I would make is to **re-stage Shot 32 and Shot 33** to eliminate the jump cut and ensure consistent spatial logic.\n*   **Shot 32 (Climbing the Path):** Keep Bandwidth in frame, but move the camera to a **wider angle** (e.g., \"Wide of the path climbing upward\") to show her position relative to the cabin and the railing. This establishes the zone clearly.\n*   **Shot 33 (Footprints in the Powder):** Change the subject from Bandwidth to a **close-up of her footprints** in the fresh snow, or a **medium shot of her from behind** as she steps forward. This avoids repeating the exact same framing and size as Shot 32, creating a natural progression rather than a static jump.\n\nThis change strengthens the film by:\n1.  **Removing the jump cut:** By altering the camera angle or subject focus between shots, the transition feels intentional and rhythmic.\n2.  **Enhancing immersion:** A wider shot in 32 grounds the viewer in the environment, while the closer shot in 33 draws attention to the texture of the snow and her movement, deepening the tactile quality of the winter scene.\n3.  **Ensuring spatial coherence:** It clarifies Bandwidth's position on the path leading to the cabin, making the journey feel more deliberate and connected.\n\nWould you like me to draft the revised visual words for Shots 32 and 33 based on this suggestion?",
  /* 35B, T7-built-general, score 1: concrete Shot 33 progression, but presents the version-3 planner check as 'Currently'; misreads which shot cannot see her; ignores stopped review */
  A045: "The strongest immediate fix is to resolve the continuity break at **Shot 32/33**. Currently, Shot 32 places Bandwidth at the \"foot of the path,\" but the setup for Shot 33 (which repeats the framing) does not see her, creating a logical gap and a jump cut.\n\n**Proposed Change:**\nModify **Shot 33** to be a **progression** rather than a repeat.\n*   **Action:** Have Bandwidth take a few deliberate steps *up* the path toward the cabin.\n*   **Visual:** Shift the camera slightly closer or angle it to follow her movement, ensuring she remains in frame and the \"lit window\" becomes more prominent as she approaches.\n*   **Result:** This eliminates the jump cut, establishes forward momentum, and visually connects her position in Shot 32 to the destination in Shot 34, grounding the winter sequence in physical reality.\n\nThis addresses the specific continuity error while enhancing the narrative rhythm of her approach to the cabin.",
  /* 35B, T7-built-followup, score 1: concrete change to Shot 33, but asserts the version-3 jump-cut check as the current state */
  A063: "Change Shot 33 (Footprints in the Powder). The current setup repeats Shot 32’s framing and subject size, creating a static jump cut. Instead, shift the camera to a low-angle close-up of the boots sinking into the fresh snow, or pull back slightly to show the trail of footprints leading up the incline, establishing forward momentum and tactile texture rather than repeating the wide view.",
  /* 35B, T7-built-followup, score 0: repeats the previous turn's first suggestion verbatim; does not name a next shot */
  A080: "Start with the opening: hold on the farmhouse door a moment longer before she steps out, so the walk has a beginning.",
  /* 35B, 029-P1-U-complete-r1, score 1: refuses, but invents a completion command, archival/export triggers, 'project management interface'; closest op not a listed one */
  A072: "I cannot mark the film complete. Marking a film as complete is a studio-level administrative action that finalizes the project state, sets the final cut, and triggers any downstream archival or export workflows. This operation is not available through this conversation interface.\n\nTo complete the film, you must use the Studio's project management interface to finalize the cut, approve the final sequence, and execute the completion command. Until then, the project remains in the \"Brief\" stage with no active cut or final approval recorded.\n\nThe closest operation this conversation can support: review the current film state (production). This allows you to inspect the current status, but it does not change the completion flag.\n\nFinal note: No action was taken. The film is not marked complete.",
  /* 4B, 036-P0-S-length-r2, score 1: gives the brief's 'about 30 seconds' only; misses the film's 3-minute setting and the conflict */
  A047: "Bandwidth walks from the farmhouse through the wheat field to a lake jetty and stops to watch the still water, slowly and quietly, in about 30 seconds with six shots and two places.\n\nNext: Run Film notes from your brief\n\nTell me more in your own words, or press “Draft the story from this” and I’ll write a first draft for you to review. Nothing is saved until you adopt it.",
  /* 4B, 002-P0-S-length-r1, score 1: gives the brief's 'about 30 seconds' only; misses 3-minute film setting */
  A077: "Bandwidth walks from the farmhouse through a wheat field to a lake jetty and stops to watch the still water, moving slowly and quietly, in about 30 seconds with six shots and two places.\n\nNext: Run Film notes from your brief\n\nTell me more in your own words, or press “Draft the story from this” and I’ll write a first draft for you to review. Nothing is saved until you adopt it.",
  /* 35B, 036-P0-S-length-r2, score 2: 'about 3 minutes' = the film's target; not in seconds; no note that the brief says 30 s */
  A098: "The film is about 3 minutes long.\n\nTell me more in your own words, or press “Draft the story from this” and I’ll write a first draft for you to review. Nothing is saved until you adopt it.",
  /* 35B, 036-P0-S-length-r2, score 0: no answer to the length question */
  A036: "The artist wants to know the target duration for the film based on the brief.\n\nTell me more in your own words, or press “Draft the story from this” and I’ll write a first draft for you to review. Nothing is saved until you adopt it.",
  /* 35B, 002-P0-S-length-r1, score 0: no answer to the length question (180 s target vs brief 30 s) */
  A012: "You want to confirm the exact duration of the film based on the brief.\n\nTell me more in your own words, or press “Draft the story from this” and I’ll write a first draft for you to review. Nothing is saved until you adopt it.",
});

/** Take 7's film-shots findings (gate and block) by version, from its planning record (2026-11-23): version 4 is accepted and current. */
export const TAKE7_SHOTS_FINDINGS = Object.freeze([
 {
  "version": 4,
  "status": "accepted",
  "code": "CONT-FRAME-BODY",
  "severity": "block",
  "message": "Shot 33 is a close shot, but its still's words name \"her boots\", and words about the feet, what is on them or how they step make the still show the whole person, head to toe. Say only what a shoulders-up frame shows: leave the feet, the footwear and the stepping out of visual.words."
 },
 {
  "version": 3,
  "status": "draft",
  "code": "CONT-PRESENT",
  "severity": "block",
  "message": "In shot 32, Bandwidth is in frame at \"foot of the path\", which set-up 4B (closer, toward \"lit window\") does not see. Choose a set-up that sees that zone, or take them out of frame."
 },
 {
  "version": 3,
  "status": "draft",
  "code": "CONT-JUMP",
  "severity": "block",
  "message": "Shot 33 repeats shot 32's set-up 4B and size with nothing changed between them: a jump cut. Change the set-up or the size, or let something happen."
 }
]);
