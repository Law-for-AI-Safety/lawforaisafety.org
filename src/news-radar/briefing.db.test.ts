import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { newsRadarItems, newsRadarRuns, newsRadarSettings } from "@/drizzle/schema";
import { EMAIL_SENT, saveNewsRadarSettings, setItemState } from "@/lib/news-radar-store";
import { anthropic, ANTHROPIC_API_KEY, type FakeBriefing } from "../../test/fakes/anthropic";
import { emails } from "../../test/fakes/email";
import { newsSources, type FakeArticle } from "../../test/fakes/news-sources";
import { DEFAULT_SETTINGS } from "./defaults";
import { runNewsRadar } from "./run";

/**
 * The AI Summary in the weekly run, end to end: which items Claude is given, the summary at the
 * top of the email and on the run, and the email going out as before when it cannot be made.
 */

const GROUP = "news-digest@lais.test";
const MONDAY = new Date("2026-11-30T06:00:00Z");
const NEXT_MONDAY = new Date("2026-12-07T06:00:00Z");

const FINE: FakeArticle = {
  title: "Regulator issues first AI Act fine after market surveillance probe",
  url: "https://www.reuters.com/tech/ai-act-fine",
  outlet: "Reuters",
  date: "2026-11-27T10:00:00Z",
};
const LAWSUIT: FakeArticle = {
  title: "Families sue chatbot maker in class action over AI harms",
  url: "https://example-news.test/chatbot-class-action",
  outlet: "Example News",
  date: "2026-11-26T09:00:00Z",
};
const RULING: FakeArticle = {
  title: "Court ruling on AI liability lawsuit sets precedent",
  url: "https://court-news.test/ai-liability-ruling",
  outlet: "Court News",
  date: "2026-12-04T09:00:00Z",
};

const entry = (item: number, headline: string): FakeBriefing["entries"][number] => ({
  item,
  headline,
  happened: `What happened in item ${item}.`,
  why: `Why item ${item} matters.`,
  update: false,
  outlook: null,
});

const run = (now = MONDAY) => runNewsRadar({ trigger: "schedule", now, sleep: async () => {} });
const runRow = async () => (await db.select().from(newsRadarRuns).orderBy(newsRadarRuns.startedAt)).at(-1)!;
const itemByTitle = async (title: string) => (await db.select().from(newsRadarItems)).find((i) => i.title === title)!;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.stubEnv("DEPLOY_CONTEXT", "production");
  vi.stubEnv("ANTHROPIC_API_KEY", ANTHROPIC_API_KEY);
  await db.delete(newsRadarItems);
  await db.delete(newsRadarRuns);
  await db.delete(newsRadarSettings);
  await saveNewsRadarSettings({ ...DEFAULT_SETTINGS, recipient: GROUP }, "tech@example.com");
});

