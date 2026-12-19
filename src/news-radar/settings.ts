import { z } from "zod";
import type { Feed, NewsRadarSettings, Topic } from "./types";

/**
 * Checks on the settings form (/admin/news-radar/settings), run by the server action whatever
 * the browser sent. Lists arrive one entry per line; blank lines and spaces around entries go.
 */

export const LIMITS = { topics: 20, terms: 40, termLength: 120, nameLength: 120, outlets: 100, feeds: 40, urlLength: 500 };

const term = z.string().trim().max(LIMITS.termLength, `Keep each entry under ${LIMITS.termLength} characters.`);
const list = (max: number) =>
  z
    .array(term)
    .transform((entries) => [...new Set(entries.filter((t) => t !== ""))])
    .refine((entries) => entries.length <= max, `Keep each list to ${max} entries.`);
const terms = list(LIMITS.terms);

const topic = z.object({
  id: z.string().trim().max(80).regex(/^[a-z0-9-]*$/),
  name: z.string().trim().min(1, "Give each topic a name.").max(LIMITS.nameLength, `Keep topic names under ${LIMITS.nameLength} characters.`),
  queries: terms.refine((list) => list.length > 0, "Give each topic at least one search term."),
  include: terms.refine((list) => list.length > 0, "Give each topic at least one include keyword."),
  require: terms,
  exclude: terms,
});

const recipient = z
  .string()
  .nullable()
  .transform((v) => (v?.trim() ? v.trim().toLowerCase() : null))
  .refine((v) => v === null || z.email().safeParse(v).success, "The recipient must be an email address.");

/**
 * Whether a feed's host is a public domain name: not localhost or an internal name, and not an IP
 * address, so the radar is never pointed at its own network.
 */
function isPublicHost(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, "");
  if (name.startsWith("[") || /^[\d.]+$/.test(name) || /^0x/i.test(name)) return false;
  if (!name.includes(".") || name === "localhost" || /\.(localhost|local|internal|home|lan)$/.test(name)) return false;
  return true;
}

/**
 * A feed line as the form sends it: the outlet's name, then the feed's address, which is the last
 * thing on the line ("Lawfare https://www.lawfaremedia.org/feeds/...").
 */
export function parseFeedLine(line: string): Feed | string | null {
  const text = line.trim();
  if (!text) return null;
  const at = text.search(/\S+$/);
  const name = text.slice(0, at).trim();
  const url = text.slice(at);
  if (!/^https:\/\//i.test(url) || !URL.canParse(url)) return `Put each feed's address, starting https://, at the end of its line: ${text.slice(0, 80)}`;
  if (!isPublicHost(new URL(url).hostname)) return `Give each feed's address by the outlet's domain name: ${url.slice(0, 80)}`;
  if (!name) return `Give each feed the outlet's name before its address: ${url.slice(0, 80)}`;
  if (name.length > LIMITS.nameLength) return `Keep each outlet's name under ${LIMITS.nameLength} characters.`;
  if (url.length > LIMITS.urlLength) return `Keep each feed's address under ${LIMITS.urlLength} characters.`;
  return { name, url };
}

/** A feed as the form shows it, one per line. */
export const feedLine = (feed: Feed) => `${feed.name} ${feed.url}`;

/** Feeds as lines from the form, or as `{ name, url }`, as stored, checked alike. */
const feeds = z
  .array(z.union([z.string(), z.object({ name: z.string(), url: z.string() })]))
  .transform((entries, ctx) => {
    const parsed: Feed[] = [];
    for (const entry of entries) {
      const feed = parseFeedLine(typeof entry === "string" ? entry : feedLine(entry));
      if (typeof feed === "string") ctx.addIssue({ code: "custom", message: feed });
      else if (feed && !parsed.some((f) => f.url === feed.url)) parsed.push(feed);
    }
    return parsed;
  })
  .refine((list) => list.length <= LIMITS.feeds, `Keep to ${LIMITS.feeds} feeds.`);

const schema = z.object({
  topics: z.array(topic).min(1, "Keep at least one topic.").max(LIMITS.topics, `Keep to ${LIMITS.topics} topics.`),
  feeds,
  trustedOutlets: list(LIMITS.outlets),
  recipient,
});

export type SettingsInput = z.input<typeof schema>;

/** A topic's id from its name, for a topic added on the form. */
export function topicId(name: string, taken: Set<string>): string {
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "topic";
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

/** The settings to save, or what is wrong with them. Topics without an id get one. */
export function parseSettings(input: unknown): { ok: true; settings: NewsRadarSettings } | { ok: false; problem: string } {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, problem: parsed.error.issues[0].message };
  const taken = new Set(parsed.data.topics.map((t) => t.id).filter(Boolean));
  if (taken.size !== parsed.data.topics.filter((t) => t.id).length) return { ok: false, problem: "Two topics have the same id." };
  const topics: Topic[] = parsed.data.topics.map((t) => {
    if (t.id) return t;
    const id = topicId(t.name, taken);
    taken.add(id);
    return { ...t, id };
  });
  return { ok: true, settings: { topics, feeds: parsed.data.feeds, trustedOutlets: parsed.data.trustedOutlets, recipient: parsed.data.recipient } };
}
