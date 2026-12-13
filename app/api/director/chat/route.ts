import type { NextRequest } from "next/server";
import { runDirectorReview, writeLedger } from "@/lib/director/service";
import { getProject, listProjects } from "@/lib/projects/store";
import { BrainError, brainHealth } from "@/lib/brain/client";
import { askBrainDirector } from "@/lib/brain/director";
import type { ChatMsg } from "@/lib/brain/prompts";
import { DIRECTOR_PLAIN_WITHHELD, directorCountHit, directorCountRecordLead, directorCountMismatches, directorPlainAnswer } from "@/lib/director/plain-names";
import { directorProjectCounts } from "@/lib/director/context-pack";
import {
  detectInventions,
  mapComplaint,
  renderActions,
} from "@/lib/director/capabilities";
import { appendDirectorMessage } from "@/lib/projects/director";
import { readDirectorRecordedClaims } from "@/lib/director/conversation-server";
import { DIRECTOR_OPERATIONAL_EVIDENCE, DIRECTOR_OPERATIONAL_NO_MODEL, directorLeadWithCheck, directorOperationalParagraph, directorOperationalSettledEvidence, settleDirectorOperationalParagraph,
  type DirectorOperationalSettled } from "@/lib/director/operational-reply-server";
import { directorOperationalRemainder, directorOperationalRequest } from "@/lib/director/operation-catalogue";
import { directorRouteRecords } from "@/lib/director/question-route";
import { readDirectorConversation } from "@/lib/director/project-conversation-server";
import { filmPlanningApplies } from "@/lib/projects/planning/film-sources";
import { directorCheckedModelText, directorRemovedKinds, directorResidualClaimOptions, validateDirectorFactClaims } from "@/lib/director/fact-claims";
import { directorCreativeRequest } from "@/lib/director/project-facts";
import { directorUnchangedOutcome, type DirectorTurnOutcome } from "@/lib/director/turn-outcome";
import { beginDirectorTurnTrace, directorTraceOrigin, DIRECTOR_TRACE_ORIGIN_HEADER, type DirectorTurnTraceHandle } from "@/lib/director/turn-trace-server";
import type { DirectorConversationMessage } from "@/lib/director/conversation-types";
import type { DirectorTraceNodeId, DirectorTraceStatus } from "@/lib/director/turn-trace";
import {
  DIRECTOR_ADVISOR_ONLY_MESSAGE,
  DIRECTOR_AUTHORITY,
} from "@/lib/director/authority";

export const dynamic = "force-dynamic";

/** The header chat's turn wrote nothing (S1, `turn-outcome.ts`); a failure to say so is logged and the reply carries none. */
function headerChatOutcome(projectId: string, userTurnId: string, reply: "model" | "withheld" | undefined): { outcome?: DirectorTurnOutcome } {
  try { return { outcome: directorUnchangedOutcome({ projectId, turn: { owner: "director_ledger:artist-turn", ref: userTurnId }, ...(reply ? { reply } : {}) }) }; }
  catch (error) { console.error("The header chat's turn outcome could not be built", error); return {}; }
}

