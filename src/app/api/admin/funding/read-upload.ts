import { checkHtml, checkTitle, MAX_HTML_BYTES, megabytes } from "@/funding/upload";

/** Room for the title and JSON escaping on top of the document itself. */
const MAX_BODY_BYTES = 2 * MAX_HTML_BYTES + 64 * 1024;

type Upload = { ok: true; title: string; html: string; bytes: number } | { ok: false; status: number; error: string };

const TOO_BIG: Upload = { ok: false, status: 413, error: `That file is too big. The most it can be is ${megabytes(MAX_HTML_BYTES)}.` };
const NOT_UNDERSTOOD: Upload = { ok: false, status: 400, error: "The upload was not understood. Try again." };

/**
 * The request body as text, read no further than `max` bytes: null once it goes past, whatever
 * Content-Length said or whether it was sent at all.
 */
async function readCapped(request: Request, max: number): Promise<string | null> {
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

/**
 * The title and HTML from an upload's JSON body ({ title, html }), checked. The body is read
 * only up to the cap; a body declared bigger than that is refused before any of it is read.
 */
export async function readUpload(request: Request): Promise<Upload> {
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) return TOO_BIG;
  const text = await readCapped(request, MAX_BODY_BYTES).catch(() => undefined);
  if (text === null) return TOO_BIG;
  if (text === undefined) return NOT_UNDERSTOOD;
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return NOT_UNDERSTOOD;
  }
  if (typeof body !== "object" || body === null) return NOT_UNDERSTOOD;
  const { title: rawTitle, html: rawHtml } = body as Record<string, unknown>;

  const title = checkTitle(rawTitle);
  if (!title.ok) return { ok: false, status: 400, error: title.error };
  const html = checkHtml(rawHtml);
  if (!html.ok) return { ok: false, status: 400, error: html.error };
  return { ok: true, title: title.title, html: html.html, bytes: html.bytes };
}
