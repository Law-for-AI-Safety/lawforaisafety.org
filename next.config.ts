import type { NextConfig } from "next";
import { defaultDirs, servedRedirects } from "./src/cms/content-files";
import { FUNDING_DOCUMENT_HEADERS, FUNDING_DOCUMENT_SOURCE } from "./src/funding/document-headers";

const isDev = process.env.NODE_ENV === "development";

// No nonces: they'd force every page to render dynamically, and the public
// pages are static. 'unsafe-inline' for scripts is the cost of that (Next's
// own inline bootstrap + the JSON-LD blocks need it) — what this policy still
// buys is that script can only *load* from us or Turnstile, the page can't be
// framed (except the CMS preview, by us), forms can only post to us, and nothing
// can be embedded as a plugin.
const contentSecurityPolicy = (frameAncestors: string) => [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  // OAuth profile pictures on the admin review page come from the providers' CDNs.
  "img-src 'self' data: blob: https://*.licdn.com https://*.googleusercontent.com",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src 'self' https://challenges.cloudflare.com",
  // pdf.js renders CVs (admin) and the Red Lines Dialogues letter (public)
  // as canvases via a worker, rather than in an iframe or native PDF plugin.
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  // 'self' only. Chrome applies form-action to every hop of a form post's
  // redirect chain, so the apply routes never redirect a post off-site: they
  // answer with a page that navigates to the provider (src/lib/oauth-handoff.ts).
  "form-action 'self'",
  `frame-ancestors ${frameAncestors}`,
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy("'none'") },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), browsing-topics=()",
  },
  // No `preload` yet — that's a one-way door (see dns-hardening-steps.md).
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
];

const CMS_RUNTIME_FILES = ["./content/*.json", "./src/app/**/page.{ts,tsx,js,jsx,mdx}", "./public/**/*"];

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  poweredByHeader: false,
  // The dev accounts each sign in on their own localhost subdomain (src/lib/dev-accounts.ts).
  // DEV_ALLOWED_ORIGINS (comma-separated hosts) adds others, e.g. a tailnet preview
  // host, so hot reload works there too.
  allowedDevOrigins: [
    "*.localhost",
    ...(process.env.DEV_ALLOWED_ORIGINS?.split(",").filter(Boolean) ?? []),
  ],
  // Netlify's CONTEXT only exists at build time; this inlines it so runtime
  // code can still tell production from a preview (src/lib/deploy-context.ts).
  // DEPLOY_ORIGIN is where this deploy's own Netlify functions answer: the site's
  // address in production, the deploy's own address on a preview.
  env: {
    DEPLOY_CONTEXT: process.env.CONTEXT ?? "",
    DEPLOY_ORIGIN: (process.env.CONTEXT === "production" ? process.env.URL : process.env.DEPLOY_URL) ?? "",
  },
  // Old page addresses kept working after a page moves (content/_redirects.json). They are
  // checked here too, so a redirect that breaks the rules fails the build, not only CI.
  async redirects() {
    return servedRedirects(defaultDirs()).map(({ from, to }) => ({ source: from, destination: to, permanent: true }));
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The admin, including draft previews, is never indexed. robots.ts also disallows it,
      // and its pages carry a robots meta tag.
      { source: "/admin/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      // The CMS editor frames its preview. Being later, these replace the headers above.
      {
        source: "/admin/preview/:path*",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy("'self'") },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
      // An uploaded funding document: sandboxed, and framed only by its own admin page.
      { source: FUNDING_DOCUMENT_SOURCE, headers: FUNDING_DOCUMENT_HEADERS },
    ];
  },
  // The CMS editor and preview read the content files, the page files (for the routes links
  // may point at) and the image list at run time, so their functions ship with them.
  outputFileTracingIncludes: {
    "/admin/cms": CMS_RUNTIME_FILES,
    "/admin/cms/**": CMS_RUNTIME_FILES,
    "/admin/preview/**": CMS_RUNTIME_FILES,
    // Prerendered at build time; traced as well in case a page is ever rendered on request.
    "/[slug]": ["./content/*.json"],
    // A newsletter issue's share card is made on request, from the fonts and logos it reads.
    "/updates/[slug]/share-image": ["./src/app/og-assets/*"],
  },
};

export default nextConfig;