/**
 * POST — talk to the Director. Body: { message, projectId? }.
 *
 * Streams NDJSON so the user SEES what the Director is doing while it thinks:
 *   {type:"status", text}  — live trace of each step (glass box, not spinner)
 *   {type:"token",  text}  — verified advisor reply text
 *   {type:"done",   brainOnline}
 *
 * Every turn runs a fresh fail-closed flight check FIRST, then the local brain
 * narrates it. That order is the whole design: measurement decides what is true,
 * the brain only explains it. The deterministic block is always emitted, so if
 * the prose ever drifts from the evidence the reader can see both and believe
 * the one with receipts.
 *
 * The brain is advisory here — it narrates and converses, it does not mutate or
 * queue. A brain that is offline, slow, or throwing degrades to exactly the
 * deterministic reply and says so; it never blocks the answer.
 */

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    message?: string;
    projectId?: string;
  } | null;
  const message = body?.message?.trim();
  if (!message) {
    return Response.json({ error: "message is required." }, { status: 400 });
  }
  const projectId = body?.projectId ?? null;
  /* The Director Brain's record of this header-chat turn (`turn-trace-server.ts`): its own status lines, as it streams them. Observation only. */
  const traced = beginDirectorTurnTrace({ surface: "header-chat", projectId, origin: directorTraceOrigin(request.headers.get(DIRECTOR_TRACE_ORIGIN_HEADER)) });
  const trace = traced.handle;
  trace.note({ node: "intake", kind: "intake.request", status: "ok", owner: "app/api/director/chat/route.ts", label: projectId ? "The header chat's turn arrived, scoped to the open project." : "The header chat's turn arrived with no project open.",
    data: { chars: message.length, projectScoped: !!projectId } });
  let userTurn: DirectorConversationMessage | null = null, assistantTurn: DirectorConversationMessage | null = null;

  return traced.run(async () => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      /* A closed stream (the artist left) throws on enqueue; the turn carries on and is still recorded (review 2026-11-29). */
      const emit = (event: Record<string, unknown>) => {
        try { controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`)); } catch { /* the reader went away */ }
      };
      const status = (text: string) => { headerChatTraceStatus(trace, text); emit({ type: "status", text }); };

      try {
        /*
         * SCOPED TO THE PROJECT WHEN THERE IS ONE, so the Director remembers.
         *
         * This wrote kind `chat-user` with `project_id: null` and no
         * `action_json`. `askBrainDirector` reads the transcript through
         * `readDirectorMessages`, which matches on project id and builds every
         * message from `action_json` -- so the header chat's own turns were
         * invisible to it on BOTH counts, and every turn reached the brain with
         * an empty history. Confirmed against the ledger: five rows of each kind
         * on disk, none of the header ones readable.
         *
         * `appendDirectorMessage` is the one writer of a project-scoped chat
         * turn and already stores all three. A second copy here is what made
         * this possible (AGENTS.md 8a).
         *
         * With no project there is nothing to scope to, so the global
         * conversation keeps its own kind and reaches the brain without history
         * -- which is honest, because there is no project pack to ground it in
         * either.
         */
        status("logging your message to the ledger");
        let userTurnId: string | null = null;
        if (projectId) {
          userTurn = await appendDirectorMessage(projectId, {
            role: "user",
            shotId: null,
            shotLabel: null,
            text: message,
          });
          userTurnId = userTurn.id;
        } else {
          writeLedger({
            kind: "chat-user",
            where: "system",
            projectId,
            title: message.slice(0, 300),
            thought: message,
            status: "executed",
          });
        }

        status("running fail-closed checks over observable wiring, coverage, jobs, and telemetry health");
        const review = await runDirectorReview(projectId);
        // Same resolution the review uses (explicit id, else most recently
        // touched) so the brain reasons about the project it just read about.
        const resolvedProject = projectId
          ? await getProject(projectId)
          : (await listProjects()).sort((a, b) =>
              (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
            )[0] ?? null;
        // Do not query the render-batch route here: its GET currently ensures
        // the worker and can resume/queue heavy work. Chat remains observation-
        // only until a side-effect-free batch snapshot exists.
        status("render batch status was not inspected by this advisor-only chat");
        const blocks = review.findings.filter((f) => f.severity === "block").length;
        const warns = review.findings.filter((f) => f.severity === "warn").length;
        status(
          review.findings.length
            ? `flight check: ${blocks} block · ${warns} warn on ${review.projectName ?? "project"}`
            : `active wiring/coverage checks report no finding on ${review.projectName ?? "project"}, not a quality verdict`,
        );

        const findingsText = review.findings.length
          ? review.findings
              .map((f) => `- [${f.severity}] (${f.where}) ${f.title}\n  why: ${f.thought}\n  recommendation: ${f.recommendation ?? "—"}`)
              .join("\n")
          : "- no findings from the active wiring, coverage, job-state, and telemetry-health checks; this is not a quality verdict";

        // Classification is descriptive only; every quality complaint routes
        // to evidence inspection, never to an unproven remedy.
        const mapped = mapComplaint(message);
        const shotRef = /\bshot\s*#?\s*0*(\d+)/i.exec(message)?.[1] ?? null;
        if (mapped.actions.length) {
          status(
            `classified your note${mapped.issue ? ` as ${mapped.issue}${mapped.region ? ` · ${mapped.region}` : ""}` : ""} and selected ${mapped.actions.length} evidence check(s)`,
          );
        }
        const complaintBlock = mapped.actions.length
          ? `\n\n**For your note${shotRef ? ` on shot ${shotRef}` : ""}${mapped.issue ? ` (${mapped.issue}${mapped.region ? ` · ${mapped.region}` : ""})` : ""}, inspect before changing anything:**\n${renderActions(mapped.actions)}`
          : "";
        // The deterministic advisor answer is the only text exposed in this lane.
        const groundedReply = (lead: string) =>
          `**ADVISOR ONLY. No setting was changed and no work was queued.**\n\n${lead} for **${review.projectName ?? "?"}**:\n${findingsText}${complaintBlock}`;

        const evidenceReply = groundedReply("Fail-closed flight check");
        emit({ type: "token", text: evidenceReply });

        // The brain speaks only after the evidence is on screen, and only about
        // it. `askBrainDirector` is grounded in the full project pack plus the
        // recent transcript; the findings are appended so it narrates what was
        // actually observed this turn rather than inventing a plausible state.
        let brainOnline = false;
        let brainText = "";
        const brainRead: { messages?: readonly ChatMsg[]; instructions?: readonly string[] } = {};
        const project = resolvedProject;
        /*
         * AN OPERATIONAL REQUEST NO COMMAND PERFORMS HERE (S1 boundary, 2026-11-27): this chat has no command at all, so a
         * request that the Studio accept, approve, save, queue, render, apply, adopt or export something performed nothing.
         * Its reply is the server's, built by the same function as the Director conversation's (`directorOperationalParagraph`):
         * the brain is not asked about it. Anything else the message asks beside it (read by the question route) is all
         * the brain is given.
         */
        let asked = message;
        let operationalText = "";
        let operational: ReturnType<typeof directorOperationalRequest> = null;
        const delivered: { settled: DirectorOperationalSettled | null } = { settled: null };
        if (project) {
          const routeContext = { film: filmPlanningApplies(project), projectName: project.name, records: directorRouteRecords(project) };
          operational = directorOperationalRequest(message, routeContext);
          if (operational) {
            const remainder = directorOperationalRemainder(operational, routeContext);
            asked = remainder ?? "";
            status(remainder ? "read an operational request: the server answers it from the records; asking the brain only about the rest" : "read an operational request: the server answers it from the records; the brain is not asked");
          }
        }
        /*
         * THE PARAGRAPH IS BUILT WHEN IT IS DELIVERED (P2 freshness): from the project and its conversation read now, after the
         * brain (if it was asked) has answered, so a version accepted while the brain was writing is said as it stands. A read
         * that fails states no current record state. Emitted before the brain's words, in the same place it always stood.
         */
        const deliverOperational = async () => {
          if (!operational || !project) return;
          let current: { project: Awaited<ReturnType<typeof getProject>> | null; reading: Awaited<ReturnType<typeof readDirectorConversation>> | null } = { project: null, reading: null };
          try { const now = await getProject(project.id); current = { project: now, reading: now ? await readDirectorConversation(now) : null }; }
          catch (error) { console.error("The header chat's operational reread failed", error); }
          const input = { project: current.project ?? project, text: message, ...(current.reading ? { production: current.reading, history: current.reading.messages } : {}) };
          const paragraph = settleDirectorOperationalParagraph({ input, request: operational, built: directorOperationalParagraph(input, operational), current });
          delivered.settled = paragraph.settled;
          operationalText = asked ? paragraph.text : `${paragraph.text}\n\n${DIRECTOR_OPERATIONAL_NO_MODEL}`;
          emit({ type: "token", text: `\n\n${operationalText}` });
        };
        if (!asked) await deliverOperational();
        if (project && asked) {
          status("asking the local brain to read the flight check with you");
          try {
            brainOnline = await brainHealth();
            if (brainOnline) {
              brainText = await askBrainDirector(
                project,
                /*
                 * TWO KINDS OF CLAIM, and conflating them is why the Director
                 * could not answer a question it had the answer to.
                 *
                 * This said "explain only what the findings above support". The
                 * findings are the fail-closed flight check -- evidence about
                 * what HAPPENED. Scoped that tightly, the model correctly
                 * refused to answer "what lanes can this render on?", because no
                 * finding covers it. Measured 2026-08-30: after the project pack
                 * gained a capability block the model NAMED all five lanes
                 * correctly and then concluded they "cannot be identified",
                 * which is the instruction working exactly as written.
                 *
                 * So the two are separated. State and history still need
                 * evidence; what the app CAN do is derived from the code in the
                 * pack and is authoritative on its own. The no-mutation clause
                 * is untouched -- the Director still cannot act.
                 */
                `${asked}\n\nThe fail-closed flight check just reported:\n${findingsText}\n\n` +
                  "Answer the producer.\n" +
                  "- For anything that HAPPENED or the current state of this project (what rendered, what failed, what is missing), use the findings above and the project state, and say plainly when they do not answer the question.\n" +
                  "- For what the app CAN do (lanes, budgets, keyframe engines, limits, what is deleted), use the WHAT THIS APP CAN RENDER block in the project state. It is derived from the code, so it is authoritative: answer directly from it rather than saying the evidence does not cover it.\n" +
                  "- Never claim you changed a setting or queued a render, because you cannot.",
                brainRead,
                /* With an operational request, the artist's turn just logged carries the operational words: the brain's
                   transcript leaves it out, and the rest of the message above is its last turn (review M2). */
                operational && userTurnId ? { exclude: userTurnId } : undefined,
              );
            } else {
              status("the local brain is offline; the evidence above stands on its own");
            }
          } catch (error) {
            /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
            if (!(error instanceof BrainError)) console.error("The Director chat's brain answer failed", error);
            status(
              error instanceof BrainError
                ? `the brain failed to answer (${error.message.slice(0, 120)}); the evidence above stands on its own`
                : "the brain failed to answer; the evidence above stands on its own",
            );
            brainOnline = false;
          }
        }
        if (asked) await deliverOperational();
        /*
         * OPERATIONAL STATEMENTS ARE THE SERVER'S (V1 closeout, claims; `directorCheckedModelText`), read against the records as
         * they stand once the brain has answered (the recorded-claims set is read now, after it): a sentence saying the
         * Director did something, a session, a promoted suggestion, work under way, or a standing or decision the records do not
         * hold is left out, and the server's statement of what went and what the records hold leads what remains. Every check
         * below reads the words that are left. Nothing left: withheld, as any claim withholds it. Unreadable records withhold it.
         */
        const recordedNow = brainText && project ? await readDirectorRecordedClaims(project).catch(() => null) : null;
        const checked = brainText && recordedNow ? directorCheckedModelText(brainText, recordedNow, operational ? { operationalTurn: true } : {}) : null;
        const checkedNote = checked?.removed.length && checked.substantive ? checked.note : null;
        if (checked?.removed.length && checked.substantive) brainText = checked.text;
        const allRemoved = !!checked?.removed.length && !checked.substantive;
        // The anti-invention guardrail, at RUNTIME rather than only in the
        // prompt. `detectInventions` was written for exactly the hallucinations
        // this model produced — `face-anchors: true`, `eyeOrientation: strict`,
        // knobs that do not exist — and is unit-tested against them, and until
        // now nothing called it. A prompt that says "never invent a setting" is
        // a request; this is a check.
        //
        // An invented knob is worse than a wrong answer: it is a specific,
        // plausible instruction a producer may go and try to find, and its
        // absence then reads as their mistake rather than the model's.
        const hits = brainText ? detectInventions(brainText) : [];
        /*
         * A COUNT is read against the project record, never as a setting (coordinator, 2026-11-24): "generatedVideoClips:
         * 5" where the record holds 0 is withheld as a wrong count, and the true count is delivered.
         */
        const wrongCounts = brainText && project ? directorCountMismatches(brainText, directorProjectCounts(project)) : [];
        const invented = project ? hits.filter((hit) => !directorCountHit(hit)) : hits;
        /*
         * CHECKER COVERAGE (S1, docs/DIRECTOR_FOUNDATION.md): the reply is read by the one claim checker
         * (`validateDirectorFactClaims`) against the full recorded-claims set the conversation's answer is read against,
         * before any of it is emitted or stored. A claim withholds it; records that cannot be read withhold it too.
         */
        let claimed: string[] = allRemoved ? ["operational-statement"] : [];
        if (brainText && project && !invented.length && !wrongCounts.length && !allRemoved) {
          const recorded = recordedNow;
          claimed = recorded
            ? [...new Set(validateDirectorFactClaims(brainText, recorded, directorResidualClaimOptions({ creativeRequest: directorCreativeRequest(asked), ...(operational ? { operationalTurn: true } : {}) })).map((issue) => issue.kind))]
            : ["records-unread"];
        }
        /*
         * PLAIN NAMES (2026-11-24): after the invention check, which reads the model's own words (review of d1104688), the
         * reply is read against what the model was given: the instruction text its builder emitted, and the artist's own
         * typed message for an ask for ids, never the route-built prompt. A name of the pack's is put in its words; a copied
         * instruction or a record id withholds the reply below, as an invented setting does.
         */
        const plainReply = brainText && !invented.length && !wrongCounts.length && !claimed.length
          ? directorPlainAnswer(brainText, { messages: brainRead.messages ?? [], instructions: brainRead.instructions ?? [], artistText: message }) : null;
        const plainWithheld = [...new Set(plainReply?.withheld.map((row) => row.class) ?? [])];
        const plainRenamed = plainWithheld.length ? [] : plainReply?.renamed ?? [];
        if (plainReply) brainText = plainWithheld.length ? "" : plainReply.text;
        if (claimed.length) brainText = "";
        /* What was withheld is said by its kind and what the record holds, never in the reply's own words (S1 boundary
           disclosure audit): the invented setting and the stated count stay in the turn's evidence, read by hash. */
        if (invented.length) {
          status(
            `withheld the brain's reply: it named ${invented.length} setting(s) that do not exist`,
          );
          emit({
            type: "token",
            text:
              `\n\n---\n\n**Director**: I withheld my own answer. It referred to ${invented.length === 1 ? "a setting" : "settings"} that ` +
              `${invented.length === 1 ? "does" : "do"} not exist in this app, and pointing you at ` +
              "a control you cannot find is worse than saying nothing. The measured block above stands on its own.",
          });
        } else if (wrongCounts.length) {
          status(`withheld the brain's reply: it ${directorCountRecordLead(wrongCounts)}`);
          emit({
            type: "token",
            text: `\n\n---\n\n**Director**: I withheld my own answer. It ${directorCountRecordLead(wrongCounts)}. The measured block above stands on its own.`,
          });
        } else if (claimed.length) {
          const unread = claimed.includes("records-unread");
          status(`withheld the brain's reply: ${unread ? "the project records could not be read to check it" : `its factual claims (${claimed.join(", ")}) are not what the records hold`}`);
          emit({
            type: "token",
            text: `\n\n---\n\n**Director**: I withheld my own answer. Its factual claims could not be ${unread ? "checked" : "verified"} against the current records. The measured block above stands on its own.`,
          });
        } else if (plainWithheld.length) {
          status(`withheld the brain's reply: it ${plainWithheld.map((kind) => DIRECTOR_PLAIN_WITHHELD[kind].lead).join(" and ")}`);
          emit({
            type: "token",
            text: `\n\n---\n\n**Director**: I withheld my own answer because it ${plainWithheld.map((kind) => DIRECTOR_PLAIN_WITHHELD[kind].lead).join(" and ")} instead of answering you plainly. The measured block above stands on its own.`,
          });
        } else if (brainText) {
          emit({
            type: "token",
            text: `\n\n---\n\n**Director**: reading the check above. This is interpretation; the block above it is the measurement.\n\n${checkedNote ? `${checkedNote}\n\n` : ""}${brainText}`,
          });
        }

        // The ledger records what the producer was SHOWN, so a withheld reply
        // must not be logged as though it were delivered.
        const shownLead = operationalText ? `${evidenceReply}\n\n${operationalText}` : evidenceReply;
        const reply = brainText && !invented.length && !wrongCounts.length ? `${shownLead}\n\n${checkedNote ? `${checkedNote}\n\n` : ""}${brainText}` : shownLead;
        const brainDelivered = reply !== shownLead;

        /* The same provenance either way; only where it is stored differs. */
        const turnEvidence = [
          `${DIRECTOR_AUTHORITY.mode} authority: ${DIRECTOR_ADVISOR_ONLY_MESSAGE}`,
          ...(operationalText ? [DIRECTOR_OPERATIONAL_EVIDENCE] : []),
          ...(delivered.settled === "unread" ? directorOperationalSettledEvidence({ settled: "unread", changes: [] }) : []),
          `brain: ${
            operationalText && !asked
              ? "not asked; the operational request was answered by the server"
              : !brainOnline
              ? "offline or failed; deterministic reply only"
              : invented.length
                ? `online but WITHHELD; invented ${invented.join(", ")}`
                : wrongCounts.length
                  ? `online but WITHHELD; wrong count ${wrongCounts.map((row) => `${row.label}: ${row.said} (record ${row.recorded})`).join(", ")}`
                  : claimed.length
                    ? `online but WITHHELD; fact claims ${claimed.join(", ")}`
                    : plainWithheld.length
                      ? `online but WITHHELD; ${plainWithheld.map((kind) => DIRECTOR_PLAIN_WITHHELD[kind].kind).join(", ")}`
                      : "online, narrated the check"
          }`,
          ...(plainRenamed.length ? [`plain names: ${plainRenamed.map((row) => `${row.name} → ${row.label} ×${row.count}`).join("; ")}`] : []),
          ...(checkedNote && brainDelivered ? [`claims check: ${directorRemovedKinds(checked!.removed).map((row) => `${row.count} ${row.kind} sentence${row.count === 1 ? "" : "s"}`).join(", ")} removed before delivery; the server's statement leads the reply`] : []),
          ...review.findings.slice(0, 5).map((f) => `[${f.severity}] ${f.title}`),
        ];
        /* Scoped to the project when there is one, so the NEXT turn reads it. */
        if (projectId) {
          assistantTurn = await appendDirectorMessage(
            projectId,
            /* This chat has no write authority: its turn saved nothing, said by the server, resting on the artist's turn (S1). */
            { role: "assistant", shotId: null, shotLabel: null, text: reply,
              conversation: { kind: "reply", source: "advisor", ...directorLeadWithCheck(operationalText ? { version: 1 as const, text: operationalText } : null, checkedNote && brainDelivered ? checkedNote : undefined), ...(userTurnId ? headerChatOutcome(projectId, userTurnId, brainDelivered ? "model" : brainOnline ? "withheld" : undefined) : {}) } },
            turnEvidence,
          );
        } else {
          writeLedger({
            kind: "chat-director",
            where: "system",
            projectId,
            title: reply.slice(0, 300),
            thought: reply,
            evidence: turnEvidence,
            status: "executed",
          });
        }
        if (!projectId) trace.note({ node: "deliver", kind: "deliver.message", status: brainDelivered ? "ok" : brainText ? "withheld" : "ok", basis: "recorded", owner: "app/api/director/chat/route.ts",
          label: brainDelivered ? "The flight check and the brain's reading were delivered (machine scope: kept on the ledger, not a project chat)." : brainText ? "The flight check was delivered; the brain's reading was withheld." : "The flight check was delivered alone.",
          data: { brainOnline, brainDelivered, portions: brainDelivered ? ["server flight check", "model text"] : ["server flight check"] } });
        emit({ type: "done", brainOnline });
        trace.finish({ httpStatus: 200, userMessage: userTurn, assistantMessage: assistantTurn });
      } catch (error) {
        /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
        console.error("The Director chat failed", error);
        emit({ type: "status", text: "error: the chat could not finish" });
        emit({ type: "done", brainOnline: false });
        trace.finish({ httpStatus: 200, userMessage: userTurn, assistantMessage: assistantTurn, error: "The chat could not finish (the error is in the server log)." });
      } finally {
        if (!trace.finished()) trace.finish({ httpStatus: 200, userMessage: userTurn, assistantMessage: assistantTurn, error: "The chat stopped before it finished (the reader left or it failed)." });
        try { controller.close(); } catch { /* already closed */ }
      }
    },
  });

  return new Response(stream, {
    headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" },
  });
  });
}

