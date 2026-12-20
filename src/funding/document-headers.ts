/**
 * The headers a funding document is served with. It is someone's own HTML, with its own inline
 * script, served from the admin's origin, so the browser is told to treat it as a sandboxed page
 * of no origin (`sandbox allow-scripts`, and the same on the iframe that shows it): its script runs,
 * but cannot read the admin's cookies or storage, reach the admin's pages, or navigate the window.
 * It may load only its own inline script and styles, Google Fonts, and inline images, and cannot
 * fetch, post forms or open popups. It can still navigate its own frame (a link, or its script
 * setting `location`), which no policy here stops, so a document from an untrusted tool could
 * carry its figures off in an address. Only the admin pages may frame it.
 *
 * Used by next.config.ts, since a route's own headers and the site-wide ones in next.config.ts
 * would otherwise both apply, and the site-wide policy forbids framing.
 */
export const FUNDING_DOCUMENT_CSP = [
  "sandbox allow-scripts",
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src data: blob:",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
].join("; ");

/** The path next.config.ts gives these headers, in its pattern syntax. */
export const FUNDING_DOCUMENT_SOURCE = "/api/admin/funding/:id/html";

export const FUNDING_DOCUMENT_HEADERS = [
  { key: "Content-Security-Policy", value: FUNDING_DOCUMENT_CSP },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
];
