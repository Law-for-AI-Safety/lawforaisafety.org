/**
 * The News radar's shared shapes. A source adapter turns one outside service's results into
 * `Candidate`s; a scorer decides which candidates are relevant to which topics; the run
 * (run.ts) stores the relevant ones and records a `SourceOutcome` per source.
 */

/** A topic the radar watches, edited at /admin/news-radar/settings. */
export type Topic = {
  /** Stable id, kept when the topic is renamed, so items keep their topic. */
  id: string;
  name: string;
  /** Search terms sent to the sources. A term with a space is searched as a phrase. */
  queries: string[];
  /** A candidate matches the topic only if its title or summary holds one of these. */
  include: string[];
  /** When not empty, a candidate must also hold one of these (say, a word for AI). */
  require: string[];
  /** A candidate holding any of these never matches the topic. */
  exclude: string[];
};

/** An outlet's own RSS or Atom feed, read whole every run; the scorer picks what matters. */
export type Feed = {
  /** The outlet, as shown on items and matched against the trusted outlets. */
  name: string;
  url: string;
};

export type NewsRadarSettings = {
  topics: Topic[];
  feeds: Feed[];
  /** Outlet names or domains ranked higher (see score.ts). */
  trustedOutlets: string[];
  /** The team group the weekly summary goes to; null until a technical admin sets it. */
  recipient: string | null;
};

export type SourceId = "google_news" | "outlet_feeds" | "openalex" | "eu_digital";

/** Sources the radar no longer asks; runs and items from when it did still name them. */
export type RetiredSourceId = "gdelt";

/** What an item is: reporting, a journal article or preprint, or a court's own document. */
export type ItemKind = "news" | "paper" | "case_law";

/** One article or paper as a source reported it, before scoring. */
export type Candidate = {
  url: string;
  title: string;
  outlet: string;
  snippet: string;
  publishedAt: Date | null;
  kind: ItemKind;
  source: SourceId;
};

/** What a source adapter is given: everything it needs from outside, so tests can stand in. */
export type SourceContext = {
  topics: Topic[];
  feeds: Feed[];
  now: Date;
  /** How far back to look. */
  days: number;
  /** Aborts every request once the source has used its share of the run's time. */
  signal: AbortSignal;
  /** Waits between requests to a service that limits their rate. */
  sleep: (ms: number) => Promise<void>;
  /** Records a problem that cost part of the source's results, for the admin page. */
  report: (problem: string) => void;
};

export type SourceAdapter = {
  id: SourceId;
  label: string;
  fetch: (context: SourceContext) => Promise<Candidate[]>;
};

export type SourceOutcome =
  | { source: SourceId | RetiredSourceId; ok: true; found: number; relevant: number; problems?: string[] }
  | { source: SourceId | RetiredSourceId; ok: false; error: string };
