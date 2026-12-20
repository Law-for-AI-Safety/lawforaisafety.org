import { describe, expect, it } from "vitest";
import { checkHtml, checkTitle, MAX_HTML_BYTES, megabytes, readHtmlFile } from "./upload";

const file = (body: BlobPart, name = "budget.html", type = "text/html") => new File([body], name, { type });
const DOC = "<!DOCTYPE html><html><body><p>Budget</p></body></html>";
const NOT_HTML = "That file doesn't start like an HTML document (<!DOCTYPE html>, <html>, <head>, <meta> or <title>).";

describe("checkTitle", () => {
  it("trims the title", () => {
    expect(checkTitle("  Middle Powers IT budget  ")).toEqual({ ok: true, title: "Middle Powers IT budget" });
  });

  it("needs a title", () => {
    for (const value of ["   ", null, 42]) expect(checkTitle(value)).toEqual({ ok: false, error: "Give the document a title." });
  });

  it("refuses a title over 200 characters", () => {
    expect(checkTitle("x".repeat(200)).ok).toBe(true);
    expect(checkTitle("x".repeat(201))).toEqual({ ok: false, error: "Keep the title under 200 characters." });
  });
});

describe("checkHtml", () => {
  it("takes an HTML document, with or without a doctype, byte-order mark or leading comment", () => {
    expect(checkHtml(DOC)).toEqual({ ok: true, html: DOC, bytes: DOC.length });
    expect(checkHtml('<html lang="en"><body></body></html>').ok).toBe(true);
    expect(checkHtml("\uFEFF\n<!-- budget -->\n<!doctype html>\n<html></html>").ok).toBe(true);
  });

  it("takes a page saved without a doctype or <html>, starting at its head's tags", () => {
    expect(checkHtml('<meta charset="utf-8">\n<title>Middle Powers IT budget</title>\n<style>td{}</style>').ok).toBe(true);
    for (const opening of ["<head>", "<meta/>", "<title>", '<link rel="stylesheet">', "<style>", "<body>", "<!-- x -->\n<META charset=utf-8>"]) {
      expect(checkHtml(`${opening}…`).ok).toBe(true);
    }
  });

  it("counts size in bytes, not characters", () => {
    expect(checkHtml(`${DOC}£`)).toMatchObject({ ok: true, bytes: DOC.length + 2 });
  });

  it("needs some text", () => {
    for (const value of ["", null, 42]) expect(checkHtml(value)).toEqual({ ok: false, error: "Choose an HTML file to upload." });
  });

  it("refuses a document over 2 MB", () => {
    const big = DOC + " ".repeat(MAX_HTML_BYTES);
    expect(checkHtml(big)).toEqual({ ok: false, error: `That file is ${megabytes(big.length)}. The most it can be is 2.0 MB.` });
    expect(checkHtml(DOC + " ".repeat(MAX_HTML_BYTES - DOC.length)).ok).toBe(true);
  });

  it("refuses text that doesn't start like an HTML document", () => {
    for (const value of ["Just some text", "<svg><script>alert(1)</script></svg>", "<htmlx>", "<metadata>", "<div>", "%PDF-1.7", "<!-- never closed <html>"]) {
      expect(checkHtml(value)).toEqual({ ok: false, error: NOT_HTML });
    }
  });

  // A check whose time grew exponentially with leading comments would never finish these.
  it("gets through many leading comments", () => {
    expect(checkHtml(`${"<!-- -->".repeat(10_000)}x`)).toEqual({ ok: false, error: NOT_HTML });
    expect(checkHtml(`${"<!-- -->".repeat(10_000)}<html></html>`).ok).toBe(true);
  });

  it("refuses binary data dressed as HTML", () => {
    expect(checkHtml("<html>\u0000\u0001</html>")).toEqual({ ok: false, error: "That file contains binary data, so it isn't an HTML document." });
  });
});

describe("readHtmlFile", () => {
  it("reads an HTML file, whatever case its extension, with or without a type", async () => {
    expect(await readHtmlFile(file(DOC))).toEqual({ ok: true, html: DOC });
    expect(await readHtmlFile(file(DOC, "Budget.HTM", ""))).toEqual({ ok: true, html: DOC });
  });

  it("needs a file with something in it", async () => {
    for (const value of [null, undefined, file("")]) expect(await readHtmlFile(value)).toEqual({ ok: false, error: "Choose an HTML file to upload." });
  });

  it("refuses a file over 2 MB before reading it", async () => {
    const big = file(DOC + " ".repeat(MAX_HTML_BYTES));
    expect(await readHtmlFile(big)).toEqual({ ok: false, error: `That file is ${megabytes(big.size)}. The most it can be is 2.0 MB.` });
  });

  it("refuses a file not named or typed as HTML", async () => {
    const error = "That isn't an HTML file. Upload a .html file.";
    expect(await readHtmlFile(file(DOC, "budget.svg"))).toEqual({ ok: false, error });
    expect(await readHtmlFile(file(DOC, "budget.html", "image/svg+xml"))).toEqual({ ok: false, error });
  });

  it("refuses text that isn't UTF-8", async () => {
    const latin1 = file(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0xa3, 0x31]));
    expect(await readHtmlFile(latin1)).toEqual({ ok: false, error: "That file isn't UTF-8 text. Save it as UTF-8 and upload it again." });
  });

  it("says so when the file can't be read", async () => {
    const unreadable = file(DOC);
    unreadable.arrayBuffer = () => Promise.reject(new DOMException("gone", "NotReadableError"));
    expect(await readHtmlFile(unreadable)).toEqual({ ok: false, error: "Couldn't read that file. Choose it again and retry." });
  });

  it("refuses a file the server would refuse", async () => {
    expect(await readHtmlFile(file("Just some text"))).toEqual({ ok: false, error: NOT_HTML });
  });
});
