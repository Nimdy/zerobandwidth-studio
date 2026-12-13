/**
 * Put a dropped or chosen file into the Lab's content-addressed input store.
 *
 * A picture goes as multipart; a clip goes as its raw bytes with its own
 * video Content-Type, which the route streams to disk while hashing it, so a
 * whole exported film never has to fit in a form. Either way the answer is
 * the stored file's SHA-256, which is all a Lab request carries.
 */

export interface LabStoredInput {
  readonly sha256: string;
  readonly byteLength: number;
  readonly extension: string;
  readonly mediaKind: "image" | "video";
  readonly ref: { readonly filename: string; readonly subfolder: string; readonly type: string };
  readonly width: number | null;
  readonly height: number | null;
}

const VIDEO_TYPES: Readonly<Record<string, string>> = Object.freeze({
  mp4: "video/mp4",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  webm: "video/webm",
  m4v: "video/x-m4v",
});

/** The video Content-Type the route accepts for this file, or null when it is not a clip. */
export function labClipContentType(file: { readonly name: string; readonly type: string }): string | null {
  if (Object.values(VIDEO_TYPES).includes(file.type)) return file.type;
  const extension = /\.([A-Za-z0-9]+)$/.exec(file.name)?.[1]?.toLowerCase() ?? "";
  return VIDEO_TYPES[extension] ?? null;
}

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
  return typeof body?.error === "string" ? body.error : `The upload answered ${response.status}.`;
}

export async function uploadLabInput(file: File): Promise<LabStoredInput> {
  const clipType = labClipContentType(file);
  const response = clipType
    ? await fetch("/api/lab/inputs", { method: "POST", headers: { "Content-Type": clipType }, body: file })
    : await (async () => {
      const form = new FormData();
      form.append("file", file);
      return fetch("/api/lab/inputs", { method: "POST", body: form });
    })();
  if (!response.ok) throw new Error(await readError(response));
  return ((await response.json()) as { input: LabStoredInput }).input;
}
