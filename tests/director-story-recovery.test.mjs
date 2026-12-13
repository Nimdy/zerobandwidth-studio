import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createProject, adoptProjectStoryIfCurrent, getProjectReadOnly } from "@/lib/projects/store";
import { appendDirectorMessage, readDirectorMessages } from "@/lib/projects/director";
import { readDirectorStory, directorStorySourceSha } from "@/lib/director/story-development-server";
import { readDirectorConversation } from "@/lib/director/project-conversation-server";
import { planningSha, planningJsonValue } from "@/lib/projects/planning/staleness";

test("an adopted story survives eviction from the 200-message conversation display window", async () => {
  const project = await createProject({ name: `Story recovery ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: false });
  const content = { title: "The Quiet Crossing", outline: "Mira and Hal leave Reed Shelter and cross into Reed Garden together.",
    characters: [{ name: "Mira", role: "leads the crossing", design: "An adult woman in a green coat." },
      { name: "Hal", role: "follows the crossing", design: "An adult man in a grey coat." }],
    locations: [{ name: "Reed Shelter", description: "An open shelter at the path entrance." },
      { name: "Reed Garden", description: "A garden beside the shelter." }] };
  const proposal = { binding: { projectId: project.id, messageId: randomUUID(), revision: 1,
    contentSha: planningSha(planningJsonValue(content)), sourceSha: directorStorySourceSha(project) }, content, roomPassId: "recorded-story-room" };
  await appendDirectorMessage(project.id, { role: "assistant", shotId: null, shotLabel: null, text: content.outline,
    conversation: { kind: "reply", source: "advisor", story: proposal } }, undefined, { id: proposal.binding.messageId });
  const adopted = await adoptProjectStoryIfCurrent(project.id, proposal.binding.sourceSha, content, {
    proposalMessageId: proposal.binding.messageId, contentSha: proposal.binding.contentSha, userMessageId: randomUUID(), requestId: randomUUID(),
  });
  assert.equal(adopted.outcome, "saved");
  // No assistant adoption milestone is appended: the atomic project marker owns recovery.
  for (let index = 0; index < 210; index++) await appendDirectorMessage(project.id, {
    role: index % 2 ? "assistant" : "user", shotId: null, shotLabel: null, text: `Later project conversation ${index}`,
  });
  const before = await getProjectReadOnly(project.id), visible = await readDirectorMessages(project.id);
  assert.equal(visible.length, 200);
  assert.equal(visible.some(message => message.id === proposal.binding.messageId), false, "fixture must evict the adopted proposal");
  const visibleBefore = structuredClone(visible), recovered = await readDirectorStory(before, visible);
  assert.deepEqual(recovered.adoptedProposal, proposal);
  assert.equal(recovered.adoption.proposalMessageId, proposal.binding.messageId);
  assert.equal(recovered.adoption.planningJobId, null);
  assert.equal(recovered.stale, false);
  assert.deepEqual(visible, visibleBefore, "recovery cannot mutate or enlarge the caller's displayed messages");
  const snapshot = await readDirectorConversation(before, {
    table: async () => ({ status: 200, body: { stages: [] } }), proofAuthorizations: async () => [],
  });
  assert.deepEqual(snapshot.state.story.adoptedProposal, proposal, "the actual conversation reader recovers the adopted asset designs");
  assert.equal(snapshot.messages.some(message => message.id === proposal.binding.messageId), false, "recovery leaves the bounded chat projection intact");
  assert.deepEqual(await getProjectReadOnly(project.id), before, "GET recovery writes no source or marker");
  const other = await createProject({ name: before.name, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: false });
  const forged = { ...other, treatment: content.outline, brief: "", directorStoryAdoption: { ...before.directorStoryAdoption } };
  forged.directorStoryAdoption.sourceSha = directorStorySourceSha(forged);
  assert.equal((await readDirectorStory(forged, [])).adoption, null, "an exact proposal ID cannot recover another project's story");
});
