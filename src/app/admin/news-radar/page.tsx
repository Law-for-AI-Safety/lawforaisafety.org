import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { isProductionDeploy } from "@/lib/deploy-context";
import { getAdminSession, isTechAdminEmail } from "@/lib/session";
import { countStories, getNewsRadarSettings, latestBriefingRun, latestRuns, listItems } from "@/lib/news-radar-store";
import { listPeople } from "@/lib/admin-people";
import { listNewsletters } from "@/lib/newsletter-store";
import { safeHref } from "@/news-radar/digest";
import { entryHref, linkedHrefs } from "@/news-radar/newsletter";
import { SOURCE_LABELS } from "@/news-radar/sources";
import { matchedKeywords } from "@/news-radar/tuning";
import type { ItemKind, RetiredSourceId, SourceId } from "@/news-radar/types";
import { formatDay, groupByWeek, isSeenBefore, runSummary } from "@/news-radar/view";
import AiSummary from "./AiSummary";
import RunNowButton from "./RunNowButton";
import { NO_SCRIPT_STYLE } from "./no-script";
import TriageItem from "./TriageItem";
import { DEFAULT_TAB, TABS, type Tab } from "./tabs";
import TriageTabs, { TriageCounts } from "./TriageTabs";

/** What an item is, said next to its outlet when it is not reporting. */
const KIND_LABELS: Record<ItemKind, string | null> = { news: null, paper: "Journal article or preprint", case_law: "Court document" };

export const metadata: Metadata = {
  title: "LAIS - News radar",
  robots: { index: false, follow: false },
};

type Search = { topic?: string; source?: string; state?: string };

/**
 * What the weekly run found, for triage: grouped by the week each item was first seen, with
 * the latest run's status above. The tabs by state, starting on what is still to triage, and
 * the topic and source filters are plain links and a plain form, so they work without
 * JavaScript and a filtered view can be linked to.
 */
