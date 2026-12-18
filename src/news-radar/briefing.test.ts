import { beforeEach, describe, expect, it, vi } from "vitest";
import { anthropic, ANTHROPIC_API_KEY, type FakeBriefing } from "../../test/fakes/anthropic";
import { BRIEFING_MAX_ITEMS, BRIEFING_MODEL, makeBriefing, type BriefingItem } from "./briefing";

const NOW = new Date("2026-12-14T06:00:00Z");

const item = (n: number, over: Partial<BriefingItem> = {}): BriefingItem => ({
  title: `Court hears AI liability claim ${n}`,
  url: `https://news.test/${n}`,
  outlet: `Outlet ${n}`,
  snippet: `Snippet ${n}`,
  publishedAt: new Date("2026-12-10T00:00:00Z"),
  firstSeenAt: NOW,
  state: "new",
  ...over,
});

const entry = (n: number, headline = `Headline ${n}`): FakeBriefing["entries"][number] => ({
  item: n,
  headline,
  happened: `Thing ${n} happened.`,
  why: `It matters ${n}.`,
  update: false,
  outlook: null,
});

const briefing = (over: Partial<FakeBriefing> = {}): FakeBriefing => ({
  enough: true,
  bottom_line: "The week's main development.",
  entries: [entry(1), entry(2)],
  watch: [],
  ...over,
});

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", ANTHROPIC_API_KEY);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("makeBriefing", () => {
  it("makes nothing, and calls nobody, without ANTHROPIC_API_KEY", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await makeBriefing([item(1), item(2)], NOW)).toBeNull();
    expect(anthropic.requests).toEqual([]);
  });

  it("makes nothing when there are no items to brief", async () => {
    expect(await makeBriefing([item(1, { state: "dismissed" })], NOW)).toBeNull();
    expect(anthropic.requests).toEqual([]);
  });

  it("asks Claude Opus 5.5 for a structured briefing, with a fallback on refusal", async () => {
    anthropic.writes(briefing());
    await makeBriefing([item(1), item(2)], NOW);
    const [{ body, headers }] = anthropic.requests;
    expect(body).toMatchObject({
      model: BRIEFING_MODEL,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium", format: { type: "json_schema" } },
      fallbacks: "default",
    });
    expect(headers.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    expect(body.system).toContain("Use only facts stated in the items");
  });

  it("asks for a briefing ranked by large-scale and catastrophic AI risk, not everyday harms", async () => {
    anthropic.writes(briefing());
    await makeBriefing([item(1), item(2)], NOW);
    const { system } = anthropic.requests[0].body;
    const priorities = [
      "Frontier and general-purpose AI models with systemic risk",
      "Loss of control over AI systems, and dangerous capabilities",
      "Compute governance",
      "International red lines and treaties",
      "Liability and remedies for large-scale or catastrophic harm",
      "AI companies' safety commitments",
    ].map((p) => system.indexOf(p));
    expect(priorities.every((i) => i > 0)).toBe(true);
    expect(priorities).toEqual([...priorities].sort((a, b) => a - b));
    expect(system).toContain("address large-scale AI risks and advance AI safety");
    expect(system).toContain("go in only when they set a precedent that bears on governing frontier AI");
    expect(system).toContain("how it bears on preventing large-scale or catastrophic harm from AI");
    expect(system).toContain("Item numbers go only in the item field, never in the text.");
  });

  it("sends each item's title, outlet, date, snippet and triage, numbered, and never a dismissed one", async () => {
    anthropic.writes(briefing());
    await makeBriefing([item(1), item(2, { state: "dismissed", title: "Dismissed story" }), item(3, { state: "useful", publishedAt: null, outlet: "" })], NOW);
    const prompt = anthropic.lastPrompt;
    expect(prompt).toContain("today is 2026-12-14");
    expect(prompt).toContain("[1] Court hears AI liability claim 1\nOutlet: Outlet 1. Published: 2026-12-10.\nSnippet: Snippet 1");
    expect(prompt).toContain("[2] Court hears AI liability claim 3\nOutlet: unknown. Published: unknown. Marked Useful by the team.");
    expect(prompt).not.toContain("Dismissed story");
  });

  it(`sends at most ${BRIEFING_MAX_ITEMS} items`, async () => {
    anthropic.writes(briefing());
    await makeBriefing(Array.from({ length: BRIEFING_MAX_ITEMS + 5 }, (_, i) => item(i + 1)), NOW);
    expect(anthropic.lastPrompt).toContain(`[${BRIEFING_MAX_ITEMS}] `);
    expect(anthropic.lastPrompt).not.toContain(`[${BRIEFING_MAX_ITEMS + 1}] `);
  });

  it("links each entry to the item it names, and drops entries naming no item, or one already used", async () => {
    anthropic.writes(
      briefing({
        entries: [
          { ...entry(2), outlook: { text: "A ruling follows.", likelihood: "likely", confidence: "moderate" } },
          entry(9, "Invented"),
          entry(0, "Zero"),
          entry(2, "Twice"),
          entry(1),
        ],
        watch: [
          { item: 1, date: "20 January 2027", what: "Consultation closes" },
          { item: 7, date: "1 March 2027", what: "Invented deadline" },
        ],
      }),
    );
    const result = await makeBriefing([item(1), item(2)], NOW);
    expect(result).toMatchObject({ ok: true });
    if (!result?.ok) throw new Error("expected a briefing");
    expect(result.briefing.entries.map((e) => [e.headline, e.link.url])).toEqual([
      ["Headline 2", "https://news.test/2"],
      ["Headline 1", "https://news.test/1"],
    ]);
    expect(result.briefing.entries[0].outlook).toEqual({ text: "A ruling follows.", likelihood: "likely", confidence: "moderate" });
    expect(result.briefing.watch).toEqual([{ date: "20 January 2027", what: "Consultation closes", link: { url: "https://news.test/1", title: item(1).title, outlet: "Outlet 1" } }]);
    expect(result.briefing).toMatchObject({ enough: true, bottomLine: "The week's main development.", itemCount: 2, model: "claude-opus-5-5" });
    expect(result.briefing.usage).toEqual({ inputTokens: 4000, outputTokens: 3000, costUsd: 0.076 });
  });

  it("never links to an item whose address is not a web address", async () => {
    anthropic.writes(briefing({ entries: [entry(1), entry(2)] }));
    const result = await makeBriefing([item(1, { url: "javascript:alert(1)" }), item(2)], NOW);
    expect(result?.ok && result.briefing.entries.map((e) => e.link.url)).toEqual(["https://news.test/2"]);
  });

  it("keeps at most five entries and four dates to watch", async () => {
    const watch = Array.from({ length: 6 }, (_, i) => ({ item: i + 1, date: `${i + 1} Feb 2027`, what: "Deadline" }));
    anthropic.writes(briefing({ entries: Array.from({ length: 7 }, (_, i) => entry(i + 1)), watch }));
    const result = await makeBriefing(Array.from({ length: 7 }, (_, i) => item(i + 1)), NOW);
    expect(result?.ok && [result.briefing.entries.length, result.briefing.watch.length]).toEqual([5, 4]);
  });

  it("says briefly when there is too little to brief, without entries", async () => {
    anthropic.writes(briefing({ enough: false, bottom_line: "Only one minor item this week.", entries: [entry(1)] }));
    const result = await makeBriefing([item(1)], NOW);
    expect(result?.ok && result.briefing).toMatchObject({ enough: false, bottomLine: "Only one minor item this week.", entries: [], watch: [] });
  });

  it("fails when no entry names one of the items", async () => {
    anthropic.writes(briefing({ entries: [entry(5), entry(6)] }));
    expect(await makeBriefing([item(1), item(2)], NOW)).toEqual({ ok: false, reason: "none of the summary's entries named one of this week's items" });
  });

  it("fails, saying why, when Claude declines", async () => {
    anthropic.refuses("cyber");
    expect(await makeBriefing([item(1), item(2)], NOW)).toEqual({ ok: false, reason: "Claude declined to write it (cyber)" });
  });

  it("fails when Claude runs out of room", async () => {
    anthropic.answersWith('{"enough": true, "bottom_line": "Cut', "max_tokens");
    expect(await makeBriefing([item(1), item(2)], NOW)).toEqual({ ok: false, reason: "Claude ran out of room before finishing it" });
  });

  it("fails when the answer is not a briefing", async () => {
    anthropic.answersWith("Here is your briefing: it was a busy week.");
    expect(await makeBriefing([item(1), item(2)], NOW)).toEqual({ ok: false, reason: "Claude's answer was not a valid summary" });
  });

  it("fails when the answer is JSON of the wrong shape", async () => {
    anthropic.answersWith(JSON.stringify({ enough: true }));
    expect(await makeBriefing([item(1), item(2)], NOW)).toEqual({ ok: false, reason: "Claude's answer was not a valid summary" });
  });

  it("gives up after its time limit, trying once more first, and says how long it waited in all", async () => {
    anthropic.hangs(2);
    const result = await makeBriefing([item(1), item(2)], NOW, { attemptMs: 20 });
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/^Claude did not answer in time \(2 tries, \d+ms in all\)$/) });
    expect(anthropic.requests).toHaveLength(2);
  });

  it("tries once more after a server error, and succeeds", async () => {
    anthropic.failsWith(529, "overloaded_error", "Overloaded");
    anthropic.writes(briefing());
    expect(await makeBriefing([item(1), item(2)], NOW)).toMatchObject({ ok: true });
    expect(anthropic.requests).toHaveLength(2);
    // The SDK's own retries are off: its waits between attempts are not bounded by the deadline.
    expect(anthropic.requests[1].headers.get("x-stainless-retry-count")).toBe("0");
  });

  it("does not retry what another try would not fix", async () => {
    anthropic.failsWith(400, "invalid_request_error", "Bad");
    anthropic.writes(briefing());
    expect(await makeBriefing([item(1), item(2)], NOW)).toMatchObject({ ok: false });
    expect(anthropic.requests).toHaveLength(1);
  });

  it("makes no attempt that could not finish by the deadline, and no second one without time for it", async () => {
    expect(await makeBriefing([item(1), item(2)], NOW, { deadline: Date.now() + 10_000 })).toEqual({
      ok: false,
      reason: "the sources left too little of the run's time to make it",
    });
    expect(anthropic.requests).toEqual([]);
    anthropic.hangs(2);
    const result = await makeBriefing([item(1), item(2)], NOW, { deadline: Date.now() + 60, attemptMs: 50 });
    expect(result).toMatchObject({ ok: false, reason: expect.stringMatching(/^Claude did not answer in time \(1 try, /) });
    expect(anthropic.requests).toHaveLength(1);
  });

  it("still makes nothing without a key or items, however little time is left", async () => {
    expect(await makeBriefing([], NOW, { deadline: Date.now() })).toBeNull();
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await makeBriefing([item(1)], NOW, { deadline: Date.now() })).toBeNull();
  });

  it("says why the API turned it away", async () => {
    anthropic.failsWith(400, "invalid_request_error", "Your credit balance is too low");
    expect(await makeBriefing([item(1), item(2)], NOW)).toEqual({ ok: false, reason: "the Anthropic API answered 400: Your credit balance is too low" });
    anthropic.failsWith(429, "rate_limit_error");
    expect(await makeBriefing([item(1), item(2)], NOW)).toEqual({ ok: false, reason: "the Anthropic API turned the request away as over a rate or spend limit" });
    vi.stubEnv("ANTHROPIC_API_KEY", "wrong-key");
    expect(await makeBriefing([item(1), item(2)], NOW)).toEqual({ ok: false, reason: "the Anthropic API refused the key (ANTHROPIC_API_KEY)" });
  });

  it("says when the API cannot be reached, after trying twice", async () => {
    anthropic.unreachable();
    anthropic.unreachable();
    expect(await makeBriefing([item(1), item(2)], NOW)).toEqual({ ok: false, reason: "the Anthropic API could not be reached" });
  });
});
