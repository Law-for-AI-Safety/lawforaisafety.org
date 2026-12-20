/**
 * Checks on an uploaded funding document: a title, and a UTF-8 HTML document no bigger than
 * MAX_HTML_BYTES. The browser reads the chosen file (readHtmlFile) and sends its text; the
 * server checks that text again (checkHtml), whatever the browser did. What the document does
 * once opened is contained by the sandbox it is served in, not by anything here.
 */

/** The largest document accepted. */
export const MAX_HTML_BYTES = 2 * 1024 * 1024;
export const MAX_TITLE_LENGTH = 200;

type Checked<T> = ({ ok: true } & T) | { ok: false; error: string };

/** The title as stored, or the reason it can't be. */
export function checkTitle(value: unknown): Checked<{ title: string }> {
  const title = typeof value === "string" ? value.trim() : "";
  if (!title) return { ok: false, error: "Give the document a title." };
  if (title.length > MAX_TITLE_LENGTH) return { ok: false, error: `Keep the title under ${MAX_TITLE_LENGTH} characters.` };
  return { ok: true, title };
}

/**
 * The tags an HTML document may open with. A page saved as a fragment (no doctype or <html>,
 * starting at <meta charset> or <title>) is one browsers render fine, so it is taken too.
 */
const HTML_OPENING = /^<(?:!doctype\s+html|html|head|meta|title|link|style|body)[\s/>]/i;

/**
 * Whether the text starts like an HTML document, once any byte-order mark, whitespace and
 * comments are skipped. A loop rather than one regular expression, which would take time
 * exponential in the number of leading comments to reject a file.
 */
function startsLikeHtml(text: string): boolean {
  let rest = text.replace(/^\uFEFF/, "").trimStart();
  while (rest.startsWith("<!--")) {
    const end = rest.indexOf("-->", 4);
    if (end === -1) return false;
    rest = rest.slice(end + 3).trimStart();
  }
  return HTML_OPENING.test(rest);
}

const NOT_HTML = "That file doesn't start like an HTML document (<!DOCTYPE html>, <html>, <head>, <meta> or <title>).";

/** The document's text, or the reason it isn't an HTML document we'll take. */
export function checkHtml(value: unknown): Checked<{ html: string; bytes: number }> {
  if (typeof value !== "string" || value === "") return { ok: false, error: "Choose an HTML file to upload." };
  const bytes = new TextEncoder().encode(value).length;
  if (bytes > MAX_HTML_BYTES) return { ok: false, error: `That file is ${megabytes(bytes)}. The most it can be is ${megabytes(MAX_HTML_BYTES)}.` };
  if (!startsLikeHtml(value)) return { ok: false, error: NOT_HTML };
  if (value.includes("\u0000")) return { ok: false, error: "That file contains binary data, so it isn't an HTML document." };
  return { ok: true, html: value, bytes };
}

/** A file name and type a browser gives an HTML file. An empty type is what some browsers send. */
const HTML_NAME = /\.html?$/i;
const HTML_TYPES = new Set(["", "text/html"]);

/** In the browser: the chosen file's text, checked as the server will, or the reason it won't do. */
export async function readHtmlFile(file: File | null | undefined): Promise<Checked<{ html: string }>> {
  if (!file || file.size === 0) return { ok: false, error: "Choose an HTML file to upload." };
  if (file.size > MAX_HTML_BYTES) return { ok: false, error: `That file is ${megabytes(file.size)}. The most it can be is ${megabytes(MAX_HTML_BYTES)}.` };
  if (!HTML_NAME.test(file.name) || !HTML_TYPES.has(file.type.toLowerCase())) {
    return { ok: false, error: "That isn't an HTML file. Upload a .html file." };
  }
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return { ok: false, error: "Couldn't read that file. Choose it again and retry." };
  }
  let html: string;
  try {
    html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: "That file isn't UTF-8 text. Save it as UTF-8 and upload it again." };
  }
  const checked = checkHtml(html);
  return checked.ok ? { ok: true, html } : checked;
}

export function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
