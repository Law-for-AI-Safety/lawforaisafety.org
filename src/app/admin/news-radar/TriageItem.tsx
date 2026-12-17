"use client";

import { useId, useOptimistic, useState, useTransition } from "react";
import type { ItemState } from "@/lib/news-radar-store";
import { triageItem } from "./actions";
import { useStoryMoved } from "./TriageTabs";

/** Who last triaged an item and when: a name where the admin pages know one, else the email. */
export type Triaged = { by: string; at: Date };

type Shown = { state: ItemState; triaged: Triaged | null };

const DONE_LABEL: Record<Exclude<ItemState, "new">, string> = { useful: "Marked useful", dismissed: "Dismissed" };

const shortDay = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** "Dismissed by Sam · 3 Dec", or null for an item that is new. */
function triagedLine({ state, triaged }: Shown): string | null {
  if (state === "new") return null;
  return triaged ? `${DONE_LABEL[state]} by ${triaged.by} · ${shortDay(triaged.at)}` : DONE_LABEL[state];
}

/**
 * The style that shows everything without JavaScript, when the details cannot be opened: the
 * page puts it in a <noscript>, and the item marks what it hides with these attributes.
 */
export const NO_SCRIPT_STYLE =
  "[data-radar-more]{display:flex!important}" +
  "[data-radar-clamp]{display:block!important;-webkit-line-clamp:unset!important;overflow:visible!important}" +
  "[data-radar-toggle]{display:none!important}";

/**
 * One story on the items page, with its triage buttons, which also triage the other outlets'
 * copies of it (`copyIds`). A click shows at once and is saved in the background; if saving
 * fails, the item goes back to how it was and says why. In a tab for one state (`tab`), an item
 * triaged out of it stays where it was as a single line with Undo until the page is next loaded,
 * so nothing moves under the pointer.
 *
 * Under the title, `meta` is always shown, then the summary cut to two lines; the details
 * (`children`) and the rest of the summary show when the item is opened, below the buttons, so
 * opening one never moves its buttons. `me` is who is triaging here, for the line saying who did.
 * Items go into the subscriber newsletter from its composer ("Insert from News radar").
 */
export default function TriageItem({
  itemId,
  copyIds = [],
  state,
  triaged,
  me,
  tab,
  title,
  href,
  summary,
  meta,
  children,
}: {
  itemId: string;
  copyIds?: string[];
  state: ItemState;
  triaged: Triaged | null;
  me: string;
  tab: ItemState | null;
  title: string;
  href: string | null;
  summary: string | null;
  meta?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const moved = useStoryMoved();
  const [saved, setSaved] = useState<Shown>({ state, triaged });
  // Read again from the server (the page refreshes while a run is going): take what it says.
  const fromServer = `${state} ${triaged?.by} ${triaged?.at.getTime()}`;
  const [read, setRead] = useState(fromServer);
  if (fromServer !== read) {
    setRead(fromServer);
    setSaved({ state, triaged });
  }
  const [shown, show] = useOptimistic(saved);
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const detailsId = useId();

  const triage = (next: ItemState) =>
    startTransition(async () => {
      const after: Shown = { state: next, triaged: next === "new" ? null : { by: me, at: new Date() } };
      show(after);
      let result: Awaited<ReturnType<typeof triageItem>>;
      try {
        result = await triageItem(itemId, next, copyIds);
      } catch {
        result = { ok: false, message: "That was not saved: check your connection and try again." };
      }
      startTransition(() => {
        if (result.ok) {
          setProblem(null);
          setSaved(after);
          moved(saved.state, next);
        } else setProblem(result.message);
      });
    });

  const alert = problem && (
    <p role="alert" className="text-sm text-brand-red">
      {problem}
    </p>
  );
  const done = triagedLine(shown);

  if (tab && shown.state !== tab) {
    return (
      <li className="flex flex-col gap-1 border-t border-brand-black/10 py-2 text-sm text-brand-black/60">
        <p>
          {done ?? "Back to triage"} · {title} ·{" "}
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
      aria-pressed={shown.state === target}
      disabled={pending}
      onClick={() => triage(shown.state === target ? "new" : target)}
      className={`${button} ${shown.state === target ? on : off}`}
    >
      {label}
    </button>
  );
  return (
    <li className="grid gap-x-6 gap-y-2 border-t border-brand-black/10 py-4 sm:grid-cols-[minmax(0,1fr)_auto]">
      {/* A click anywhere on the heading opens the item, except on its links and buttons. */}
      <div
        className="flex cursor-pointer flex-col gap-1"
        onClick={(e) => {
          if (!(e.target as Element).closest("a, button")) setOpen((o) => !o);
        }}
      >
        <div className="flex items-start justify-between gap-2">
          {href ? (
            <a href={href} target="_blank" rel="noopener noreferrer" className="text-lg text-brand-black underline">
              {title}
            </a>
          ) : (
            <span className="text-lg text-brand-black">{title}</span>
          )}
          <button
            type="button"
            data-radar-toggle
            aria-expanded={open}
            aria-controls={detailsId}
            onClick={() => setOpen((o) => !o)}
            className="flex shrink-0 items-center gap-1 rounded-sm px-1 text-sm text-brand-black/60 hover:text-brand-black"
          >
            Details
            <span aria-hidden="true" className={`inline-block transition-transform ${open ? "rotate-180" : ""}`}>
              ▾
            </span>
          </button>
        </div>
        {meta}
        {done && <span className="text-sm text-brand-navy">{done}</span>}
      </div>
      <div className="flex flex-wrap items-start gap-2 sm:col-start-2 sm:row-span-2 sm:row-start-1">
        {toggle("useful", "Useful", "border-brand-navy bg-brand-navy text-brand-white", "border-brand-navy text-brand-navy")}
        {toggle("dismissed", "Dismiss", "border-brand-black/60 bg-brand-black/60 text-brand-white", "border-brand-black/30 text-brand-black/80")}
      </div>
      <div id={detailsId} className="flex flex-col gap-1 sm:col-start-1">
        {summary && (
          <p data-radar-clamp className={`text-brand-black/80 ${open ? "" : "line-clamp-2"}`}>
            {summary}
          </p>
        )}
        <div data-radar-more className={`flex-col gap-1 ${open ? "flex" : "hidden"}`}>
          {children}
        </div>
        {alert}
      </div>
    </li>
  );
}