// Each test runs the whole weekly job two or three times, which is slow under coverage.
describe("the AI Summary", { timeout: 20_000 }, () => {
  it("tops the weekly email, labelled, linking only to the week's items, and is kept on the run", async () => {
    newsSources.googleNews(FINE, "AI Act");
    newsSources.googleNews(LAWSUIT, "lawsuit");
    anthropic.writes({
      enough: true,
      bottom_line: "A first AI Act fine is the main development this week.",
      entries: [entry(1, "First AI Act fine issued"), entry(7, "Invented story"), entry(2, "Families sue chatbot maker")],
      watch: [],
    });
    expect((await run()).email).toBe(EMAIL_SENT);

    const [email] = emails.to(GROUP);
    const summaryAt = email.html.indexOf(">AI Summary</p>");
    expect(summaryAt).toBeGreaterThan(-1);
    expect(summaryAt).toBeLessThan(email.html.indexOf("2 new items this week"));
    expect(email.html).toContain("Drafted by AI (Claude), without review, from the items listed below and any older ones the team marked Useful.");
    expect(email.html).toContain("A first AI Act fine is the main development this week.");
    expect(email.html).toContain("1. First AI Act fine issued");
    expect(email.html).toContain("2. Families sue chatbot maker");
    expect(email.html).not.toContain("Invented story");
    expect(email.html).toContain("AI Summary: drafted by Claude from the items below and those marked Useful; check the sources before relying on it.");

    const row = await runRow();
    expect(row.aiSummaryError).toBeNull();
    expect(row.aiSummary?.entries.map((e) => e.link.url)).toEqual([FINE.url, LAWSUIT.url]);
    expect(row.aiSummary).toMatchObject({ itemCount: 2, model: "claude-opus-5-5" });
    // The items Claude was given, best first.
    expect(anthropic.lastPrompt).toContain(`[1] ${FINE.title}\nOutlet: Reuters. Published: 2026-11-27.`);
    expect(anthropic.lastPrompt).toContain(`[2] ${LAWSUIT.title}`);
  });

  it("is made from the new items and those marked Useful since the last email, never a dismissed one", async () => {
    newsSources.googleNews(FINE, "AI Act");
    newsSources.googleNews(LAWSUIT, "lawsuit");
    await run();
    await setItemState((await itemByTitle(FINE.title)).id, "useful", "admin@example.com");
    // A run by hand in between finds an article that is then dismissed.
    newsSources.reset();
    const DISMISSED = { ...RULING, title: "AI liability lawsuit story nobody needs", url: "https://court-news.test/dismissed" };
    newsSources.googleNews(DISMISSED, "lawsuit");
    await runNewsRadar({ trigger: "manual", now: new Date("2026-12-03T06:00:00Z"), sleep: async () => {} });
    await setItemState((await itemByTitle(DISMISSED.title)).id, "dismissed", "admin@example.com");
    newsSources.googleNews(RULING, "lawsuit");
    anthropic.reset();

    await run(NEXT_MONDAY);
    const prompt = anthropic.lastPrompt;
    expect(prompt).toContain(`[1] ${RULING.title}`);
    expect(prompt).toContain(`[2] ${FINE.title}\nOutlet: Reuters. Published: 2026-11-27. Marked Useful by the team.`);
    expect(prompt).not.toContain(LAWSUIT.title);
    expect(prompt).not.toContain(DISMISSED.title);
  });

  it("leaves the email as it was, saying in a line it could not be made, when Claude fails", async () => {
    newsSources.googleNews(FINE, "AI Act");
    anthropic.failsWith(500, "api_error", "Overloaded", 2);
    expect((await run()).email).toBe(EMAIL_SENT);

    const [email] = emails.to(GROUP);
    expect(email.html).toContain("The AI Summary could not be made this week; the items are below as usual.");
    expect(email.html).not.toContain(">AI Summary</p>");
    expect(email.html).toContain(FINE.title);
    expect(email.subject).toBe("News radar: 1 new for the week of 30 Nov 2026");
    const row = await runRow();
    expect(row.aiSummary).toBeNull();
    expect(row.aiSummaryError).toBe("the Anthropic API answered 500: Overloaded");
  });

  it("is not tried when the sources left too little of the run's time, and the email still goes out", async () => {
    newsSources.googleNews(FINE, "AI Act");
    expect((await runNewsRadar({ trigger: "schedule", now: MONDAY, sleep: async () => {}, timeLimitMs: 10_000 })).email).toBe(EMAIL_SENT);
    expect(anthropic.requests).toEqual([]);
    expect(emails.to(GROUP)[0].html).toContain("The AI Summary could not be made this week");
    expect((await runRow()).aiSummaryError).toBe("the sources left too little of the run's time to make it");
  });

  it("is skipped quietly without ANTHROPIC_API_KEY even when the run is short of time", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    newsSources.googleNews(FINE, "AI Act");
    await runNewsRadar({ trigger: "schedule", now: MONDAY, sleep: async () => {}, timeLimitMs: 10_000 });
    expect(emails.to(GROUP)[0].html).not.toContain("AI Summary");
    expect(await runRow()).toMatchObject({ aiSummary: null, aiSummaryError: null });
  });

  it("records a refusal, and the email still goes out", async () => {
    newsSources.googleNews(FINE, "AI Act");
    anthropic.refuses("cyber");
    expect((await run()).email).toBe(EMAIL_SENT);
    expect(emails.to(GROUP)[0].html).toContain("The AI Summary could not be made this week");
    expect((await runRow()).aiSummaryError).toBe("Claude declined to write it (cyber)");
  });

  it("is skipped quietly without ANTHROPIC_API_KEY", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    newsSources.googleNews(FINE, "AI Act");
    expect((await run()).email).toBe(EMAIL_SENT);
    expect(anthropic.requests).toEqual([]);
    const [email] = emails.to(GROUP);
    expect(email.html).not.toContain("AI Summary");
    expect(email.html).toContain(FINE.title);
    expect(await runRow()).toMatchObject({ aiSummary: null, aiSummaryError: null });
  });

  it("is not made when no email goes out", async () => {
    newsSources.googleNews(FINE, "AI Act");
    await runNewsRadar({ trigger: "manual", now: MONDAY, sleep: async () => {} });
    vi.stubEnv("DEPLOY_CONTEXT", "");
    await run();
    expect(anthropic.requests).toEqual([]);
  });

  it("is not made when there is nothing new", async () => {
    newsSources.googleNews(FINE, "AI Act");
    await run();
    newsSources.reset();
    emails.reset();
    await run(NEXT_MONDAY);
    expect(anthropic.requests).toHaveLength(1);
    const [email] = emails.to(GROUP);
    expect(email.html).toContain("Nothing new this week.");
    expect(email.html).not.toContain("AI Summary");
  });
});
