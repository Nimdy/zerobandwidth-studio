import { NextResponse, type NextRequest } from "next/server";
import { BrainError, brainChat, brainHealth } from "@/lib/brain/client";
import type { PieceDraft } from "@/lib/studio/kernel/piece";
import {
  parseSetupProposal,
  setupProposalPrompt,
} from "@/lib/studio/kernel/setup-proposal";

/**
 * WHAT ONE SETUP TURN READS. A longer message is refused with the
 * limit named instead of being read in part: the reply is built from it and,
 * when there is no brief yet, the message itself becomes the brief.
 */
const SETUP_MESSAGE_MAX_CHARS = 4_000;

/**
 * Proposes a filled-in piece draft from the producer's sentence, asking the local brain. Writes nothing.
 * Body: `message` (required, at most 4,000 characters) and `draft`, the form's current state, which is
 * kept unless the message changes it; its `brief` comes back exactly as sent.
 * Returns `{ proposal: { draft, unfilled, question, reading }, brainOnline, note? }`. 400 without a
 * message or over the limit. When the brain is offline or fails, still 200, with the draft unchanged,
 * `brainOnline: false` and a `note` saying why.
 *
 * SETUP BY CONVERSATION -- ADVISORY, AND STRUCTURALLY UNABLE TO BE ANYTHING ELSE.
 *
 * This route reads a producer's sentence and returns a filled-in draft. It
 * writes NOTHING. There is no store import in this file and no create call:
 * the producer confirms the draft in the form and presses the same button the
 * Advanced form has, which is the only thing that creates a project.
 *
 * The user validates before anything is created, which is why Basic mode needs no change to the advisory fence on
 * `DIRECTOR_AUTHORITY`.
 *
 * A BRAIN THAT IS OFFLINE MUST NOT BLOCK SETUP. The Advanced form is always
 * there and fills the same draft, so this degrades to a plain answer saying the
 * brain is unavailable rather than a failed screen.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as {
    message?: string;
    draft?: unknown;
  } | null;
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) {
    return NextResponse.json({ error: "Say what you want to make." }, { status: 400 });
  }
  if (message.length > SETUP_MESSAGE_MAX_CHARS) {
    return NextResponse.json({
      error: `That message is ${message.length.toLocaleString("en-US")} characters; the setup conversation reads at most `
        + `${SETUP_MESSAGE_MAX_CHARS.toLocaleString("en-US")}. Say it in fewer words, or put the long writing in the Brief or the treatment first.`,
    }, { status: 400 });
  }

  /*
   * The producer's current form state, so a follow-up turn does not blank what
   * they have already settled. Parsed through the same clamp as the reply --
   * it arrives from a client and is not trusted for being ours.
   */
  const clientDraft = body?.draft && typeof body.draft === "object" ? body.draft : {};
  const previous = parseSetupProposal(JSON.stringify(clientDraft)).draft;

  /*
   * THE BRIEF IS THE PRODUCER'S OWN SENTENCE, AND IT WAS BEING ERASED.
   *
   * `parseSetupProposal` sets `brief: base.brief` and never reads it from the
   * payload -- deliberately, because the brief must never come from the MODEL.
   * But this call has no `previous`, so `base` is `emptySetupDraft()` and its
   * brief is "". Every follow-up turn therefore round-tripped the brief to
   * empty, and the Director's own prompt forces a follow-up turn: with no name
   * given it is instructed to ask "What is the name of the piece?", so the
   * ordinary path is describe -> answer -> Create, and the description is gone
   * by the time Create runs.
   *
   * What the producer then saw: the pre-production rail blocking with "The brief
   * is empty. Write what this piece is, in a sentence." immediately after they
   * had described the piece at length, the Brief card reading "No brief yet",
   * and the board's concept box -- which seeds once from `project.brief` --
   * opening blank. When the brain was offline the reply even said "nothing was
   * filled in and your draft is unchanged" while that same response wiped it.
   *
   * Restored HERE rather than inside the parser, because this is the one place
   * that knows the difference between the producer's own draft and the model's
   * output. The parser's rule is unchanged and still right.
   *
   * AND RESTORED WHOLE. This echoed the brief cut to 2,000 characters,
   * and "Use this" writes the echo back: a 4,000-character brief became its
   * first 2,000 with nothing said. The brief never reaches the brain from
   * here, so there is nothing to shorten it for; it is handed back as sent.
   */
  const clientBrief = (clientDraft as { brief?: unknown }).brief;
  const withBrief: PieceDraft = {
    ...previous,
    brief: typeof clientBrief === "string" ? clientBrief.trim() : previous.brief,
  };

  if (!(await brainHealth())) {
    /*
     * HAND BACK EXACTLY WHAT THEY HAVE. Nothing was read, so nothing changes.
     *
     * This used to read
     *   `previous.name || previous.styleCatalogId ? previous : emptySetupDraft()`
     * which parses as `(name || look) ? previous : empty` -- so a producer who
     * had typed no name and left the look for the board, both legal and both
     * things this wizard's own prompt tells the brain not to guess, had their
     * kind, runtime, cast policy and notes reset to film / 180s / single. With
     * `unfilled: []`, so the "not decided from what you said" block never
     * rendered, under a note saying "nothing was filled in". The client applies
     * the payload wholesale, so their Advanced choices left the form silently.
     *
     * `previous` is already the clamped echo of their own draft, so there was
     * never a case where the empty one was the better answer.
     */
    return NextResponse.json({
      proposal: { draft: withBrief, unfilled: [], question: "", reading: "" },
      brainOnline: false,
      note: "The local brain is not answering, so nothing was filled in and your draft is unchanged. "
        + "The Advanced tab sets the same fields by hand.",
    });
  }

  try {
    const raw = await brainChat(
      [
        { role: "system", content: setupProposalPrompt() },
        {
          role: "user",
          content: [
            message,
            "",
            `Already settled (keep unless the producer changed it): ${JSON.stringify(previous)}`,
          ].join("\n"),
        },
      ],
      /*
       * `json: true` constrains llama.cpp's output to an object, and the parser
       * still tolerates prose around it -- a 4B model at temperature answers
       * with a preamble often enough that trusting the constraint alone would
       * blank the producer's form.
       */
      { json: true, maxTokens: 500, temperature: 0.4, timeoutMs: 60_000 },
    );
    return NextResponse.json({
      /* The producer's words are passed so a runtime they never stated is
       * reported as a default however confidently the model answered. */
      proposal: parseSetupProposal(raw, withBrief, message),
      brainOnline: true,
    });
  } catch (error) {
    /*
     * 200 EVEN ON A BRAIN FAILURE, deliberately. This route is an assistant on
     * a form the producer can fill in by hand, so a timeout must return their
     * draft untouched with a sentence explaining it -- not an error status that
     * the client renders as a broken screen. The failure is reported in
     * `brainOnline` and `note`, which the UI shows.
     */
    if (!(error instanceof BrainError)) {
      /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
      console.error("The setup proposal failed", error);
    }
    return NextResponse.json({
      proposal: { draft: withBrief, unfilled: [], question: "", reading: "" },
      brainOnline: false,
      note: error instanceof BrainError ? error.message : "The brain did not answer.",
    });
  }
}
