import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { adminAuditLog, adminPeople, newsletters, newsRadarItems, newsRadarRuns, newsRadarSettings } from "@/drizzle/schema";
import { EMAIL_SENT, getNewsRadarSettings, saveNewsRadarSettings, type FoundItem, recordFound, startRun, finishRun } from "@/lib/news-radar-store";
import { insertNewsletter } from "@/lib/newsletter-store";
import { startAdminSession } from "@/lib/session";
import { DEFAULT_SETTINGS } from "@/news-radar/defaults";
import type { SourceOutcome } from "@/news-radar/types";
import { setRunSleep } from "@/news-radar/run";
import { formatTime, RUN_STALE_MS } from "@/news-radar/view";
import { cookieJar } from "../../../../test/next-headers";
import { navigation } from "../../../../test/next-navigation";
import { emails } from "../../../../test/fakes/email";
import { DEPLOY_ORIGIN, netlifyFunctions } from "../../../../test/fakes/netlify-functions";
import { newsSources } from "../../../../test/fakes/news-sources";
import { runNow, saveSettings, triageItem } from "./actions";
import NewsRadarLayout from "./layout";
import NewsRadarPage from "./page";
import NewsRadarSettingsPage from "./settings/page";
import { REFRESH_MS } from "./RunNowButton";
import { NO_SCRIPT_STYLE } from "./no-script";

vi.mock("next/headers", () => import("../../../../test/next-headers"));

/**
 * The News radar's admin pages and actions against a real database: who may do what, triage,
 * which items the subscriber newsletter links to, the run status line and the settings.
 */

type Who = "signed out" | "admin" | "tech";
const EMAIL = { admin: "reviewer@example.com", tech: "tech@example.com" };
const MONDAY = new Date("2026-11-30T06:00:00Z");
const NEXT_MONDAY = new Date("2026-12-07T06:00:00Z");

async function signInAs(who: Who) {
  cookieJar.reset();
  if (who !== "signed out") await startAdminSession({ email: EMAIL[who], name: `${who} person` });
}

const found = (n: number, over: Partial<FoundItem> = {}): FoundItem => ({
  urlKey: `https://news.test/${n}`,
  titleKey: `item ${n}|news`,
  storyKey: `item ${n}`,
  url: `https://news.test/${n}`,
  title: `Item ${n}`,
  outlet: "News",
  snippet: "",
  kind: "news",
  publishedAt: new Date("2026-11-27T00:00:00Z"),
  sources: ["google_news"],
  topics: ["ai-litigation"],
  score: n,
  ...over,
});

/** Runs as the weekly job would have, storing `items` and the source outcomes. */
async function seedRun(now: Date, items: FoundItem[], sources: SourceOutcome[] = [{ source: "google_news", ok: true, found: 10, relevant: items.length }]) {
  const runId = await startRun("schedule", null, now);
  const { added, seenBefore } = await recordFound(runId, now, items);
  await finishRun(runId, { sources, newCount: added, seenCount: seenBefore, email: "Not sent: only the production site sends the weekly email." });
  return runId;
}

const itemRow = async (title: string) => (await db.select().from(newsRadarItems).where(eq(newsRadarItems.title, title)))[0];
/** On the production deploy, where runs go to the background function (test/fakes/netlify-functions.ts). */
function onProduction() {
  vi.stubEnv("DEPLOY_CONTEXT", "production");
  vi.stubEnv("DEPLOY_ORIGIN", DEPLOY_ORIGIN);
  vi.stubEnv("CRON_SECRET", "test-cron-secret");
}

const page = (search: Record<string, string> = {}) => NewsRadarPage({ searchParams: Promise.resolve(search) });

/**
 * Locks item `id`'s row from another connection until `release`, so triaging it waits meanwhile;
 * with `thenDelete`, the row is deleted before it is let go. A test that fails first lets go after it.
 */
const holds = new Set<() => Promise<void>>();
function holdRow(id: string, { thenDelete = false } = {}) {
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  let locked!: () => void;
  const isLocked = new Promise<void>((resolve) => (locked = resolve));
  const done = db.transaction(async (tx) => {
    await tx.select().from(newsRadarItems).where(eq(newsRadarItems.id, id)).for("update");
    locked();
    await released;
    if (thenDelete) await tx.delete(newsRadarItems).where(eq(newsRadarItems.id, id));
  });
  const letGo = () => (release(), done);
  holds.add(letGo);
  return { locked: isLocked, release: letGo };
}

beforeEach(async () => {
  vi.stubEnv("ADMIN_EMAILS", Object.values(EMAIL).join(","));
  vi.stubEnv("TECH_ADMIN_EMAILS", EMAIL.tech);
  vi.spyOn(console, "error").mockImplementation(() => {});
  await db.delete(newsRadarItems);
  await db.delete(newsRadarRuns);
  await db.delete(newsRadarSettings);
  await db.delete(newsletters);
  await db.delete(adminAuditLog);
  await db.delete(adminPeople);
  setRunSleep(async () => {});
});

afterEach(async () => {
  setRunSleep();
  await Promise.all([...holds].map((letGo) => letGo()));
  holds.clear();
});

