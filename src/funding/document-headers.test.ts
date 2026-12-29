import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { FUNDING_DOCUMENT_CSP, FUNDING_DOCUMENT_SOURCE } from "./document-headers";

describe("the headers a funding document is served with", () => {
  it("replace the site's, being the later rule for the document's address", async () => {
    const rules = await nextConfig.headers!();
    const site = rules.findIndex((rule) => rule.source === "/:path*");
    const doc = rules.findIndex((rule) => rule.source === FUNDING_DOCUMENT_SOURCE);
    expect(doc).toBeGreaterThan(site);
    expect(rules[doc].headers).toEqual([
      { key: "Content-Security-Policy", value: FUNDING_DOCUMENT_CSP },
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
    ]);
  });

  it("sandbox it to scripts only, with no origin, and let it send nothing anywhere", () => {
    const directives = FUNDING_DOCUMENT_CSP.split("; ");
    expect(directives).toContain("sandbox allow-scripts");
    expect(FUNDING_DOCUMENT_CSP).not.toContain("allow-same-origin");
    expect(directives).toContain("default-src 'none'");
    expect(FUNDING_DOCUMENT_CSP).not.toContain("connect-src");
    expect(directives.filter((d) => d.includes("'self'"))).toEqual(["frame-ancestors 'self'"]);
  });

  it("let it use its inline script and styles and Google Fonts, and nothing else from elsewhere", () => {
    const directives = FUNDING_DOCUMENT_CSP.split("; ");
    expect(directives).toContain("script-src 'unsafe-inline'");
    expect(directives).toContain("style-src 'unsafe-inline' https://fonts.googleapis.com");
    expect(directives).toContain("font-src https://fonts.gstatic.com");
  });
});
