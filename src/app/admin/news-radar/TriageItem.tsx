"use client";

import { useOptimistic, useState, useTransition } from "react";
import type { ItemState } from "@/lib/news-radar-store";
import { triageItem } from "./actions";
import { useStoryMoved } from "./TriageTabs";

const STATE_LABEL: Record<ItemState, string> = { new: "New", useful: "Useful", dismissed: "Dismissed" };

const STATE_TONE: Record<ItemState, string> = {
  new: "border-brand-navy text-brand-navy",
  useful: "border-brand-navy bg-brand-navy text-brand-white",
  dismissed: "border-brand-black/30 text-brand-black/60",
};

/** What the line left in a tab's place says an item became. */
const MOVED_LABEL: Record<ItemState, string> = { new: "Back to triage", useful: "Marked useful", dismissed: "Dismissed" };

/**
 * One story on the items page, with its triage buttons, which also triage the other outlets'
 * copies of it (`copyIds`). A click shows at once and is saved in the background; if saving
 * fails, the item goes back to how it was and says why. In a tab for one state (`tab`), an item
 * triaged out of it stays where it was as a single line with Undo until the page is next loaded,
 * so nothing moves under the pointer. `children` are the story's details, below its title.
 * Items go into the subscriber newsletter from its composer ("Insert from News radar").
 */
export default function TriageItem({
  itemId,
  copyIds = [],
  state,
  tab,
  title,
  href,
  children,
}: {
  itemId: string;
  copyIds?: string[];
  state: ItemState;
  tab: ItemState | null;
  title: string;
  href: string | null;
  children?: React.ReactNode;
}) {
  const moved = useStoryMoved();
  const [saved, setSaved] = useState(state);
  // Read again from the server (the page refreshes while a run is going): take its state.
  const [read, setRead] = useState(state);
  if (state !== read) {
    setRead(state);
    setSaved(state);
  }
  const [shown, show] = useOptimistic(saved);
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);

  const triage = (next: ItemState) =>
    startTransition(async () => {
      show(next);
      let result: Awaited<ReturnType<typeof triageItem>>;
      try {
        result = await triageItem(itemId, next, copyIds);
      } catch {
        result = { ok: false, message: "That was not saved: check your connection and try again." };
      }
      startTransition(() => {
        if (result.ok) {
          setProblem(null);
          setSaved(next);
          moved(saved, next);
        } else setProblem(result.message);
      });
    });

  const alert = problem && (
    <p role="alert" className="text-sm text-brand-red">
      {problem}
    </p>
  );

  if (tab && shown !== tab) {
    return (
      <li className="flex flex-col gap-1 border-t border-brand-black/10 py-2 text-sm text-brand-black/60">
        <p>
          {MOVED_LABEL[shown]} · {title} ·{" "}
          <button type="button" disabled={pending} onClick={() => triage(tab)} className="text-brand-navy underline disabled:opacity-60">
            Undo
          </button>
        </p>
        {alert}
      </li>
    );
  }

  const button = "rounded-sm border px-3 py-1 text-sm disabled:opacity-60";
  const toggle = (target: Exclude<ItemState, "new">, label: string, on: string, off: string) => (
    <button
      type="button"
      aria-pressed={shown === target}
      disabled={pending}
      onClick={() => triage(shown === target ? "new" : target)}
      className={`${button} ${shown === target ? on : off}`}
    >
      {label}
    </button>
  );
  return (
    <li className="flex flex-col gap-1 border-t border-brand-black/10 py-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        {href ? (
          <a href={href} target="_blank" rel="noopener noreferrer" className="text-lg text-brand-black underline">
            {title}
          </a>
        ) : (
          <span className="text-lg text-brand-black">{title}</span>
        )}
        <span className={`rounded-sm border px-2 text-sm ${STATE_TONE[shown]}`}>{STATE_LABEL[shown]}</span>
      </div>
      {children}
      <div className="mt-1 flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {toggle("useful", "Useful", "border-brand-navy bg-brand-navy text-brand-white", "border-brand-navy text-brand-navy")}
          {toggle("dismissed", "Dismiss", "border-brand-black/60 bg-brand-black/60 text-brand-white", "border-brand-black/30 text-brand-black/80")}
        </div>
        {alert}
      </div>
    </li>
  );
}
