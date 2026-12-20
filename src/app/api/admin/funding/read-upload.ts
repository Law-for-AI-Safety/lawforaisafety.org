import { checkHtml, checkTitle, MAX_HTML_BYTES, megabytes } from "@/funding/upload";

/** Room for the title and JSON escaping on top of the document itself. */
const MAX_BODY_BYTES = 2 * MAX_HTML_BYTES + 64 * 1024;

type Upload = { ok: true; title: string; html: string; bytes: number } | { ok: false; status: number; error: string };

/**
 * The title and HTML from an upload's JSON body ({ title, html }), checked. A body declared
 * bigger than the cap allows is refused before it is read.
 */
export async function readUpload(request: Request): Promise<Upload> {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return { ok: false, status: 413, error: `That file is too big. The most it can be is ${megabytes(MAX_HTML_BYTES)}.` };
  }
  const body = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null) return { ok: false, status: 400, error: "The upload was not understood. Try again." };

  const title = checkTitle(body.title);
  if (!title.ok) return { ok: false, status: 400, error: title.error };
  const html = checkHtml(body.html);
  if (!html.ok) return { ok: false, status: 400, error: html.error };
  return { ok: true, title: title.title, html: html.html, bytes: html.bytes };
}