export default async function NewsRadarPage({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  const search = await searchParams;
  const settings = await getNewsRadarSettings();
  const topicNames = new Map(settings.topics.map((t) => [t.id, t.name]));
  const filter = {
    topic: search.topic && topicNames.has(search.topic) ? search.topic : undefined,
    source: search.source && Object.hasOwn(SOURCE_LABELS, search.source) ? (search.source as SourceId | RetiredSourceId) : undefined,
  };
  const tab: Tab = TABS.find((t) => t.value === search.state)?.value ?? DEFAULT_TAB;
  const state = tab === "all" ? null : tab;
  const [items, counts, runs, newsletters, people, briefingRun] = await Promise.all([
    listItems({ ...filter, state: state ?? undefined }),
    countStories(filter),
    latestRuns(1),
    listNewsletters(),
    listPeople(),
    latestBriefingRun(),
  ]);
  // Who triaged an item, by the name the admin pages know them by where there is one.
  const names = new Map(people.map((p) => [p.email, p.name]));
  const nameOf = (email: string) => names.get(email.toLowerCase()) ?? email;
  // Which items the subscriber newsletter already links to: issues Brevo has (sent or scheduled)
  // first, then drafts. One partway through its hand-over to Brevo counts as neither yet.
  const inNewsletter = new Map<string, string>();
  for (const [state, label] of [
    ["submitted", "In a sent or scheduled subscriber newsletter"],
    ["draft", "In a subscriber newsletter draft"],
  ] as const) {
    for (const n of newsletters.filter((n) => n.state === state)) {
      for (const href of linkedHrefs(n.body)) if (!inNewsletter.has(href)) inNewsletter.set(href, label);
    }
  }
  const weeks = groupByWeek(items);
  const run = runs[0] ? runSummary(runs[0]) : null;
  const selectClass = "w-full max-w-full rounded-sm border border-brand-black/30 bg-brand-white px-2 py-1";

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-4 py-8">
      <div className="flex flex-col gap-2">
        <h1 className="font-sans text-3xl text-brand-black">News radar</h1>
        <p className="text-brand-black/70">
          News and journal articles about enforcing AI law, remedies for AI harms in the EU and AI litigation, found every
          Monday morning and emailed to the team in a short summary. Mark what is useful, dismiss the rest: a dismissed item
          stays dismissed when it turns up again.
        </p>
      </div>

      <section aria-label="Last run" className="flex flex-col gap-2 rounded-sm border border-brand-black/15 p-4">
        {run ? (
          <>
            <p className="text-brand-black">{run.running ? `${run.when}. This updates when it finishes.` : `Last run ${run.when}: ${run.counts}.`}</p>
            {run.sources.length > 0 && <p className="text-sm text-brand-black/70">{run.sources.join(" · ")}</p>}
            {run.failures.map((f) => (
              <p key={f} role="status" className="text-sm text-brand-red">
                {f}
              </p>
            ))}
            {run.email && <p className="text-sm text-brand-black/70">Email: {run.email}</p>}
            {run.aiSummary && <p className="text-sm text-brand-black/70">AI Summary: {run.aiSummary}</p>}
            {run.error && (
              <p role="status" className="text-sm text-brand-red">
                The run failed: {run.error}
              </p>
            )}
          </>
        ) : (
          <p className="text-brand-black/70">The radar has not run yet. It runs every Monday at 06:00 UTC.</p>
        )}
        {isTechAdminEmail(session.email) && <RunNowButton running={run?.running ?? false} recipient={settings.recipient} production={isProductionDeploy()} />}
      </section>

      {briefingRun?.aiSummary && <AiSummary briefing={briefingRun.aiSummary} sentAt={briefingRun.startedAt} />}

      <form method="get" className="flex flex-wrap items-end gap-3" aria-label="Filter items">
        <label className="flex min-w-0 max-w-full flex-col gap-1 text-sm text-brand-black/70">
          Topic
          <select name="topic" defaultValue={filter.topic ?? ""} className={selectClass}>
            <option value="">All topics</option>
            {settings.topics.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-brand-black/70">
          Source
          <select name="source" defaultValue={filter.source ?? ""} className={selectClass}>
            <option value="">All sources</option>
            {Object.entries(SOURCE_LABELS).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {tab !== DEFAULT_TAB && <input type="hidden" name="state" value={tab} />}
        <button type="submit" className="rounded-sm border border-brand-navy px-4 py-1.5 text-brand-navy">
          Filter
        </button>
      </form>

      {/* Without JavaScript, each item shows everything, as it cannot be opened. */}
      <noscript>
        <style>{NO_SCRIPT_STYLE}</style>
      </noscript>
      {/* Keyed by the view, so what was triaged on one view is not carried into the next. */}
      <TriageCounts key={`${tab} ${filter.topic} ${filter.source}`} initial={counts}>
        <TriageTabs current={tab} filter={filter} />
        {weeks.length === 0 ? (
          <p className="text-brand-black/60">
            {filter.topic || filter.source
              ? "Nothing matches these filters."
              : counts.all === 0
                ? "Nothing found yet."
                : tab === "new"
                  ? "Nothing left to triage."
                  : "Nothing here yet."}
          </p>
        ) : (
          weeks.map((week) => (
            <section key={week.start.toISOString()} className="flex flex-col" aria-label={`Week of ${formatDay(week.start)}`}>
              <h2 className="text-xl text-brand-black">First seen the week of {formatDay(week.start)}</h2>
              <ul className="flex flex-col">
                {week.stories.map(({ item, alsoIn }) => {
                  const href = safeHref(item.url);
                  const keywords = [...new Set(matchedKeywords(item, settings).flatMap((m) => m.keywords))];
                  const used = inNewsletter.get(entryHref(item.url));
                  return (
                    <TriageItem
                      key={item.id}
                      itemId={item.id}
                      copyIds={alsoIn.map((other) => other.id)}
                      state={item.state}
                      triaged={item.triagedBy && item.triagedAt ? { by: nameOf(item.triagedBy), at: item.triagedAt } : null}
                      me={nameOf(session.email)}
                      tab={state}
                      title={item.title}
                      href={href}
                      summary={item.snippet.trim() || null}
                      meta={
                        <>
                          <span className="text-sm text-brand-black/70">
                            {[item.outlet, item.publishedAt ? formatDay(item.publishedAt) : null, KIND_LABELS[item.kind]]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                          {used && <span className="text-sm text-brand-navy">{used}</span>}
                        </>
                      }
                    >
                      <span className="text-sm text-brand-black/60">
                        {item.topics.map((t) => topicNames.get(t) ?? t).join(", ")} · via {item.sources.map((s) => SOURCE_LABELS[s as SourceId | RetiredSourceId] ?? s).join(", ")}
                      </span>
                      <span className="text-sm text-brand-black/60">
                        {keywords.length > 0 ? `Matched: ${keywords.join(", ")}` : "Matches no topic under the current settings"}
                      </span>
                      {isSeenBefore(item) && (
                        <span className="text-sm text-brand-black/60">Seen before (first seen {formatDay(item.firstSeenAt)})</span>
                      )}
                      {alsoIn.length > 0 && (
                        <span className="text-sm text-brand-black/60">
                          Also reported by{" "}
                          {alsoIn.map((other, i) => {
                            const otherHref = safeHref(other.url);
                            return (
                              <span key={other.id}>
                                {i > 0 && ", "}
                                {otherHref ? (
                                  <a href={otherHref} target="_blank" rel="noopener noreferrer" className="underline">
                                    {other.outlet}
                                  </a>
                                ) : (
                                  other.outlet
                                )}
                              </span>
                            );
                          })}
                        </span>
                      )}
                    </TriageItem>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </TriageCounts>
    </main>
  );
}

