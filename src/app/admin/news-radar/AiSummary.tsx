import { AI_SUMMARY_LABEL } from "@/news-radar/briefing-email";
import type { BriefingLink, StoredBriefing } from "@/news-radar/briefing-types";
import { formatDay } from "@/news-radar/view";

function Source({ link }: { link: BriefingLink }) {
  return (
    <a href={link.url} target="_blank" rel="noopener noreferrer" className="underline">
      {link.outlet || link.title}
    </a>
  );
}

/** The latest weekly email's AI Summary, as it was sent (src/news-radar/briefing-email.ts). */
export default function AiSummary({ briefing, sentAt }: { briefing: StoredBriefing; sentAt: Date }) {
  return (
    <section aria-label={AI_SUMMARY_LABEL} className="flex flex-col gap-2 rounded-sm border border-brand-black/15 p-4">
      <h2 className="text-xl text-brand-black">{AI_SUMMARY_LABEL}</h2>
      <p className="text-sm text-brand-black/70">
        From the weekly email of {formatDay(sentAt)}: drafted by AI (Claude), without review, from the items in that email and
        any older ones the team marked Useful.
      </p>
      <p className="text-brand-black">
        <strong>Bottom line.</strong> {briefing.bottomLine}
      </p>
      {briefing.entries.length > 0 && (
        <ol className="flex flex-col gap-3">
          {briefing.entries.map((e, i) => (
            <li key={i} className="flex flex-col text-brand-black">
              <strong>
                {i + 1}. {e.update ? "Update: " : ""}
                {e.headline}
              </strong>
              <span>
                {e.happened} (<Source link={e.link} />)
              </span>
              <span>{e.why}</span>
              {e.outlook && (
                <span>
                  <em>Outlook:</em> {e.outlook.text} ({e.outlook.likelihood}; {e.outlook.confidence} confidence)
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
      {briefing.watch.length > 0 && (
        <>
          <h3 className="font-bold text-brand-black">What to watch</h3>
          <ul className="list-disc pl-5 text-brand-black">
            {briefing.watch.map((w, i) => (
              <li key={i}>
                {w.date}: {w.what} (<Source link={w.link} />)
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="text-sm text-brand-black/70">Check the sources before relying on it.</p>
    </section>
  );
}
