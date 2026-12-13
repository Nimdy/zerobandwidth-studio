/**
 * TURNS THAT SHARE A MILLISECOND READ BACK IN THE ORDER THEY WERE WRITTEN (official CPU CI, 2026-12-13).
 *
 * `readDirectorMessages` read the conversation newest first and sorted it by timestamp. Two turns stamped in the same
 * millisecond (an artist's turn and the reply withheld at once, or a fast machine writing a test's turns) kept the
 * newest-first order, so the Director's account of a withheld reply named the artist message after it instead of the one
 * it answered. The Spark's writes rarely shared a millisecond; the x86_64 CI runner's did.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const store = await import("@/lib/projects/store");
const { appendDirectorMessage, readDirectorMessages } = await import("@/lib/projects/director");

async function conversationProject() {
  return store.createProject({ name: `Tie order ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
}

const SAME_TS = "2026-12-13T03:12:24.000Z";

test("turns with one timestamp, written a moment apart, read back in the order they were written", async () => {
  const project = await conversationProject();
  const written = [];
  for (const [role, text] of [["user", "first, the artist asks"], ["assistant", "then the reply"], ["user", "then the artist quotes it"]]) {
    const message = await appendDirectorMessage(project.id, { role, text }, undefined, { id: randomUUID(), ts: SAME_TS });
    written.push(message.id);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.deepEqual((await readDirectorMessages(project.id)).map(message => message.id), written);
});

test("turns written within the same millisecond read back in the order they were written", async () => {
  const project = await conversationProject();
  const written = [];
  for (let index = 0; index < 6; index++) {
    const message = await appendDirectorMessage(project.id, { role: index % 2 ? "assistant" : "user", text: `turn ${index}` }, undefined, { id: randomUUID(), ts: SAME_TS });
    written.push(message.id);
  }
  assert.deepEqual((await readDirectorMessages(project.id)).map(message => message.id), written);
});

test("timestamps still order the conversation: an earlier turn written later reads first", async () => {
  const project = await conversationProject();
  const later = await appendDirectorMessage(project.id, { role: "user", text: "later" }, undefined, { id: randomUUID(), ts: "2026-12-13T03:12:25.000Z" });
  const earlier = await appendDirectorMessage(project.id, { role: "user", text: "earlier" }, undefined, { id: randomUUID(), ts: "2026-12-13T03:12:24.000Z" });
  assert.deepEqual((await readDirectorMessages(project.id)).map(message => message.id), [earlier.id, later.id]);
});
