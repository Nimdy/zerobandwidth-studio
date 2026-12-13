/**
 * A PICTURE IN THE LAB'S INPUT STORE, FOUND BY ITS DIGEST, for a form's picture well (2026-11-11, "Load into Draft").
 *
 * A Lab request carries pictures only as SHA-256 digests of files in the content-addressed store
 * (`<ComfyUI output>/lab/inputs/<sha256>.<ext>`, lib/lab/lab-inputs-server.ts). A Run's recipe therefore names its
 * start picture by digest; to put it back in the well the page asks the ordinary read-only view route for each image
 * extension the store writes, smallest thumbnail, and takes the one that exists. Nothing is uploaded or copied: the
 * digest the form will send is the one the Run sent. Its size is unknown here (null), which only turns off the
 * picture-shape hint; the draft's geometry is the Run's own.
 *
 * Client-safe.
 */
import { labMediaUrl } from "@/lib/lab/lab-view";

const STORE_IMAGE_EXTENSIONS = ["png", "jpg", "webp"] as const;

export interface LabStoredPictureView {
  readonly sha256: string;
  readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: string };
  readonly width: number | null;
  readonly height: number | null;
}

export async function labStoredPictureView(sha256: string, read: typeof fetch = fetch): Promise<LabStoredPictureView | null> {
  if (!/^[a-f0-9]{64}$/.test(sha256)) return null;
  for (const extension of STORE_IMAGE_EXTENSIONS) {
    const ref = Object.freeze({ filename: `${sha256}.${extension}`, subfolder: "lab/inputs", type: "output" });
    try {
      const response = await read(labMediaUrl(ref, 320), { cache: "no-store" });
      await response.body?.cancel().catch(() => undefined);
      if (response.ok) return Object.freeze({ sha256, ref, width: null, height: null });
    } catch {
      /* try the next extension; none found is answered below */
    }
  }
  return null;
}
