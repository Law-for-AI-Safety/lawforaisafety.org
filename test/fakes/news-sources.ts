import { DEFAULT_SETTINGS } from "@/news-radar/defaults";
import { EU_DIGITAL_URL } from "@/news-radar/sources/eu-digital";
import { GOOGLE_NEWS_URL } from "@/news-radar/sources/google-news";
import { OPENALEX_URL } from "@/news-radar/sources/openalex";
import type { SourceId } from "@/news-radar/types";
import { route, routeOrigin } from "./network";

/**
 * Stands in for the News radar's sources: Google News RSS, OpenAlex, the Commission's
 * digital-strategy feed, and outlets' own feeds: the default ones, empty until a test fills them,
 * and any under FEEDS_ORIGIN. A test publishes what each would return
 * (`newsSources.googleNews(...)`, `newsSources.outletFeed(url, ...)`), can make one fail (`down`,
 * `failSearches`, `failFeed`), and reads back every request made.
 * `test/setup-env.ts` resets it before each test.
 */

/** Where the fake outlet feeds live: `${FEEDS_ORIGIN}/lawfare.xml` and so on. */
export const FEEDS_ORIGIN = "https://feeds.test";

/** An article a source returns; an empty `date` leaves it undated. */
export type FakeArticle = { title: string; url: string; outlet: string; date: string; summary?: string };
type Failure = "http" | "network" | "hang" | "page";

const xml = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

class FakeNewsSources {
  readonly requests: { source: SourceId; url: URL; userAgent: string | null }[] = [];
  private published: Record<SourceId, { article: FakeArticle; when?: string }[]> = { google_news: [], outlet_feeds: [], openalex: [], eu_digital: [] };
  private feeds = new Map<string, { format: "rss" | "atom"; articles: FakeArticle[] }>();
  private failures = new Map<SourceId, Failure>();
  private failingFeeds = new Map<string, Failure>();
  private failingSearches: { source: SourceId; text: string; how: Failure; times: number }[] = [];

  reset(): void {
    this.requests.length = 0;
    this.published = { google_news: [], outlet_feeds: [], openalex: [], eu_digital: [] };
    this.feeds.clear();
    this.failures.clear();
    this.failingFeeds.clear();
    this.failingSearches = [];
  }

  /** Google News (or OpenAlex) fails searches whose query contains `text`, as `down` fails a whole source; the others work. */
  failSearches(text: string, source: "google_news" | "openalex" = "google_news", how: Failure = "http"): void {
    this.failingSearches.push({ source, text, how, times: Infinity });
  }

  /** Google News turns away the next search whose query contains `text`, and answers it when asked again. */
  failNextSearch(text: string): void {
    this.failingSearches.push({ source: "google_news", text, how: "http", times: 1 });
  }

  private failSearch(source: SourceId, query: string): Failure | undefined {
    const failing = this.failingSearches.find((f) => f.source === source && f.times > 0 && query.includes(f.text));
    if (failing) failing.times--;
    return failing?.how;
  }

  /** Google News returns `article` for searches whose query contains `when` (any search if left out). */
  googleNews(article: FakeArticle, when?: string): void {
    this.published.google_news.push({ article, when });
  }

  /**
   * The feed at `url` (a path: under FEEDS_ORIGIN) holds `articles`, with `summary` as each one's
   * description, as RSS unless asked for as Atom. A default feed with nothing published is empty;
   * any other address answers 404. Returns the feed's address.
   */
  outletFeed(url: string, articles: FakeArticle[], format: "rss" | "atom" = "rss"): string {
    const at = feedKey(url);
    this.feeds.set(at, { format, articles });
    return at;
  }

  /** The feed at `url` (a path: under FEEDS_ORIGIN) fails, as `down` fails a whole source; the others work. */
  failFeed(url: string, how: Failure = "http"): string {
    const at = feedKey(url);
    this.failingFeeds.set(at, how);
    return at;
  }

  /** A paper, with `summary` as its abstract and `outlet` as its journal. */
  openAlex(article: FakeArticle, when?: string): void {
    this.published.openalex.push({ article, when });
  }

  euDigital(article: FakeArticle): void {
    this.published.eu_digital.push({ article });
  }

  /** Every request to `source` fails: an error status, a refused connection, no answer at all, or a web page where a feed should be. */
  down(source: SourceId, how: Failure = "http"): void {
    this.failures.set(source, how);
  }

  to(source: SourceId): URL[] {
    return this.requests.filter((r) => r.source === source).map((r) => r.url);
  }

  private matching(source: SourceId, query: string) {
    return this.published[source].filter((p) => !p.when || query.includes(p.when)).map((p) => p.article);
  }

