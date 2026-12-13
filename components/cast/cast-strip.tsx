"use client";
import { useState } from "react";
import { patchProject, patchShot, viewUrl } from "@/lib/api-client";
import { CAST_POLICY_LIMIT, projectCastPolicy } from "@/lib/projects/cast-policy";
import {
  shotCharacterSnapshotResolutions,
} from "@/lib/projects/prompt";
import { toast } from "@/components/toast";
import type { Project, Shot } from "@/lib/projects/types";
import { Caster, type CasterTab } from "./caster";
import { CharacterSourceSnapshotBadge } from "./source-snapshot-badge";
import { compareCharacterSourceSnapshot } from "@/lib/projects/character-source";
import { useCastLibraries } from "./use-cast-libraries";

/**
 * The inline CAST of a shot — avatar/location/item chips + a ＋Cast affordance — shown
 * on shot cards AND the Director inspector, in BOTH view modes. Resolves the effective
 * cast (shot → scene → project, Phase 0) so inherited members show too, dimmed/dashed
 * to reveal provenance (the "invisible precedence" pain point). Editing writes an
 * explicit per-shot override via patchShot; the parent gets the updated shot back.
 */
export function CastStrip({
  project,
  shot,
  onShotChange,
  onProjectChange,
}: {
  project: Project;
  shot: Shot;
  onShotChange?: (shot: Shot) => void;
  /** Casting writes project-level descriptors; without this the chip goes stale. */
  onProjectChange?: (project: Project) => void;
}) {
  const libs = useCastLibraries();
  const [openTab, setOpenTab] = useState<CasterTab | null>(null);
  const [busy, setBusy] = useState(false);

  const castPolicy = projectCastPolicy(project);
  const characterResolutions = shotCharacterSnapshotResolutions(project, shot);
  const charIds = characterResolutions.map((entry) => entry.characterId);

  const chars = characterResolutions.map((entry) => {
    const snapshot = entry.snapshot;
    return {
      id: entry.characterId,
      origin: entry.origin,
      snapshot,
      liveCharacter: libs.characters.find(
        (character) => character.id === entry.characterId,
      ),
      /**
       * Has the library moved on since this shot was cast?
       *
       * The freeze is correct — the render path may not read the character store,
       * so a library edit must not change what an admitted Run renders. What was
       * missing is the ACTION: the badge beside this chip has always reported
       * "library source differs", but acting on it meant removing the character
       * and adding them back, which reads like a destructive edit rather than a
       * refresh. Observed live: three shots frozen on a generated headshot after
       * the producer selected an uploaded one as the character's identity.
       */
      stale:
        compareCharacterSourceSnapshot(
          entry.snapshot?.sourceArtifact,
          libs.characters.find((character) => character.id === entry.characterId),
        ).status === "different",
      name: snapshot?.name ?? "Unbound cast",
      image: snapshot?.image ?? snapshot?.sourceArtifact?.ref ?? null,
    };
  });

  async function apply(patch: Parameters<typeof patchShot>[2]) {
    setBusy(true);
    try {
      const { shot: updated, project: refreshed } = await patchShot(project.id, shot.id, patch);
      onShotChange?.(updated);
      /*
       * The PROJECT must be refreshed too, or the chip lies about the character
       * it just cast.
       *
       * Casting freezes a descriptor into `project.castDescriptors` server-side
       * — name, description, hash-bound source artifact. This only propagated
       * the SHOT, so the client kept a stale project, `snapshot?.name` came back
       * undefined, and the chip fell through to its "Unbound cast" label beside a
       * "snapshot source unbound" badge — for a character that was correctly cast
       * and correctly hash-bound. Verified in the store at the time: the
       * descriptor was present with a real artifact sha.
       */
      if (refreshed) onProjectChange?.(refreshed);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Failed to update cast", "error");
    } finally {
      setBusy(false);
    }
  }
  /*
   * On a "single" policy, picking a second character REPLACES the first.
   *
   * This always appended, so a producer who clicked a second face sent
   * `[a, b]` to a server that refuses it -- `assertProjectAllowsCast` throws
   * "A shot may carry one cast member; 2 were requested" -- and got a red toast
   * for an action the picker had just told them was allowed ("multiple
   * allowed"). Replacing is what they meant: there is one slot and they chose
   * who is in it. Removal still works by clicking the selected face.
   */
  const toggleChar = (id: string) => {
    if (charIds.includes(id)) {
      apply({ castMemberIds: charIds.filter((x) => x !== id) });
      return;
    }
    /*
     * ADD up to the policy's limit, then REPLACE the oldest.
     *
     * Replacing was right while the limit was one: there is one slot and the
     * producer chose who is in it. With an ensemble there are two, and a third
     * click still has to mean something rather than throwing -- so the earliest
     * cast member makes way, which is what "I want these two" looks like when
     * you are clicking faces.
     */
    const limit = CAST_POLICY_LIMIT[castPolicy];
    const next = [...charIds, id];
    apply({ castMemberIds: next.slice(Math.max(0, next.length - limit)) });
  };

  /*
   * Widening only. The store refuses a NARROWING that would strand existing
   * cast, so this button can never un-cast anybody -- it opens a door and never
   * closes one.
   */
  async function allowTwoPerShot() {
    setBusy(true);
    try {
      const next = await patchProject(project.id, { castPolicy: "ensemble" });
      onProjectChange?.(next);
      toast("Two characters can now share a shot in this piece.");
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not change the cast policy.");
    } finally {
      setBusy(false);
    }
  }

  const chipCls = (inherited: boolean) =>
    `flex items-center gap-1 rounded-full border py-0.5 pl-0.5 pr-1.5 text-meta ${
      inherited ? "border-dashed border-line/70 text-muted" : "border-accent/40 bg-accent/10 text-fg"
    }`;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {chars.map((c) => (
        <span
          key={c.id}
          className={chipCls(c.origin !== "shot")}
          title={`${c.name} · frozen ${c.origin} snapshot`}
        >
          {c.image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={viewUrl(c.image)} alt="" className="h-4 w-4 rounded-full object-cover" />
          ) : (
            <span className="grid h-4 w-4 place-items-center rounded-full bg-panel-2 text-3xs">🧑</span>
          )}
          <span className="max-w-[9ch] truncate">{c.name}</span>
          <CharacterSourceSnapshotBadge
            snapshot={c.snapshot?.sourceArtifact}
            liveCharacter={c.liveCharacter}
            compact
          />
          {c.stale && (
            // Re-applies the SAME cast list; `updateShot` re-snapshots every member
            // from the library whenever `castMemberIds` is present, so this refreshes
            // the frozen source without changing who is cast.
            <button
              className="text-warm hover:text-fg"
              disabled={busy}
              onClick={() => apply({ castMemberIds: charIds })}
              title={`${c.name}'s library source has changed since this shot was cast. Re-cast to freeze the current one; the shot renders the old source until you do.`}
              aria-label={`Re-cast ${c.name} to the current library source`}
            >↻</button>
          )}
          <button className="text-muted hover:text-danger" onClick={() => toggleChar(c.id)} aria-label={`Remove ${c.name}`}>×</button>
        </span>
      ))}
      {/*
        The control is not offered on a project that holds no people, rather than
        offered and then refused. Same function decides both — `projectCastPolicy`
        is pure and client-safe — so the surface and the writer cannot disagree,
        which is the defect class that let a silent-visual project acquire a cast
        and render five takes on a lane nobody chose.
      */}
      {castPolicy === "none" ? (
        <span
          className="rounded-full border border-dashed border-line px-2 py-0.5 text-meta text-muted"
          title="This piece holds no people. Describe any figure in the shot's own words, or start a character piece."
        >
          no people in this piece
        </span>
      ) : (
        <button
          onClick={() => setOpenTab("characters")}
          disabled={busy}
          className="focusable flex items-center gap-1 rounded-full border border-dashed border-accent/50 px-2 py-0.5 text-meta text-accent hover:border-accent hover:bg-accent/10 disabled:opacity-50"
        >
          <span className="leading-none">＋</span> Cast
        </button>
      )}

      {/*
        THE REMEDY, WHERE THE REFUSAL HAPPENS.
        `assertProjectAllowsCast` tells a producer at the one-character limit to
        "turn on an ensemble cast for this piece" -- and `castPolicy` was
        creation-time only, so there was nowhere to turn it on. A remedy naming a
        control that does not exist is the same defect the `character-authority`
        blocker had.
        Offered only when the shot is FULL, so it appears at the moment it means
        something rather than sitting in the way of the ordinary one-person case.
      */}
      {castPolicy === "single" && charIds.length >= CAST_POLICY_LIMIT.single && (
        <button
          onClick={allowTwoPerShot}
          disabled={busy}
          title="This piece allows one character per shot. Two can share a shot on the conditioned keyframe Recipe, each holding their own face from their own reference."
          className="focusable rounded-full border border-dashed border-line px-2 py-0.5 text-meta text-muted hover:border-accent/60 hover:text-fg disabled:opacity-50"
        >
          allow two per shot
        </button>
      )}

      {openTab && (
        <Caster
          initialTab={openTab}
          anchorLabel={shot.label}
          selectedCharacterIds={charIds}
          castPolicy={castPolicy}
          onToggleCharacter={toggleChar}
          onClose={() => setOpenTab(null)}
        />
      )}
    </div>
  );
}
