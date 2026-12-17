import type { RetiredSourceId, SourceAdapter, SourceId } from "../types";
import { euDigital } from "./eu-digital";
import { googleNews } from "./google-news";
import { openAlex } from "./openalex";
import { outletFeeds } from "./outlet-feeds";

/** Every source the radar asks, in the order the admin page lists them. A new one is one line here. */
export const SOURCES: SourceAdapter[] = [googleNews, outletFeeds, openAlex, euDigital];

const RETIRED_LABELS: Record<RetiredSourceId, string> = { gdelt: "GDELT" };

/** Each source's name, by the id stored on items and runs, retired sources included. */
export const SOURCE_LABELS = { ...Object.fromEntries(SOURCES.map((s) => [s.id, s.label])), ...RETIRED_LABELS } as Record<SourceId | RetiredSourceId, string>;
