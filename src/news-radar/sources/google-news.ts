import { cleanTitle, hostOf } from "../normalise";
import { parseRss } from "../rss";
import type { Candidate, SourceAdapter, Topic } from "../types";
import { daysAgo, getText } from "./http";

export const GOOGLE_NEWS_URL = "https://news.google.com/rss/search";

/** Pause between searches, to stay well clear of Google's limits while a run's searches fit in the source's time. */
export const GOOGLE_NEWS_GAP_MS = 600;

/** Time one search has, so that one Google never answers does not use up the others' time. */
export const GOOGLE_NEWS_SEARCH_MS = 10_000;

/** Failures in a row that mean Google is refusing everything, so asking on would only add to that. */
export const GOOGLE_NEWS_GIVE_UP = 5;

/**
 * The topics' queries, each once however many topics share it. Topics take turns, so when time
 * runs out it costs each topic its last queries rather than the last topics all of theirs.
 */
function searches(topics: Topic[]): string[] {
  const lists = topics.map((topic) => topic.queries.map((q) => q.trim()).filter(Boolean));
  const longest = Math.max(0, ...lists.map((list) => list.length));
  return [...new Set(Array.from({ length: longest }, (_, turn) => lists.flatMap((list) => list.slice(turn, turn + 1))).flat())];
}

/** What one search returns from the last `days` days. */
async function search(query: string, now: Date, days: number, signal: AbortSignal): Promise<Candidate[]> {
  const params = new URLSearchParams({ q: `${query} when:${days}d`, hl: "en-GB", gl: "GB", ceid: "GB:en" });
  const limit = AbortSignal.timeout(GOOGLE_NEWS_SEARCH_MS);
  const { status, text } = await getText(`${GOOGLE_NEWS_URL}?${params}`, AbortSignal.any([signal, limit]), "application/rss+xml").catch((err) => {
    throw limit.aborted && !signal.aborted ? new Error("Google News did not answer in time") : err;
  });
  // Only the status: Google's refusals are whole web pages.
  if (status !== 200) throw new Error(`Google News answered HTTP ${status}`);
  const since = daysAgo(now, days);
  return parseRss(text)
    // Google does not always honour `when:`. An undated item is kept, as from the outlets' feeds:
    // nothing says it is old, and the search did ask for this week's.
    .filter((item) => !item.pubDate || item.pubDate >= since)
    .map((item) => {
      const outlet = item.source || hostOf(item.sourceUrl) || hostOf(item.link);
      return {
        url: item.link,
        title: cleanTitle(item.title, outlet),
        outlet,
        // The description is only the title and outlet again, so it adds nothing to score on.
        snippet: "",
        publishedAt: item.pubDate,
        kind: "news",
        source: "google_news",
      };
    });
}

/**
 * One search per query, one at a time: Google does not reliably read queries joined with brackets
 * and OR, and can drop the time limit from them. An article several searches find counts once.
 * Google turns away the odd search in a run of them, so one that fails is tried once more after
 * the rest, unless several fail in a row, which ends the run of searches. A search never answered, or that the source's time runs out before, loses only its
 * own results, and the admin page says how many did; the source fails only when none is answered.
 */
export const googleNews: SourceAdapter = {
  id: "google_news",
  label: "Google News",
  async fetch({ topics, now, days, signal, sleep, report }) {
    const queries = searches(topics);
    const queue = queries.map((query) => ({ query, again: false }));
    const found = new Map<string, Candidate>();
    let answered = 0;
    let failedInARow = 0;
    let problem: Error | null = null;
    // Failed searches join the end of the queue as it is worked through.
    for (const [i, { query, again }] of queue.entries()) {
      if (failedInARow === GOOGLE_NEWS_GIVE_UP) break;
      if (i > 0) await sleep(GOOGLE_NEWS_GAP_MS);
      try {
        signal.throwIfAborted();
        for (const item of await search(query, now, days, signal)) if (!found.has(item.url)) found.set(item.url, item);
        answered++;
        failedInARow = 0;
      } catch (err) {
        problem = err as Error;
        if (signal.aborted) break;
        failedInARow++;
        console.error(`[news-radar] Google News search for ${query} failed${again ? " again" : ""}`, err);
        if (!again) queue.push({ query, again: true });
      }
    }
    if (problem && answered === 0) throw problem;
    const missed = queries.length - answered;
    if (problem && missed > 0) report(`${missed} of ${queries.length} searches not answered: ${signal.aborted ? "out of time" : problem.message}`);
    return [...found.values()];
  },
};
