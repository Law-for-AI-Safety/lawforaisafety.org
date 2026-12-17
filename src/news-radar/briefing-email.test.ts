import { describe, expect, it } from "vitest";
import { AI_SUMMARY_FAILED, AI_SUMMARY_FOOTER, AI_SUMMARY_LABEL, briefingFailedHtml, briefingHtml } from "./briefing-email";
import type { StoredBriefing } from "./briefing-types";

const link = (n: number) => ({ url: `https://news.test/${n}?a=1&b=2`, title: `Title ${n}`, outlet: `Outlet ${n}` });

const BRIEFING: StoredBriefing = {
  enough: true,
  bottomLine: "A court <b>ruled</b> on AI liability.",
  entries: [
    { headline: "Court rules on AI liability", happened: "A court ruled.", why: "It sets a precedent.", update: false, outlook: null, link: link(1) },
    {
      headline: "Commission consults on AI Act guidance",
      happened: "The Commission opened a consultation.",
      why: "LAIS could respond.",
      update: true,
      outlook: { text: "Guidance is published in spring.", likelihood: "likely", confidence: "moderate" },
      link: { ...link(2), outlet: "" },
    },
  ],
  watch: [{ date: "20 January 2027", what: "Consultation closes", link: link(2) }],
  itemCount: 12,
  model: "claude-opus-5-5",
  usage: { inputTokens: 4000, outputTokens: 3000, costUsd: 0.076 },
};

describe("briefingHtml", () => {
  const html = briefingHtml(BRIEFING);

  it("is labelled as an AI Summary, drafted by AI from the items below, with the footer", () => {
    expect(html).toContain(`>${AI_SUMMARY_LABEL}</p>`);
    expect(html).toContain("Drafted by AI (Claude), without review, from the items listed below and any older ones the team marked Useful.");
    expect(html).toContain(AI_SUMMARY_FOOTER);
  });

  it("gives the bottom line, the entries in order with their source, and what to watch, escaped", () => {
    expect(html).toContain("<strong>Bottom line.</strong> A court &lt;b&gt;ruled&lt;/b&gt; on AI liability.");
    expect(html.indexOf("1. Court rules on AI liability")).toBeLessThan(html.indexOf("2. Update: Commission consults on AI Act guidance"));
    expect(html).toContain('A court ruled. (<a href="https://news.test/1?a=1&amp;b=2" style="color:#9b1c1f;">Outlet 1</a>)');
    // An item without an outlet is named by its title.
    expect(html).toContain(">Title 2</a>");
    expect(html).toContain("<em>Outlook:</em> Guidance is published in spring. (likely; moderate confidence)");
    expect(html).toContain("<strong>What to watch</strong>");
    expect(html).toContain("20 January 2027: Consultation closes (");
  });

  it("leaves out the list and what to watch when there are none", () => {
    const short = briefingHtml({ ...BRIEFING, enough: false, bottomLine: "Too little this week.", entries: [], watch: [] });
    expect(short).toContain("Too little this week.");
    expect(short).not.toContain("<ul");
    expect(short).not.toContain("What to watch");
  });
});

describe("briefingFailedHtml", () => {
  it("says in a line that the summary could not be made", () => {
    expect(briefingFailedHtml()).toContain(AI_SUMMARY_FAILED);
  });
});
