import { cleanTitle } from "../normalise";
import { isFeed, parseFeed } from "../rss";
import type { Candidate, Feed, ItemKind, SourceAdapter } from "../types";
import { daysAgo, getText, snippet } from "./http";

/**
 * A EUR-Lex document's CELEX number, at the start of its title in EUR-Lex feeds
 * ("CELEX:62025CJ0357: Judgment of the Court ..."); sector 6 is case law.
 */
const CELEX = /^CELEX:(\w+):\s*/;

/** A title without EUR-Lex's CELEX prefix and the # it puts between the parts of a case's title. */
export const tidyTitle = (title: string) => (CELEX.test(title) ? title.replace(CELEX, "").replace(/\s*#+\s*/g, " ") : title);

const kindOf = (title: string): ItemKind => (CELEX.exec(title)?.[1].startsWith("6") ? "case_law" : "news");

/** What one feed holds from the last `since`, its items named after the outlet. */
async function read(feed: Feed, since: Date, signal: AbortSignal): Promise<Candidate[]> {
  const { status, text } = await getText(feed.url, signal, "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8");
  // Only the status: what an address answers is never shown, whatever the feed list points at.
  if (status !== 200) throw new Error(`${feed.name} answered HTTP ${status}`);
  if (!isFeed(text)) throw new Error(`${feed.name} did not answer with a feed`);
  return parseFeed(text)
    .filter((item) => !item.pubDate || item.pubDate >= since)
    .map((item) => ({
      url: URL.canParse(item.link, feed.url) ? new URL(item.link, feed.url).href : item.link,
      title: cleanTitle(tidyTitle(item.title), feed.name),
      outlet: feed.name,
      snippet: snippet(item.description),
      publishedAt: item.pubDate,
      kind: kindOf(item.title),
      source: "outlet_feeds" as const,
    }));
}

/**
 * The outlets' own feeds listed in the settings, all read at once, as each is a different site.
 * Each is read whole and the scorer keeps what matches a topic. A feed that fails loses only its
 * own items, and is named on the admin page; the source fails only when every feed does.
 */
export const outletFeeds: SourceAdapter = {
  id: "outlet_feeds",
  label: "Outlet feeds",
  async fetch({ feeds, now, days, signal, report }) {
    const since = daysAgo(now, days);
    const answers = await Promise.allSettled(feeds.map((feed) => read(feed, since, signal)));
    const problems: string[] = [];
    answers.forEach((answer, i) => {
      if (answer.status === "fulfilled") return;
      console.error(`[news-radar] The ${feeds[i].name} feed failed`, answer.reason);
      problems.push(problem(feeds[i].name, answer.reason));
    });
    if (feeds.length > 0 && problems.length === feeds.length) throw new Error(`every feed failed: ${problems.join("; ")}`);
    problems.forEach(report);
    return answers.flatMap((answer) => (answer.status === "fulfilled" ? answer.value : []));
  },
};

/** A failed feed in a line for the admin page, starting with the outlet's name. */
function problem(name: string, err: unknown): string {
  if (err instanceof Error && (err.name === "AbortError" || err.name === "TimeoutError")) return `${name} did not answer in time`;
  if (err instanceof TypeError && err.message === "fetch failed") return `${name} could not be reached`;
  const message = err instanceof Error ? err.message : String(err);
  return message.startsWith(name) ? message : `${name}: ${message}`;
}
