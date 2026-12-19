"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ItemState, StoryCounts } from "@/lib/news-radar-store";
import { TABS, tabHref, type Tab } from "./tabs";

/**
 * The items page's triage queue: a tab per state, and one for all, each with how many stories it
 * holds. The tabs are links, so they work without JavaScript and keep the topic and source
 * filters. Counts follow what is triaged on the page until it is next loaded.
 */

type Moved = (from: ItemState, to: ItemState) => void;
const CountsContext = createContext<{ counts: StoryCounts | null; moved: Moved }>({ counts: null, moved: () => {} });

/** Holds the counts, so an item triaged below moves its story from one tab's count to another's. */
export function TriageCounts({ initial, children }: { initial: StoryCounts; children: React.ReactNode }) {
  const [counts, setCounts] = useState(initial);
  // Counted again by the server (the page refreshes while a run is going): take its counts.
  const [counted, setCounted] = useState(initial);
  if (initial !== counted) {
    setCounted(initial);
    setCounts(initial);
  }
  const moved = useCallback<Moved>((from, to) => setCounts((c) => ({ ...c, [from]: c[from] - 1, [to]: c[to] + 1 })), []);
  const value = useMemo(() => ({ counts, moved }), [counts, moved]);
  return <CountsContext value={value}>{children}</CountsContext>;
}

/** Called once an item's story has moved from one state to another. */
export const useStoryMoved = (): Moved => useContext(CountsContext).moved;

export default function TriageTabs({ current, filter }: { current: Tab; filter: { topic?: string; source?: string } }) {
  const counts = useContext(CountsContext).counts;
  return (
    <nav aria-label="Triage" className="overflow-x-auto border-b border-brand-black/10">
      <ul className="flex sm:gap-1">
        {TABS.map((tab) => {
          const n = counts?.[tab.value];
          return (
            <li key={tab.value}>
              <Link
                href={tabHref(tab.value, filter)}
                aria-current={tab.value === current ? "page" : undefined}
                aria-label={n === undefined ? undefined : `${tab.label} (${n})`}
                className={`flex items-center gap-1.5 whitespace-nowrap border-b-2 px-2 py-2 text-sm sm:gap-2 sm:px-3 sm:text-base ${
                  tab.value === current
                    ? "border-brand-navy font-medium text-brand-black"
                    : "border-transparent text-brand-black/70 hover:border-brand-black/20 hover:text-brand-black"
                }`}
              >
                {tab.label}
                {n !== undefined && (
                  <span aria-hidden="true" className="min-w-6 rounded-full bg-brand-black/10 px-2 text-center text-sm lining-nums tabular-nums text-brand-black/80">
                    {n}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