/**
 * One of the header chat's own status lines, as the trace's observed moment, on the subsystem it describes. The line's
 * own words are NOT kept: they can carry the project's name or a brain error's text (review 2026-11-29), so the trace gets
 * the fixed words of the rule that matched it.
 */
function headerChatTraceStatus(trace: DirectorTurnTraceHandle, text: string): void {
  const rule: readonly [RegExp, DirectorTraceNodeId, DirectorTraceStatus, string][] = [
    [/^error/i, "intake", "failed", "The chat could not finish."],
    [/logging your message/i, "ledger", "ok", "The turn was logged to the ledger."],
    [/fail-closed checks/i, "records", "ok", "The flight check is reading the wiring, coverage, jobs and telemetry health."],
    [/flight check:|active wiring/i, "records", "ok", "The flight check answered (its findings are in the reply)."],
    [/render batch status was not inspected/i, "records", "skipped", "The render batch was not inspected (observation only)."],
    [/withheld/i, "claims", "withheld", "The brain's reading was withheld by a check."],
    [/operational request/i, "route", "ok", "An operational request: the server answers it from the records."],
    [/offline/i, "model", "unavailable", "The local brain is offline; the flight check stands alone."],
    [/fail|error|could not|timed out|unavailable/i, "model", "failed", "The brain did not answer (the error is in the server log)."],
    [/asking the local brain/i, "model", "ok", "The local brain was asked to read the flight check."],
  ];
  const hit = rule.find(([pattern]) => pattern.test(text));
  trace.note({ node: hit?.[1] ?? "intake", kind: "header.status", status: hit?.[2] ?? "info", owner: "app/api/director/chat/route.ts", label: hit?.[3] ?? "A status line no rule names (its words are not kept)." });
}