  async handle(source: SourceId, request: Request): Promise<Response> {
    const url = new URL(request.url);
    this.requests.push({ source, url, userAgent: request.headers.get("user-agent") });
    const query = url.searchParams.get(source === "openalex" ? "search" : "q") ?? "";
    const failure =
      this.failures.get(source) ??
      (source === "outlet_feeds" ? this.failingFeeds.get(feedKey(url.href)) : this.failSearch(source, query));
    if (failure === "network") throw new TypeError("fetch failed");
    if (failure === "hang") {
      return new Promise((_, reject) =>
        request.signal.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError"))),
      );
    }
    if (failure === "http") return new Response("Service Unavailable", { status: 503 });
    if (failure === "page") return new Response("<html><body>Please solve this puzzle to continue</body></html>", { headers: { "Content-Type": "text/html" } });
    switch (source) {
      case "outlet_feeds": {
        const feed = this.feeds.get(feedKey(url.href)) ?? (DEFAULT_FEEDS.has(feedKey(url.href)) ? { format: "rss" as const, articles: [] } : null);
        if (!feed) return new Response("Not Found", { status: 404 });
        return feed.format === "atom" ? atom(feed.articles) : rss(feed.articles, "outlet");
      }
      case "google_news":
        return rss(this.matching(source, query), "google");
      case "eu_digital":
        return rss(this.published.eu_digital.map((p) => p.article), "commission");
      case "openalex":
        return Response.json({
          results: this.matching(source, query).map((a, i) => ({
            id: `https://openalex.org/W${i}`,
            doi: a.url,
            display_name: a.title,
            publication_date: a.date.slice(0, 10),
            abstract_inverted_index: a.summary ? Object.fromEntries(a.summary.split(" ").map((w, p) => [w, [p]])) : null,
            primary_location: { landing_page_url: a.url, source: { display_name: a.outlet } },
          })),
        });
    }
  }
}

/**
 * An RSS feed as each source writes it: Google News appends " - Outlet" to titles and names the
 * outlet in <source>; the Commission's description repeats the title and a date before the
 * summary; an outlet's own feed has just the summary.
 */
function rss(articles: FakeArticle[], style: "google" | "commission" | "outlet"): Response {
  const description = (a: FakeArticle) =>
    style === "google"
      ? `<a href="${a.url}">${a.title}</a>&nbsp;<font>${a.outlet}</font>`
      : style === "commission"
        ? `<span>${a.title}</span> <time>Mon, 11/23/2026 - 09:00</time> <p>${a.summary ?? ""}</p>`
        : `<p>${a.summary ?? ""}</p>`;
  const items = articles
    .map(
      (a) => `<item><title>${xml(style === "google" ? `${a.title} - ${a.outlet}` : a.title)}</title><link>${xml(a.url)}</link>${a.date && `<pubDate>${new Date(a.date).toUTCString()}</pubDate>`}` +
        `<description>${xml(description(a))}</description>` +
        (style === "google" ? `<source url="https://${a.outlet.toLowerCase().replace(/\s+/g, "")}.example">${xml(a.outlet)}</source>` : "") +
        `</item>`,
    )
    .join("");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Feed</title>${items}</channel></rss>`, {
    headers: { "Content-Type": "application/rss+xml" },
  });
}

const feedKey = (url: string) => {
  const { origin, pathname } = new URL(url, FEEDS_ORIGIN);
  return origin + pathname;
};

const DEFAULT_FEEDS = new Set(DEFAULT_SETTINGS.feeds.map((f) => feedKey(f.url)));

/** An Atom feed, each entry with an alternate link, a published date and a summary. */
function atom(articles: FakeArticle[]): Response {
  const entries = articles
    .map(
      (a) =>
        `<entry><title type="html">${xml(a.title)}</title><link rel="replies" href="${xml(a.url)}#comments"/><link rel="alternate" href="${xml(a.url)}"/>` +
        `<id>${xml(a.url)}</id><published>${new Date(a.date).toISOString()}</published><updated>${new Date(a.date).toISOString()}</updated>` +
        `<summary type="html">${xml(`<p>${a.summary ?? ""}</p>`)}</summary></entry>`,
    )
    .join("");
  return new Response(`<?xml version="1.0" encoding="utf-8"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Feed</title>${entries}</feed>`, {
    headers: { "Content-Type": "application/atom+xml" },
  });
}

export const newsSources = new FakeNewsSources();
route(GOOGLE_NEWS_URL, (request) => newsSources.handle("google_news", request));
routeOrigin(FEEDS_ORIGIN, (request) => newsSources.handle("outlet_feeds", request));
for (const feed of DEFAULT_SETTINGS.feeds) route(feed.url, (request) => newsSources.handle("outlet_feeds", request));
route(OPENALEX_URL, (request) => newsSources.handle("openalex", request));
route(EU_DIGITAL_URL, (request) => newsSources.handle("eu_digital", request));
