import type { ItemState } from "@/lib/news-radar-store";

/** The items page's tabs, for the page itself and for TriageTabs. */

export type Tab = ItemState | "all";

export const TABS: { value: Tab; label: string }[] = [
  { value: "new", label: "To triage" },
  { value: "useful", label: "Useful" },
  { value: "dismissed", label: "Dismissed" },
  { value: "all", label: "All" },
];

/** The tab shown when the address names none. */
export const DEFAULT_TAB: Tab = "new";

/** The page's address for `tab` under the topic and source filters. */
export function tabHref(tab: Tab, filter: { topic?: string; source?: string }): string {
  const params = new URLSearchParams();
  if (filter.topic) params.set("topic", filter.topic);
  if (filter.source) params.set("source", filter.source);
  if (tab !== DEFAULT_TAB) params.set("state", tab);
  const query = params.toString();
  return query ? `/admin/news-radar?${query}` : "/admin/news-radar";
}
