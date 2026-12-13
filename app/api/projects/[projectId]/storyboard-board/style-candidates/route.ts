import { NextResponse, type NextRequest } from "next/server";
import { BrainError, brainChat } from "@/lib/brain/client";
import {
  STORYBOARD_STYLE_DIRECTIONS,
  extractJson,
  storyboardDirectionsMessages,
  storyboardStyleContractMessages,
  storyboardStyleSelectionMessages,
} from "@/lib/brain/prompts";
import { getProject } from "@/lib/projects/store";
import {
  STYLE_CATALOG,
  STYLE_CATALOG_DEFAULT_IDS,
  styleCatalogEntry,
  type StyleCatalogEntry,
} from "@/lib/projects/style-catalog";
import {
  parseStoryboardStyleContract,
  storyboardStyleContractAdvisories,
  storyboardStyleContractIsEmpty,
  type StoryboardStyleCandidate,
} from "@/lib/projects/storyboard-style-contract";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

/** Long enough for a cold model load; the warm path is a few seconds. */
const TIMEOUT_MS = 180_000;

/**
 * POST — propose style contracts for this board. WRITES NOTHING.
 *
 * The producer picks one and saves it through the board's own PATCH, so this
 * route can be re-rolled freely without touching a hashed surface or a stored
 * record. That separation is deliberate: generating an idea and adopting one
 * are different decisions, and only the second should move a panel's digest.
 *
 * THE CANDIDATES ARE FANNED OUT, one request each, and that is a measured
 * choice rather than a stylistic one. Measured 2026-08-27 on a llama-server
 * holding four slots, three concurrent requests returned in 11.0s against 8.0s
 * for a single one (the Spark's brain now runs one slot by default, which
 * serves the three in turn). So three separate
 * calls cost about one call's latency, and buy three things a single call
 * returning an array cannot -- per-candidate re-rolls, per-candidate failure
 * isolation, and a distinct authored DIRECTION for each so the three differ by
 * design rather than by sampling luck.
 *
 * A candidate that fails falls back to its catalog entry's own authored
 * contract (`fromSeed: true`) rather than failing the request.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as {
    fresh?: unknown;
    concept?: unknown;
    catalogIds?: unknown;
  } | null;
  const concept = typeof body?.concept === "string" ? body.concept.trim() : "";
  if (!concept) {
    return NextResponse.json({ error: "Describe the piece first." }, { status: 400 });
  }
  if (concept.length > 2_000) {
    return NextResponse.json(
      { error: `The concept is ${concept.length} characters; the limit is 2000.` },
      { status: 400 },
    );
  }
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });

  /*
   * WHICH NAMED LOOKS TO OFFER. A producer who has expressed no preference gets
   * the three defaults, which are chosen to cover the space rather than to
   * agree with each other. An unrecognised id is dropped rather than failing
   * the request: a catalog entry can be retired, and a stale id in a client
   * should cost one missing card, not a 400.
   */
  /*
   * MATCHED TO THE CONCEPT, not a fixed trio (#80).
   *
   * This fell straight through to STYLE_CATALOG_DEFAULT_IDS, so the contract
   * TEXT was matched to the piece and the look SELECTION was not: every project
   * was offered signal-noir / living-colour / graphite-document regardless of
   * what it was about. A data-centre brief came back holding a saturated
   * maximalist look and a monochrome documentary look, neither reachable from
   * those words. The brief asks for a MATCHED visual style; only half of that
   * was being done.
   *
   * One cheap call before the three that follow, and they still fan out. It is
   * allowed to fail: an unreachable brain, a timeout or an invented id all land
   * on the same authored trio this used unconditionally before, which is a
   * spread chosen to cover the space. But the producer is TOLD which of those
   * two they are looking at -- an offer that merely looks chosen is worse than
   * one that is plainly a default.
   */
  /*
   * FRESH DIRECTIONS (#118): three creative directions developed from the
   * artist's words, each matched to a catalog look, each written as a
   * contract from its premise and that look's seed. The candidate shape is
   * the same as the catalog flow's, so the board records them and the
   * bake-off compares them without knowing which flow made them. Falls back
   * to the catalog flow below when the brain cannot give three distinct,
   * validly matched directions, so this route always answers.
   */
  if (body?.fresh === true) {
    try {
      const reply = await brainChat(
        storyboardDirectionsMessages({
          concept,
          catalog: STYLE_CATALOG.map((entry) => ({
            id: entry.id, name: entry.name, energy: entry.energy, note: entry.note,
          })),
        }),
        { json: true, temperature: 0.8, maxTokens: 700, timeoutMs: TIMEOUT_MS },
      );
      const parsed = extractJson<{ directions?: unknown }>(reply)?.directions;
      const directions = (Array.isArray(parsed) ? parsed : [])
        .map((raw) => {
          const value = raw as Record<string, unknown>;
          const text = (key: string, max: number) =>
            typeof value[key] === "string" ? (value[key] as string).trim().replace(/\s+/g, " ").slice(0, max) : "";
          const entry = styleCatalogEntry(text("catalogId", 80));
          return { title: text("title", 60), premise: text("premise", 400), why: text("why", 240), entry };
        })
        .filter((direction) => direction.title && direction.premise && direction.entry !== null)
        .filter((direction, index, all) => all.findIndex((other) => other.title.toLowerCase() === direction.title.toLowerCase()) === index)
        .slice(0, 3);
      if (directions.length === 3) {
        const settled = await Promise.allSettled(
          directions.map(async (direction): Promise<StoryboardStyleCandidate> => {
            const entry = direction.entry!;
            const steer = `${direction.title}: ${direction.premise} Lit like ${entry.name} -- ${entry.note} `
              + `World: ${entry.seed.world} Staging: ${entry.seed.staging} Light: ${entry.seed.light} `
              + `Film look: ${entry.seed.filmLook}`;
            const written = await brainChat(
              storyboardStyleContractMessages({ concept: `${concept}\n\nSeen this way: ${direction.premise}`, direction: steer }),
              { json: true, temperature: 0.9, maxTokens: 400, timeoutMs: TIMEOUT_MS },
            );
            const raw = extractJson<Record<string, unknown>>(written);
            const contract = parseStoryboardStyleContract(raw);
            if (storyboardStyleContractIsEmpty(contract)) throw new Error("The brain returned an empty contract.");
            return {
              title: direction.title,
              direction: `${direction.premise}${direction.why ? ` ${direction.why}` : ""} Lit like ${entry.name}.`,
              catalogId: entry.id,
              catalogName: entry.name,
              fromSeed: false,
              contract,
              advisories: storyboardStyleContractAdvisories(contract),
            };
          }),
        );
        const candidates = settled
          .filter((result): result is PromiseFulfilledResult<StoryboardStyleCandidate> => result.status === "fulfilled")
          .map((result) => result.value);
        if (candidates.length === 3) {
          return NextResponse.json({ candidates, brainWarning: null, looksMatchedToConcept: true, fresh: true });
        }
      }
    } catch (error) {
      if (!(error instanceof BrainError) && !(error instanceof Error)) throw error;
      /* fall through to the catalog flow, which reports its own warning */
    }
  }

  let matched = false;
  let requested = Array.isArray(body?.catalogIds)
    ? body.catalogIds.filter((id): id is string => typeof id === "string")
    : [];
  if (requested.length === 0) {
    try {
      const reply = await brainChat(
        storyboardStyleSelectionMessages({
          concept,
          catalog: STYLE_CATALOG.map((entry) => ({
            id: entry.id, name: entry.name, energy: entry.energy, note: entry.note,
          })),
          count: STYLE_CATALOG_DEFAULT_IDS.length,
        }),
        { json: true, temperature: 0.4, maxTokens: 160, timeoutMs: TIMEOUT_MS },
      );
      const picked = extractJson<{ ids?: unknown }>(reply)?.ids;
      const valid = Array.isArray(picked)
        ? [...new Set(picked.filter((id): id is string => typeof id === "string"))]
          .filter((id) => styleCatalogEntry(id) !== null)
        : [];
      /*
       * All three or none. A partial pick -- two real ids and one invented --
       * would be topped up from the defaults and read as a full match, which is
       * exactly the "looks chosen, was not" this comment exists to prevent.
       */
      if (valid.length >= STYLE_CATALOG_DEFAULT_IDS.length) {
        requested = valid.slice(0, STYLE_CATALOG_DEFAULT_IDS.length);
        matched = true;
      }
    } catch {
      /* The brain is unreachable or slow. The authored trio is a real answer. */
    }
    if (!matched) requested = [...STYLE_CATALOG_DEFAULT_IDS];
  }
  const entries = requested
    .map((id) => styleCatalogEntry(id))
    .filter((entry): entry is StyleCatalogEntry => entry !== null)
    .slice(0, 6);

  if (entries.length === 0) {
    return NextResponse.json({ error: "No known style was requested." }, { status: 400 });
  }

  const settled = await Promise.allSettled(
    entries.map(async (entry) => {
      /*
       * THE STEER IS THE NAMED LOOK'S OWN LANGUAGE, not a bare adjective. The
       * brain adapts an authored look to this concept rather than inventing a
       * direction, which is what makes the result recognisably that look and
       * gives the producer a handle to ask for it again.
       */
      const direction = `${entry.name} -- ${entry.note} World: ${entry.seed.world} `
        + `Staging: ${entry.seed.staging} Light: ${entry.seed.light} `
        + `Film look: ${entry.seed.filmLook}`;
      const reply = await brainChat(
        storyboardStyleContractMessages({ concept, direction }),
        { json: true, temperature: 0.9, maxTokens: 400, timeoutMs: TIMEOUT_MS },
      );
      const raw = extractJson<{ title?: unknown } & Record<string, unknown>>(reply);
      /*
       * Parsed through the SAME function the store and the composer use, so a
       * candidate a producer accepts is byte-for-byte what they previewed. A
       * bespoke parse here would let the preview and the saved contract differ.
       */
      const contract = parseStoryboardStyleContract(raw);
      if (storyboardStyleContractIsEmpty(contract)) {
        throw new Error("The brain returned an empty contract.");
      }
      /*
       * THE CATALOG NAME WINS over the model's invented title. A look is worth
       * having a name for only if the name is stable, and the whole complaint
       * this feature answers is that the title changed on every roll.
       */
      return {
        title: entry.name,
        direction,
        catalogId: entry.id,
        catalogName: entry.name,
        fromSeed: false,
        contract,
        advisories: storyboardStyleContractAdvisories(contract),
      } satisfies StoryboardStyleCandidate;
    }),
  );

  /*
   * A FAILED DIRECTION FALLS BACK TO ITS OWN AUTHORED SEED rather than being
   * dropped, which is the one thing the catalog makes possible and the reason
   * it is worth more than a list of names.
   *
   * Before it, a direction that failed to parse was dropped so that two good
   * directions beat a 500 -- correct, and it meant a producer whose brain was
   * down or slow got fewer choices with no explanation. Every entry here
   * carries a hand-written contract that is valid by construction, so there is
   * always a correct answer available. It is marked `fromSeed` and the surface
   * says so: it is a real look, it just knows nothing about this concept.
   */
  const candidates = settled.map((result, index) => {
    if (result.status === "fulfilled") return result.value;
    const entry = entries[index]!;
    return {
      title: entry.name,
      direction: entry.note,
      catalogId: entry.id,
      catalogName: entry.name,
      fromSeed: true,
      contract: entry.seed,
      advisories: storyboardStyleContractAdvisories(entry.seed),
    } satisfies StoryboardStyleCandidate;
  });

  /*
   * THE BRAIN'S FAILURE IS NOW A WARNING, NOT A 502.
   *
   * This used to return 502 when every direction failed, reporting the first
   * cause because "a brain that is not running and a brain returning prose are
   * different problems with different fixes". That reasoning is still right and
   * the status is not: with a catalog, every entry falls back to its own
   * authored contract, so the producer HAS three usable looks and refusing the
   * request would throw them away to report a problem.
   *
   * So the cause still reaches them, in their own response, beside cards that
   * work. The distinction the old comment cared about is preserved -- it is the
   * cause that is reported, not a generic message.
   */
  const brainWarning = candidates.every((candidate) => candidate.fromSeed)
    ? (() => {
      const firstRejection = settled.find((result) => result.status === "rejected");
      const cause = firstRejection?.status === "rejected" ? firstRejection.reason : null;
      /* A brain refusal names itself; any other failure's text can name host paths, so it goes to the server log. */
      if (cause !== null && !(cause instanceof BrainError)) console.error("A style direction failed", cause);
      const detail = cause instanceof BrainError
        ? `The local brain could not be reached: ${cause.message}`
        : "The local brain returned nothing usable.";
      return `${detail} These are the authored looks themselves, which are valid `
        + "but know nothing about your concept.";
    })()
    : null;

  /*
   * WHETHER THE LOOKS WERE CHOSEN FOR THIS PIECE, or are the authored trio.
   *
   * Reported separately from `brainWarning`, because they are different
   * failures and a producer acts on them differently: a warning means the
   * CONTRACTS fell back to their seeds, and this means the LOOKS were never
   * matched at all. Both can be true, and either alone is worth knowing --
   * three cards that merely look chosen are worse than three that plainly are
   * not, which is the whole reason this flag exists rather than being inferred.
   *
   * Also true when the caller asked for specific ids: they chose, not us.
   */
  return NextResponse.json({
    candidates,
    brainWarning,
    looksMatchedToConcept: matched,
  });
}
