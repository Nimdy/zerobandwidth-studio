"use client";
import { ArtistWorkspace } from "@/components/artist-workspace";

export function ProjectWorkspace(props: Parameters<typeof ArtistWorkspace>[0]) {
  // A project switch starts fresh local editors; a refresh of the same project
  // preserves drafts until their own acceptance or cancellation boundary.
  return <ArtistWorkspace key={props.initialProject.id} {...props} />;
}
