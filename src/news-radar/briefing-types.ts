/**
 * The AI Summary as stored on its run (news_radar_runs.ai_summary) and shown in the weekly
 * email and on the admin page. Every link is the address of one of the items the summary was
 * made from: the model names items by number and the code fills in the address (briefing.ts).
 */

export const LIKELIHOODS = ["almost certain", "very likely", "likely", "roughly even chance", "unlikely", "very unlikely"] as const;
export const CONFIDENCES = ["high", "moderate", "low"] as const;

export type BriefingLink = { url: string; title: string; outlet: string };

export type BriefingEntry = {
  headline: string;
  happened: string;
  why: string;
  outlook: { text: string; likelihood: (typeof LIKELIHOODS)[number]; confidence: (typeof CONFIDENCES)[number] } | null;
  /** Follows a story from an earlier week. */
  update: boolean;
  link: BriefingLink;
};

export type BriefingWatch = { date: string; what: string; link: BriefingLink };

export type StoredBriefing = {
  /** False when fewer than two items were worth briefing: `bottomLine` then says so, and there are no entries. */
  enough: boolean;
  bottomLine: string;
  entries: BriefingEntry[];
  watch: BriefingWatch[];
  /** How many items it was made from. */
  itemCount: number;
  /** The model that wrote it (a refusal fallback may have handed it to another). */
  model: string;
  usage: { inputTokens: number; outputTokens: number; costUsd: number };
};