describe("who may do what", () => {
  it("refuses every action when signed out, and the pages send to the login", async () => {
    await seedRun(MONDAY, [found(1)]);
    const { id } = await itemRow("Item 1");
    await signInAs("signed out");
    for (const result of [await triageItem(id, "useful"), await runNow(), await saveSettings(DEFAULT_SETTINGS)]) {
      expect(result).toMatchObject({ ok: false, message: expect.stringContaining("signed out") });
    }
    await expect(page()).rejects.toThrow("NEXT_REDIRECT:/admin/login");
    await expect(NewsRadarSettingsPage()).rejects.toThrow("NEXT_REDIRECT:/admin/login");
    expect((await itemRow("Item 1")).state).toBe("new");
  });

  it("lets every admin triage and change the topics, but only a technical admin run it by hand", async () => {
    await seedRun(MONDAY, [found(1)]);
    const { id } = await itemRow("Item 1");
    await signInAs("admin");
    expect(await triageItem(id, "useful")).toEqual({ ok: true });
    expect(await itemRow("Item 1")).toMatchObject({ state: "useful", triagedBy: EMAIL.admin });
    expect(await runNow()).toEqual({ ok: false, message: "Only technical admins can do this." });
    expect(newsSources.requests).toEqual([]);

    render(await page());
    expect(screen.queryByRole("button", { name: "Run now" })).not.toBeInTheDocument();
  });

  it("lets a technical admin run it now, without sending the email", async () => {
    onProduction();
    await saveNewsRadarSettings({ ...DEFAULT_SETTINGS, recipient: "group@example.org" }, EMAIL.tech);
    newsSources.googleNews({ title: "Families sue chatbot maker in class action", url: "https://n.test/a", outlet: "N", date: "2026-11-27T00:00:00Z" }, "lawsuit");
    await signInAs("tech");
    render(await page());
    await userEvent.click(screen.getByRole("button", { name: "Run now" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Started: the result appears above when it finishes, usually within a few minutes. No email is sent."),
    );
    expect(navigation.refresh).toHaveBeenCalled();
    const [run] = await db.select().from(newsRadarRuns);
    expect(run).toMatchObject({ trigger: "manual", triggeredBy: EMAIL.tech, email: null, newCount: 1 });
    expect(emails.sent).toEqual([]);
    expect((await db.select().from(adminAuditLog)).map((r) => [r.action, r.detail])).toContainEqual(["news_radar_run", { runId: run.id, sendDigest: false }]);
  });

  it("lets a technical admin run it and send the digest, after confirming the recipient", async () => {
    onProduction();
    await saveNewsRadarSettings({ ...DEFAULT_SETTINGS, recipient: "group@example.org" }, EMAIL.tech);
    newsSources.googleNews({ title: "Families sue chatbot maker in class action", url: "https://n.test/a", outlet: "N", date: "2026-11-27T00:00:00Z" }, "lawsuit");
    await signInAs("tech");
    render(await page());
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);

    await userEvent.click(screen.getByRole("button", { name: "Run and send digest" }));
    expect(confirm).toHaveBeenLastCalledWith("Run the radar now and email the summary to group@example.org?");
    expect(await db.select().from(newsRadarRuns)).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Run and send digest" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent(
        "Started: the result appears above when it finishes, usually within a few minutes. It then emails the summary to group@example.org.",
      ),
    );
    const [run] = await db.select().from(newsRadarRuns);
    expect(run).toMatchObject({ trigger: "manual", email: EMAIL_SENT });
    expect(emails.to("group@example.org")[0].html).toContain("Families sue chatbot maker");
    expect((await db.select().from(adminAuditLog)).map((r) => [r.action, r.detail])).toContainEqual([
      "news_radar_run",
      { runId: run.id, sendDigest: true, recipient: "group@example.org" },
    ]);
  });

  it("runs here off Netlify, and says when it is done", async () => {
    await saveNewsRadarSettings({ ...DEFAULT_SETTINGS, recipient: "group@example.org" }, EMAIL.tech);
    await signInAs("tech");
    render(await page());
    await userEvent.click(screen.getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Done: the result is above. No email is sent."));
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(screen.getByRole("button", { name: "Run and send digest" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Done: the result is above, with what became of the email."));
    expect(netlifyFunctions.answers).toEqual([]);
  });

  it("says off production that the digest will not actually be sent", async () => {
    await saveNewsRadarSettings({ ...DEFAULT_SETTINGS, recipient: "group@example.org" }, EMAIL.tech);
    await signInAs("tech");
    render(await page());
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    await userEvent.click(screen.getByRole("button", { name: "Run and send digest" }));
    expect(confirm).toHaveBeenCalledWith(
      "Run the radar now and email the summary to group@example.org? This is not the production site, so the email will not actually be sent.",
    );
  });

  it("offers the digest only once a recipient is set", async () => {
    await signInAs("tech");
    render(await page());
    expect(screen.getByRole("button", { name: "Run and send digest" })).toBeDisabled();
    expect(screen.getByText("Set a recipient in the settings to send the digest.")).toBeInTheDocument();
    expect(await runNow(true)).toEqual({ ok: false, message: "No recipient is set in the News radar settings." });
    expect(await db.select().from(newsRadarRuns)).toEqual([]);
  });

  it("starts the run in the background on Netlify, and the page follows it until it finishes", async () => {
    vi.stubEnv("DEPLOY_CONTEXT", "deploy-preview");
    vi.stubEnv("DEPLOY_ORIGIN", DEPLOY_ORIGIN);
    vi.stubEnv("CRON_SECRET", "test-cron-secret");
    newsSources.down("outlet_feeds");
    await signInAs("tech");
    render(await page());
    await userEvent.click(screen.getByRole("button", { name: "Run now" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Started: the result appears above when it finishes, usually within a few minutes. No email is sent."),
    );
    expect(netlifyFunctions.answers).toHaveLength(1);
  });

  it("says why a run could not start", async () => {
    vi.stubEnv("DEPLOY_CONTEXT", "deploy-preview");
    vi.stubEnv("DEPLOY_ORIGIN", DEPLOY_ORIGIN);
    vi.stubEnv("CRON_SECRET", "test-cron-secret");
    netlifyFunctions.failNext(401);
    await signInAs("tech");
    render(await page());
    await userEvent.click(screen.getByRole("button", { name: "Run now" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("The run could not start: the background function answered HTTP 401"));
  });

  it("shows a run that is still going, refreshes until it finishes, and starts no other meanwhile", async () => {
    const startedAt = new Date(Date.now() - 60_000);
    await startRun("manual", EMAIL.tech, startedAt);
    await signInAs("tech");
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    render(await page());
    expect(screen.getByText(/^Running since .* \(run by hand by tech@example.com\)\. This updates when it finishes\.$/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run now" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run and send digest" })).toBeDisabled();
    navigation.refresh.mockClear();
    vi.advanceTimersByTime(REFRESH_MS);
    expect(navigation.refresh).toHaveBeenCalledTimes(1);
    expect(await runNow()).toEqual({ ok: false, message: `A run is already going: it started ${formatTime(startedAt)}. Wait for it to finish.` });
    expect(await db.select().from(newsRadarRuns)).toHaveLength(1);
  });

  it("says a run stopped when it never finished", async () => {
    await startRun("schedule", null, new Date(Date.now() - RUN_STALE_MS - 1000));
    await signInAs("tech");
    render(await page());
    expect(screen.getByText("The run failed: it stopped without finishing. The news-radar-run function's log on Netlify says why.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run now" })).toBeEnabled();
  });

  it("refuses arguments that are not what the page sends", async () => {
    await signInAs("admin");
    expect(await triageItem("nope", "useful")).toEqual({ ok: false, message: "The request was not understood." });
    expect(await triageItem("00000000-0000-4000-8000-000000000000", "useful", ["nope"])).toEqual({ ok: false, message: "The request was not understood." });
    expect(await triageItem("00000000-0000-4000-8000-000000000000", "archived")).toEqual({ ok: false, message: "The request was not understood." });
    expect(await triageItem("00000000-0000-4000-8000-000000000000", "useful")).toEqual({ ok: false, message: "That item no longer exists." });
    await signInAs("tech");
    expect(await runNow("yes")).toEqual({ ok: false, message: "The request was not understood." });
  });
});

describe("the items page", () => {
  it("shows the last run, items by week first seen, and which were seen before", async () => {
    await seedRun(MONDAY, [found(1), found(2, { title: "Item 2 copy", urlKey: "https://other.test/2", titleKey: "item 2|other", outlet: "Other", storyKey: "item 2" }), found(2)]);
    await seedRun(NEXT_MONDAY, [found(3, { kind: "paper", topics: ["ai-liability"], sources: ["openalex"] }), found(1)], [
      { source: "google_news", ok: true, found: 30, relevant: 2 },
      { source: "outlet_feeds", ok: true, found: 12, relevant: 3, problems: ["Lawfare answered HTTP 403"] },
      // A retired source, still named by older runs.
      { source: "gdelt", ok: false, error: "GDELT answered 429: Please limit requests" },
    ]);
    await signInAs("admin");
    render(await page());

    const status = within(screen.getByRole("region", { name: "Last run" }));
    expect(status.getByText(/^Last run/)).toHaveTextContent("Last run Mon 7 Dec, 06:00 UTC (weekly run): 1 new, 1 seen before.");
    expect(status.getByText("Google News: 30 found, 2 relevant · Outlet feeds: 12 found, 3 relevant")).toBeInTheDocument();
    expect(status.getByText("Outlet feeds: Lawfare answered HTTP 403")).toBeInTheDocument();
    expect(status.getByText("GDELT failed this week: GDELT answered 429: Please limit requests")).toBeInTheDocument();

    const weeks = screen.getAllByRole("region", { name: /^Week of/ });
    expect(weeks.map((w) => w.getAttribute("aria-label"))).toEqual(["Week of 7 Dec 2026", "Week of 30 Nov 2026"]);
    const thisWeek = within(weeks[0]);
    expect(thisWeek.getByRole("link", { name: "Item 3" })).toHaveAttribute("href", "https://news.test/3");
    expect(thisWeek.getByText(/Journal article or preprint/)).toBeInTheDocument();
    expect(thisWeek.getByText(/AI liability and the Product Liability Directive · via OpenAlex/)).toBeInTheDocument();

    const lastWeek = within(weeks[1]);
    const one = within(lastWeek.getByRole("link", { name: "Item 1" }).closest("li")!);
    expect(one.getByText("Seen before (first seen 30 Nov 2026)")).toBeInTheDocument();
    // The syndicated copy shows under the story, not as an item of its own.
    expect(lastWeek.getAllByRole("listitem")).toHaveLength(2);
    expect(lastWeek.getByText(/Also reported by/)).toHaveTextContent("Also reported by News");
  });

  it("says which include keywords each item matches under the current settings", async () => {
    await seedRun(MONDAY, [
      found(1, { title: "Chatbot class action filed", snippet: "A lawsuit over an AI chatbot." }),
      found(2, { title: "Unrelated" }),
    ]);
    await signInAs("admin");
    render(await page());
    const matched = within(screen.getByRole("link", { name: "Chatbot class action filed" }).closest("li")!);
    expect(matched.getByText("Matched: lawsuit, class action")).toBeInTheDocument();
    const unmatched = within(screen.getByRole("link", { name: "Unrelated" }).closest("li")!);
    expect(unmatched.getByText("Matches no topic under the current settings")).toBeInTheDocument();
  });

  it("triages one story's copies from other outlets along with it, unless triaged on their own", async () => {
    const copy = (n: number) => found(n, { storyKey: "item 1", urlKey: `https://other.test/${n}`, titleKey: `item 1|other ${n}`, outlet: `Other ${n}`, score: 0 });
    // A wire story: more copies than any one page of buttons would ever send at once before.
    await seedRun(MONDAY, [found(1, { score: 100 }), ...Array.from({ length: 60 }, (_, i) => copy(i + 2))]);
    await signInAs("admin");
    await triageItem((await itemRow("Item 3")).id, "useful");
    render(await page());
    expect(screen.getAllByRole("button", { name: "Dismiss" })).toHaveLength(1);
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(async () => expect((await itemRow("Item 61")).state).toBe("dismissed"));
    expect((await itemRow("Item 1")).state).toBe("dismissed");
    expect((await itemRow("Item 3")).state).toBe("useful");
  });

  it("says when a run failed", async () => {
    const runId = await startRun("schedule", null, MONDAY);
    await finishRun(runId, { sources: [], newCount: 0, seenCount: 0, email: null, error: "connection reset" });
    await signInAs("admin");
    render(await page());
    expect(screen.getByText("The run failed: connection reset")).toBeInTheDocument();
  });

  it("filters by topic and source, keeping the tab", async () => {
    await seedRun(MONDAY, [found(1), found(2, { topics: ["gdpr-ai"], sources: ["outlet_feeds"] })]);
    await signInAs("admin");
    await triageItem((await itemRow("Item 1")).id, "dismissed");

    render(await page({ topic: "gdpr-ai", state: "all" }));
    expect(screen.queryByRole("link", { name: "Item 1" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Item 2" })).toBeInTheDocument();
    // The form sends the tab along with the filters, and the tabs keep the filters.
    expect(screen.getByRole("form", { name: "Filter items" })).toHaveFormValues({ topic: "gdpr-ai", source: "", state: "all" });
    const tabs = within(screen.getByRole("navigation", { name: "Triage" }));
    expect(tabs.getByRole("link", { name: "To triage (1)" })).toHaveAttribute("href", "/admin/news-radar?topic=gdpr-ai");
    expect(tabs.getByRole("link", { name: "Dismissed (0)" })).toHaveAttribute("href", "/admin/news-radar?topic=gdpr-ai&state=dismissed");
    cleanup();
    render(await page({ source: "google_news", state: "dismissed" }));
    expect(screen.getByRole("link", { name: "Item 1" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Item 2" })).not.toBeInTheDocument();
    cleanup();
    render(await page({ state: "useful" }));
    expect(screen.getByText("Nothing here yet.")).toBeInTheDocument();
    cleanup();
    render(await page({ source: "openalex" }));
    expect(screen.getByText("Nothing matches these filters.")).toBeInTheDocument();
    cleanup();
    // Values the page does not offer are ignored rather than matching nothing.
    render(await page({ topic: "nope", source: "nope", state: "nope" }));
    expect(screen.getByRole("link", { name: "To triage (1)" })).toHaveAttribute("aria-current", "page");
    expect(screen.getAllByRole("link", { name: /^Item/ }).map((l) => l.textContent)).toEqual(["Item 2"]);
    expect(screen.getByRole("form", { name: "Filter items" })).toHaveFormValues({ topic: "", source: "" });
    expect(screen.getByRole("form", { name: "Filter items" })).not.toHaveFormValues({ state: expect.anything() });
  });

  it("opens on what is left to triage, with a tab and count of stories for each state", async () => {
    const copy = found(2, { title: "Item 2 copy", urlKey: "https://other.test/2", titleKey: "item 2|other", outlet: "Other", storyKey: "item 2" });
    await seedRun(MONDAY, [found(1), found(2), copy, found(3), found(4)]);
    // The same story found again in a later week is an entry of its own there.
    await seedRun(NEXT_MONDAY, [found(5, { storyKey: "item 1", urlKey: "https://later.test/1", titleKey: "item 1|later", outlet: "Later" })]);
    await signInAs("admin");
    await triageItem((await itemRow("Item 3")).id, "useful");
    await triageItem((await itemRow("Item 4")).id, "dismissed");

    render(await page());
    const tabs = within(screen.getByRole("navigation", { name: "Triage" }));
    expect(tabs.getAllByRole("link").map((l) => [l.getAttribute("aria-label"), l.getAttribute("href")])).toEqual([
      ["To triage (3)", "/admin/news-radar"],
      ["Useful (1)", "/admin/news-radar?state=useful"],
      ["Dismissed (1)", "/admin/news-radar?state=dismissed"],
      ["All (5)", "/admin/news-radar?state=all"],
    ]);
    expect(tabs.getByRole("link", { name: "To triage (3)" })).toHaveAttribute("aria-current", "page");
    expect(screen.getAllByRole("link", { name: /^Item \d$/ }).map((l) => l.textContent)).toEqual(["Item 5", "Item 2", "Item 1"]);
    cleanup();
    render(await page({ state: "all" }));
    expect(screen.getByRole("link", { name: "All (5)" })).toHaveAttribute("aria-current", "page");
    expect(screen.getAllByRole("link", { name: /^Item \d$/ })).toHaveLength(5);
    cleanup();
    await db.update(newsRadarItems).set({ state: "useful" });
    render(await page());
    expect(screen.getByText("Nothing left to triage.")).toBeInTheDocument();
  });

  it("shows the latest AI Summary above the items, and what it cost or why it was not made", async () => {
    const link = { url: "https://news.test/1", title: "Item 1", outlet: "News" };
    const briefing = {
      enough: true,
      bottomLine: "A first AI Act fine is the main development.",
      entries: [
        { headline: "First AI Act fine", happened: "A fine was issued.", why: "It tests enforcement.", update: true, outlook: { text: "Appeal follows.", likelihood: "likely" as const, confidence: "low" as const }, link },
        { headline: "Second story", happened: "Something else.", why: "Less important.", update: false, outlook: null, link: { ...link, outlet: "" } },
      ],
      watch: [{ date: "20 January 2027", what: "Consultation closes", link }],
      itemCount: 2,
      model: "claude-opus-5-5",
      usage: { inputTokens: 4000, outputTokens: 3000, costUsd: 0.076 },
    };
    const runId = await seedRun(MONDAY, [found(1)]);
    await db.update(newsRadarRuns).set({ aiSummary: briefing, email: EMAIL_SENT }).where(eq(newsRadarRuns.id, runId));
    // A later summary whose email Brevo refused was never seen by the team, and one from a run by
    // hand is not a weekly email, so neither is the one shown.
    const unsent = await seedRun(new Date("2026-12-01T06:00:00Z"), []);
    await db.update(newsRadarRuns).set({ aiSummary: { ...briefing, bottomLine: "Never sent." }, email: "Not sent: Brevo refused it. See the function log." }).where(eq(newsRadarRuns.id, unsent));
    const byHand = await seedRun(new Date("2026-12-02T06:00:00Z"), []);
    await db.update(newsRadarRuns).set({ trigger: "manual", aiSummary: { ...briefing, bottomLine: "A test send." }, email: EMAIL_SENT }).where(eq(newsRadarRuns.id, byHand));
    await signInAs("admin");
    render(await page());
    const summary = within(screen.getByRole("region", { name: "AI Summary" }));
    expect(summary.getByText(/From the weekly email of 30 Nov 2026: drafted by AI \(Claude\), without review, from the items in that email/)).toBeInTheDocument();
    expect(summary.getByText("A first AI Act fine is the main development.")).toBeInTheDocument();
    expect(screen.queryByText("Never sent.")).not.toBeInTheDocument();
    expect(screen.queryByText("A test send.")).not.toBeInTheDocument();
    expect(summary.getByText("1. Update: First AI Act fine")).toBeInTheDocument();
    expect(summary.getAllByRole("link", { name: "News" }).map((a) => a.getAttribute("href"))).toEqual(["https://news.test/1", "https://news.test/1"]);
    expect(summary.getByRole("link", { name: "Item 1" })).toHaveAttribute("href", "https://news.test/1");
    expect(summary.getByText(/Appeal follows\. \(likely; low confidence\)/)).toBeInTheDocument();
    expect(summary.getByText(/20 January 2027: Consultation closes/)).toBeInTheDocument();
    expect(screen.getByText(/^AI Summary: made by claude-opus-5-5 from 2 items/)).toBeInTheDocument();
    cleanup();

    // A later run whose summary failed: the last good one stays, and the box says why.
    const later = await seedRun(NEXT_MONDAY, [found(2)]);
    await db.update(newsRadarRuns).set({ aiSummaryError: "Claude declined to write it" }).where(eq(newsRadarRuns.id, later));
    render(await page());
    expect(screen.getByText("AI Summary: not made: Claude declined to write it")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "AI Summary" })).toBeInTheDocument();
  });

  it("says the radar has not run yet", async () => {
    await signInAs("admin");
    render(await page());
    expect(screen.getByText("The radar has not run yet. It runs every Monday at 06:00 UTC.")).toBeInTheDocument();
    expect(screen.getByText("Nothing found yet.")).toBeInTheDocument();
  });

  it("keeps Useful and Dismiss in place, pressed for the item's state, and a pressed one sends it back to new", async () => {
    await seedRun(MONDAY, [found(1)]);
    await signInAs("admin");
    render(await page({ state: "all" }));
    const item = within(screen.getByRole("link", { name: "Item 1" }).closest("li")!);
    const buttons = () => item.getAllByRole("button").filter((b) => b.hasAttribute("aria-pressed")).map((b) => [b.textContent, b.getAttribute("aria-pressed")]);
    expect(buttons()).toEqual([
      ["Useful", "false"],
      ["Dismiss", "false"],
    ]);

    await userEvent.click(item.getByRole("button", { name: "Dismiss" }));
    expect(buttons()).toEqual([
      ["Useful", "false"],
      ["Dismiss", "true"],
    ]);
    expect(item.getByText(/^Dismissed by /)).toBeInTheDocument();
    await waitFor(async () => expect((await itemRow("Item 1")).state).toBe("dismissed"));

    await userEvent.click(item.getByRole("button", { name: "Useful" }));
    expect(buttons()).toEqual([
      ["Useful", "true"],
      ["Dismiss", "false"],
    ]);
    await waitFor(async () => expect((await itemRow("Item 1")).state).toBe("useful"));

    await userEvent.click(item.getByRole("button", { name: "Useful" }));
    await waitFor(async () => expect((await itemRow("Item 1")).state).toBe("new"));
    expect(buttons()).toEqual([
      ["Useful", "false"],
      ["Dismiss", "false"],
    ]);
    expect(item.queryByText(/ by /)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All (1)" })).toBeInTheDocument();
    // Nothing reloads the page, so it stays as it is under the pointer.
    expect(navigation.refresh).not.toHaveBeenCalled();
  });

  it("shows a click at once and saves it in the background, and goes back if saving fails", async () => {
    await seedRun(MONDAY, [found(1), found(2)]);
    await signInAs("admin");
    const { id } = await itemRow("Item 1");
    render(await page({ state: "all" }));
    const item = within(screen.getByRole("link", { name: "Item 1" }).closest("li")!);

    // Hold the item's row, so the click cannot be saved until it is let go.
    const held = holdRow(id);
    await held.locked;
    await userEvent.click(item.getByRole("button", { name: "Useful" }));
    expect(item.getByRole("button", { name: "Useful" })).toHaveAttribute("aria-pressed", "true");
    expect(item.getByRole("button", { name: "Dismiss" })).toBeDisabled();
    expect((await itemRow("Item 1")).state).toBe("new");
    held.release();
    await waitFor(() => expect(item.getByRole("button", { name: "Dismiss" })).toBeEnabled());
    expect((await itemRow("Item 1")).state).toBe("useful");

    // The item is deleted while the click waits to be saved.
    const deleted = holdRow(id, { thenDelete: true });
    await deleted.locked;
    await userEvent.click(item.getByRole("button", { name: "Dismiss" }));
    expect(item.getByRole("button", { name: "Dismiss" })).toHaveAttribute("aria-pressed", "true");
    deleted.release();
    await waitFor(() => expect(item.getByRole("alert")).toHaveTextContent("That item no longer exists."));
    expect(item.getByRole("button", { name: "Dismiss" })).toHaveAttribute("aria-pressed", "false");
    expect(item.getByRole("button", { name: "Useful" })).toHaveAttribute("aria-pressed", "true");
  });

  it("leaves an item triaged out of a tab in place as one line with Undo, until the page is loaded again", async () => {
    await seedRun(MONDAY, [found(1), found(2), found(3)]);
    await signInAs("admin");
    render(await page());
    const order = () => screen.getAllByRole("listitem").filter((li) => li.closest("section"));
    const before = order().map((li) => li.textContent?.match(/Item \d/)?.[0]);
    expect(before).toEqual(["Item 3", "Item 2", "Item 1"]);

    await userEvent.click(within(screen.getByRole("link", { name: "Item 2" }).closest("li")!).getByRole("button", { name: "Dismiss" }));
    expect(order()[1]).toHaveTextContent(/^Dismissed by reviewer@example.com · \d+ \w+ · Item 2 · Undo$/);
    expect(within(order()[1]).queryByRole("link")).not.toBeInTheDocument();
    await waitFor(async () => expect((await itemRow("Item 2")).state).toBe("dismissed"));
    await waitFor(() => expect(screen.getByRole("link", { name: "To triage (2)" })).toBeInTheDocument());
    expect(screen.getByRole("link", { name: "Dismissed (1)" })).toBeInTheDocument();

    await userEvent.click(within(screen.getByRole("link", { name: "Item 3" }).closest("li")!).getByRole("button", { name: "Useful" }));
    expect(order()[0]).toHaveTextContent(/^Marked useful by reviewer@example.com · \d+ \w+ · Item 3 · Undo$/);
    await waitFor(() => expect(screen.getByRole("link", { name: "Useful (1)" })).toBeInTheDocument());

    await userEvent.click(within(order()[1]).getByRole("button", { name: "Undo" }));
    await waitFor(async () => expect((await itemRow("Item 2")).state).toBe("new"));
    expect(within(order()[1]).getByRole("link", { name: "Item 2" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "To triage (2)" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Dismissed (0)" })).toBeInTheDocument();
    cleanup();

    render(await page());
    expect(order().map((li) => li.textContent?.match(/Item \d/)?.[0])).toEqual(["Item 2", "Item 1"]);
    cleanup();
    // In the Useful tab, unpressing Useful leaves the line too.
    render(await page({ state: "useful" }));
    await userEvent.click(screen.getByRole("button", { name: "Useful" }));
    expect(order()[0]).toHaveTextContent(/^Back to triage · Item 3 · Undo$/);
    await waitFor(async () => expect((await itemRow("Item 3")).state).toBe("new"));
  });

  it("takes the server's states and counts when the page refreshes in place, as it does while a run is going", async () => {
    await seedRun(MONDAY, [found(1), found(2)]);
    await signInAs("admin");
    const { rerender } = render(await page({ state: "all" }));
    expect(screen.getByRole("link", { name: "To triage (2)" })).toBeInTheDocument();
    // Another admin marks one useful, and a run finds another item.
    await triageItem((await itemRow("Item 1")).id, "useful");
    await seedRun(NEXT_MONDAY, [found(3)]);
    rerender(await page({ state: "all" }));
    expect(screen.getByRole("link", { name: "To triage (2)" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Useful (1)" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "All (3)" })).toBeInTheDocument();
    const one = within(screen.getByRole("link", { name: "Item 1" }).closest("li")!);
    expect(one.getByRole("button", { name: "Useful" })).toHaveAttribute("aria-pressed", "true");
  });

  it("says who triaged each item and when, by name where the admin pages know one", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-02T23:00:00Z"));
    await seedRun(MONDAY, [found(1), found(2), found(3)]);
    await db.insert(adminPeople).values({ email: EMAIL.tech, name: "Tess Tech" });
    await signInAs("tech");
    await triageItem((await itemRow("Item 1")).id, "dismissed");
    await signInAs("admin");
    await triageItem((await itemRow("Item 2")).id, "useful");

    render(await page({ state: "all" }));
    const entry = (title: string) => within(screen.getByRole("link", { name: title }).closest("li")!);
    expect(entry("Item 1").getByText("Dismissed by Tess Tech · 2 Dec")).toBeInTheDocument();
    // No name on record for this admin: their email.
    expect(entry("Item 2").getByText("Marked useful by reviewer@example.com · 2 Dec")).toBeInTheDocument();
    expect(entry("Item 3").queryByText(/ by /)).not.toBeInTheDocument();

    vi.setSystemTime(new Date("2026-12-03T01:00:00Z"));
    await userEvent.click(entry("Item 3").getByRole("button", { name: "Dismiss" }));
    expect(entry("Item 3").getByText("Dismissed by reviewer@example.com · 3 Dec")).toBeInTheDocument();
    await waitFor(async () => expect(await itemRow("Item 3")).toMatchObject({ state: "dismissed", triagedBy: EMAIL.admin }));
    await waitFor(() => expect(entry("Item 3").getByRole("button", { name: "Dismiss" })).toBeEnabled());
    await userEvent.click(entry("Item 1").getByRole("button", { name: "Dismiss" }));
    await waitFor(async () => expect((await itemRow("Item 1")).state).toBe("new"));
    expect(entry("Item 1").queryByText(/ by /)).not.toBeInTheDocument();
    cleanup();

    // The line left in a tab says it too.
    await db.update(newsRadarItems).set({ state: "dismissed", triagedBy: EMAIL.tech, triagedAt: new Date("2026-12-01T09:00:00Z") });
    await signInAs("tech");
    render(await page({ state: "dismissed" }));
    await userEvent.click(within(screen.getByRole("link", { name: "Item 2" }).closest("li")!).getByRole("button", { name: "Dismiss" }));
    const line = screen.getAllByRole("listitem").find((li) => li.textContent?.includes("Item 2"))!;
    expect(line).toHaveTextContent(/^Back to triage · Item 2 · Undo$/);
    await waitFor(() => expect(within(line).getByRole("button", { name: "Undo" })).toBeEnabled());
    await userEvent.click(within(line).getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(screen.getByRole("link", { name: "Item 2" })).toBeInTheDocument());
    expect(within(screen.getByRole("link", { name: "Item 2" }).closest("li")!).getByText("Dismissed by Tess Tech · 3 Dec")).toBeInTheDocument();
  });

  it("shows each item's summary cut to two lines, and its details when opened, below its buttons", async () => {
    const summary = "The court held the developer liable for the chatbot's advice, in a ruling on the revised directive.";
    await seedRun(MONDAY, [
      found(1, { snippet: summary, kind: "paper", sources: ["openalex"] }),
      found(2),
      found(3, { title: "Item 3 copy", urlKey: "https://other.test/3", titleKey: "item 3|other", outlet: "Other", storyKey: "item 1", score: 0 }),
    ]);
    await signInAs("admin");
    render(await page());
    const li = screen.getByRole("link", { name: "Item 1" }).closest("li")!;
    const item = within(li);
    const details = item.getByRole("button", { name: "Details" });
    const text = item.getByText(summary);
    const more = item.getByText(/^Also reported by/).parentElement!;
    expect(details).toHaveAttribute("aria-expanded", "false");
    expect(text).toHaveClass("line-clamp-2");
    expect(more).toHaveClass("hidden");
    expect(within(more).getByText(/^Match/)).toBeInTheDocument();
    expect(within(more).getByText(/ · via OpenAlex$/)).toBeInTheDocument();
    // What is always shown, above the buttons; the summary and details below them.
    expect(item.getByText(/Journal article or preprint/).parentElement).not.toBe(more);
    const useful = item.getByRole("button", { name: "Useful" });
    expect(useful.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(details.getAttribute("aria-controls")).toBe(text.parentElement!.id);

    await userEvent.click(details);
    expect(details).toHaveAttribute("aria-expanded", "true");
    expect(text).not.toHaveClass("line-clamp-2");
    expect(more).toHaveClass("flex");
    expect(item.getByRole("button", { name: "Useful" })).toBe(useful);
    // A click on the heading closes it again; one on the article's link does not.
    await userEvent.click(item.getByText(/Journal article or preprint/));
    expect(details).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(item.getByRole("link", { name: "Item 1" }));
    expect(details).toHaveAttribute("aria-expanded", "false");

    // No summary, no space for one.
    const plain = screen.getByRole("link", { name: "Item 2" }).closest("li")!;
    expect(plain.querySelector("[data-radar-clamp]")).toBeNull();
  });

  it("shows every item's details and whole summary without JavaScript", async () => {
    await seedRun(MONDAY, [found(1, { snippet: "A summary." })]);
    await signInAs("admin");
    const html = renderToStaticMarkup(await page());
    expect(html).toContain(`<noscript><style>${NO_SCRIPT_STYLE}</style></noscript>`);
    expect(NO_SCRIPT_STYLE).toContain("[data-radar-more]{display:flex!important}");
    expect(NO_SCRIPT_STYLE).toContain("-webkit-line-clamp:unset!important");
    expect(NO_SCRIPT_STYLE).toContain("[data-radar-toggle]{display:none!important}");
    for (const attribute of ["data-radar-more", "data-radar-clamp", "data-radar-toggle"]) expect(html).toContain(attribute);
    expect(html).toContain("Matches no topic under the current settings");
  });

  it("shows the sidebar link to every admin, with this week's untriaged count", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-08T12:00:00Z"));
    await seedRun(MONDAY, [found(1)]);
    await seedRun(NEXT_MONDAY, [found(2), found(3)]);
    await signInAs("admin");
    render(await NewsRadarLayout({ children: null }));
    const sidebar = within(screen.getByRole("navigation", { name: "Admin" }));
    expect(sidebar.getByRole("link", { name: "News radar (2 new this week to triage)" })).toHaveAttribute("href", "/admin/news-radar");
  });
});

describe("the subscriber newsletter", () => {
  it("is not added to from here: items go in from the newsletter composer", async () => {
    await seedRun(MONDAY, [found(1)]);
    await insertNewsletter(EMAIL.admin);
    await signInAs("admin");
    render(await page());
    expect(screen.queryByRole("button", { name: /newsletter/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: /newsletter/i })).not.toBeInTheDocument();
  });

  it("marks items a sent or scheduled issue or a draft links to, a sent one first, and not one partway to Brevo", async () => {
    await seedRun(MONDAY, [found(1), found(2), found(3), found(4, { url: "http://news.test/4" })]);
    const draft = await insertNewsletter(EMAIL.admin);
    await db.update(newsletters).set({ body: "- [One](https://news.test/1)\n- [Two](https://news.test/2)\n- [Four](https://news.test/4)" }).where(eq(newsletters.id, draft));
    const sent = await insertNewsletter(EMAIL.admin);
    await db.update(newsletters).set({ state: "submitted", body: "See [two](https://news.test/2)." }).where(eq(newsletters.id, sent));
    const handing = await insertNewsletter(EMAIL.admin);
    await db.update(newsletters).set({ state: "submitting", body: "See [three](https://news.test/3)." }).where(eq(newsletters.id, handing));
    const broken = await insertNewsletter(EMAIL.admin);
    await db.update(newsletters).set({ body: "**unclosed [three](https://news.test/3)" }).where(eq(newsletters.id, broken));
    await signInAs("admin");
    render(await page());
    const entry = (title: string) => screen.getByRole("link", { name: title }).closest("li")!;
    expect(within(entry("Item 1")).getByText("In a subscriber newsletter draft")).toBeInTheDocument();
    expect(within(entry("Item 2")).getByText("In a sent or scheduled subscriber newsletter")).toBeInTheDocument();
    expect(within(entry("Item 2")).queryByText("In a subscriber newsletter draft")).not.toBeInTheDocument();
    expect(within(entry("Item 3")).queryByText(/In a subscriber newsletter/)).not.toBeInTheDocument();
    // Its stored http: link went in upgraded to https:.
    expect(within(entry("Item 4")).getByText("In a subscriber newsletter draft")).toBeInTheDocument();
  });
});

describe("the settings page", () => {
  it("lets any admin change the topics but keeps the recipient for technical admins", async () => {
    await saveNewsRadarSettings({ ...DEFAULT_SETTINGS, recipient: "group@example.org" }, EMAIL.tech);
    await signInAs("admin");
    render(await NewsRadarSettingsPage());
    expect(screen.getByLabelText("Send the summary to")).toBeDisabled();
    expect(screen.getByText("Only technical admins can change where the summary goes.")).toBeInTheDocument();

    const first = within(screen.getByRole("region", { name: DEFAULT_SETTINGS.topics[0].name }));
    await userEvent.clear(first.getByLabelText("Topic name"));
    await userEvent.type(first.getByLabelText("Topic name"), "AI Act enforcement");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));

    const saved = await getNewsRadarSettings();
    expect(saved.topics[0]).toMatchObject({ id: "ai-act-enforcement", name: "AI Act enforcement" });
    expect(saved).toMatchObject({ recipient: "group@example.org", updatedBy: EMAIL.admin });
    // A crafted request cannot change it either.
    expect(await saveSettings({ ...DEFAULT_SETTINGS, recipient: "someone@else.example" })).toMatchObject({ ok: true });
    expect((await getNewsRadarSettings()).recipient).toBe("group@example.org");
  });

  it("lets a technical admin set the recipient, add a topic and remove one", async () => {
    await signInAs("tech");
    render(await NewsRadarSettingsPage());
    expect(screen.getByText("Never changed: these are the starting topics.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText("Send the summary to"), "group@example.org");
    const last = DEFAULT_SETTINGS.topics.at(-1)!;
    await userEvent.click(within(screen.getByRole("region", { name: last.name })).getByRole("button", { name: "Remove topic" }));
    await userEvent.click(screen.getByRole("button", { name: "Add a topic" }));
    const added = within(screen.getByRole("region", { name: "New topic" }));
    await userEvent.type(added.getByLabelText("Topic name"), "Deepfake rulings");
    await userEvent.type(added.getByLabelText(/^Search terms/), "deepfake ruling");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Give each topic at least one include keyword."));
    // The alert shows a moment before the form is enabled again, and typing into a disabled field is lost.
    await waitFor(() => expect(added.getByLabelText(/^Include keywords/)).toBeEnabled());
    await userEvent.type(added.getByLabelText(/^Include keywords/), "deepfake{enter}ruling");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    // Renamed and saved again without reloading, the new topic keeps the id it was given. "Saved."
    // shows a moment before the form is enabled again, and typing into a disabled field is lost.
    await waitFor(() => expect(screen.getByRole("button", { name: "Save settings" })).toBeEnabled());
    const renamed = within(screen.getByRole("region", { name: "Deepfake rulings" }));
    await userEvent.type(renamed.getByLabelText("Topic name"), " and synthetic media");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(async () => expect((await getNewsRadarSettings()).topics.at(-1)?.name).toBe("Deepfake rulings and synthetic media"));

    const saved = await getNewsRadarSettings();
    expect(saved.recipient).toBe("group@example.org");
    expect(saved.topics.map((t) => t.id)).toEqual([...DEFAULT_SETTINGS.topics.slice(0, -1).map((t) => t.id), "deepfake-rulings"]);
    expect(saved.topics.at(-1)).toMatchObject({ queries: ["deepfake ruling"], include: ["deepfake", "ruling"], require: [], exclude: [] });
    expect((await db.select().from(adminAuditLog)).find((r) => r.action === "news_radar_settings")?.detail).toMatchObject({ recipientChanged: true });
    cleanup();
    render(await NewsRadarSettingsPage());
    expect(screen.getByText(/^Last changed by tech@example.com/)).toBeInTheDocument();
  });

  it("lets only a technical admin change the outlet feeds, one per line, and audits the change", async () => {
    await signInAs("admin");
    render(await NewsRadarSettingsPage());
    expect(screen.getByLabelText(/^Outlet feeds/)).toBeDisabled();
    expect(screen.getByText(/Only technical admins can change the feeds\./)).toBeInTheDocument();
    // A crafted request cannot change them either.
    expect(await saveSettings({ ...DEFAULT_SETTINGS, feeds: ["Elsewhere https://elsewhere.example/feed"] })).toMatchObject({ ok: true });
    expect((await getNewsRadarSettings()).feeds).toEqual(DEFAULT_SETTINGS.feeds);
    cleanup();

    await signInAs("tech");
    render(await NewsRadarSettingsPage());
    const feeds = screen.getByLabelText(/^Outlet feeds/);
    expect(feeds).toHaveValue(DEFAULT_SETTINGS.feeds.map((f) => `${f.name} ${f.url}`).join("\n"));

    await userEvent.clear(feeds);
    await userEvent.type(feeds, "Lawfare{enter}");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Put each feed's address, starting https://, at the end of its line: Lawfare"));

    // The alert shows a moment before the form is enabled again, and a disabled field can't be cleared.
    await waitFor(() => expect(feeds).toBeEnabled());
    await userEvent.clear(feeds);
    await userEvent.type(feeds, "Lawfare https://www.lawfaremedia.org/feeds/articles{enter}{enter}EDRi https://edri.org/feed/");
    await userEvent.click(screen.getByRole("button", { name: "Save settings" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Saved."));
    expect((await getNewsRadarSettings()).feeds).toEqual([
      { name: "Lawfare", url: "https://www.lawfaremedia.org/feeds/articles" },
      { name: "EDRi", url: "https://edri.org/feed/" },
    ]);
    const audit = (await db.select().from(adminAuditLog)).filter((r) => r.action === "news_radar_settings").map((r) => r.detail);
    expect(audit).toEqual([expect.objectContaining({ feedsChanged: false }), expect.objectContaining({ feedsChanged: true })]);
  });
});
