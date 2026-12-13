/**
 * A retained forensic record that fails its own format check (completion matrix P0 #18).
 *
 * The record parsers (the JPEG, pixel, video inspection and timing, audio navigation and metadata context reports, and
 * the spatial qualification binding) write this message themselves: it names the record and the field, never a host
 * path. A forensic integrity refusal states it. Any other failure while a record is read (a file system error, a JSON
 * or UTF-8 decoder's text, zlib) is logged on the server, and the refusal states its fixed sentence instead; the
 * refusal itself, its status and its code are unchanged. Client-safe: the parsers are shared with the analyst
 * workbenches.
 */
export class ForensicRecordError extends Error {
  constructor(message: string) { super(message); this.name = "ForensicRecordError"; }
}
