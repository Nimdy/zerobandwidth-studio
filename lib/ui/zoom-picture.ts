/**
 * A PICTURE CAN SAY WHAT CAN BE DONE WITH IT (owner, 2026-12-07, of a Film shot's still in the viewer: "the modal is completely
 * basic AF it should have options in it to do stuff as well"). The Studio's picture viewer (`ImageLightbox`) opens any
 * <img data-zoom>; `zoomPictureProps` gives a picture its group (the viewer walks that group's pictures, one per key, in page
 * order, so a Film's stills walk as the film even where only one is large), its title, its words and its actions. A pressed
 * action closes the viewer and is said on the window as `ZOOM_ACTION_EVENT` ({ action, key }); the surface that drew the
 * picture hears it with `listenZoomActions` and does it. The viewer itself starts nothing. Pure but for that listener.
 */
export type ZoomAction = { readonly id: string; readonly label: string; readonly primary?: boolean };
export const ZOOM_ACTION_EVENT = "zb:zoom-action";
export interface ZoomPicture {
  /** The pictures walked together ("film-stills"), each once by its key. */
  readonly group: string; readonly key: string;
  readonly title?: string; readonly note?: string; readonly receipt?: string | null; readonly full?: string;
  readonly actions?: readonly ZoomAction[];
}

/** The data attributes the viewer reads; spread on an <img>. `zoom: false` puts it in the ring without opening it on a press. */
export function zoomPictureProps(picture: ZoomPicture, { zoom = true }: { readonly zoom?: boolean } = {}): Record<string, string | boolean | undefined> {
  return {
    ...(zoom ? { "data-zoom": true } : {}),
    "data-zoom-group": picture.group, "data-zoom-key": picture.key,
    "data-zoom-src": picture.full, "data-zoom-title": picture.title, "data-zoom-note": picture.note,
    "data-receipt": picture.receipt ?? undefined,
    "data-zoom-actions": picture.actions?.length ? JSON.stringify(picture.actions) : undefined,
  };
}

/** The actions a picture names (`data-zoom-actions`); anything malformed names none. */
export function zoomActionsOf(raw: string | undefined): readonly ZoomAction[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((row): row is ZoomAction => !!row && typeof row.id === "string" && typeof row.label === "string") : [];
  } catch { return []; }
}

/** Hear the viewer's pressed actions: `handle(action, key)` until the returned stop is called. Nothing to hear outside a browser. */
export function listenZoomActions(handle: (action: string, key: string) => void): () => void {
  if (typeof window === "undefined" || typeof window.addEventListener !== "function") return () => undefined;
  function onAction(event: Event) {
    const detail = (event as CustomEvent<{ action?: unknown; key?: unknown }>).detail;
    if (typeof detail?.action === "string" && typeof detail.key === "string") handle(detail.action, detail.key);
  }
  const target = window;
  target.addEventListener(ZOOM_ACTION_EVENT, onAction);
  return () => target.removeEventListener(ZOOM_ACTION_EVENT, onAction);
}
