import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "./defaults";
import { parseFeedLine, parseSettings, topicId } from "./settings";

const valid = { topics: [{ id: "a", name: "A", queries: ["q"], include: ["k"], require: [], exclude: [] }], feeds: [], trustedOutlets: [], recipient: "" };

describe("parseSettings", () => {
  it("accepts the defaults", () => {
    expect(parseSettings(DEFAULT_SETTINGS)).toEqual({ ok: true, settings: DEFAULT_SETTINGS });
  });

  it("trims lists, drops blanks and repeats, and lower-cases the recipient", () => {
    const result = parseSettings({
      topics: [{ id: "", name: " New topic ", queries: [" q ", "", "q"], include: ["k"], require: [], exclude: [""] }],
      feeds: ["  ", " EDRi   https://edri.org/feed/ ", { name: "EDRi again", url: "https://edri.org/feed/" }],
      trustedOutlets: ["Reuters", " "],
      recipient: " Group@Example.org ",
    });
    expect(result).toEqual({
      ok: true,
      settings: {
        topics: [{ id: "new-topic", name: "New topic", queries: ["q"], include: ["k"], require: [], exclude: [] }],
        feeds: [{ name: "EDRi", url: "https://edri.org/feed/" }],
        trustedOutlets: ["Reuters"],
        recipient: "group@example.org",
      },
    });
  });

  it.each([
    [{ ...valid, topics: [] }, "Keep at least one topic."],
    [{ ...valid, topics: [{ ...valid.topics[0], name: " " }] }, "Give each topic a name."],
    [{ ...valid, topics: [{ ...valid.topics[0], queries: [""] }] }, "Give each topic at least one search term."],
    [{ ...valid, topics: [{ ...valid.topics[0], include: [] }] }, "Give each topic at least one include keyword."],
    [{ ...valid, recipient: "not an address" }, "The recipient must be an email address."],
    [{ ...valid, topics: [valid.topics[0], valid.topics[0]] }, "Two topics have the same id."],
    [{ ...valid, trustedOutlets: ["x".repeat(200)] }, "Keep each entry under 120 characters."],
    [{ ...valid, feeds: Array.from({ length: 41 }, (_, i) => `Feed https://feeds.test/${i}.xml`) }, "Keep to 40 feeds."],
    [{ ...valid, feeds: ["https://edri.org/feed/"] }, "Give each feed the outlet's name before its address: https://edri.org/feed/"],
  ])("refuses %j", (input, problem) => {
    expect(parseSettings(input)).toEqual({ ok: false, problem });
  });
});

describe("trusted outlets", () => {
  it("allows up to 100", () => {
    const outlets = (n: number) => Array.from({ length: n }, (_, i) => `Outlet ${i}`);
    expect(parseSettings({ ...valid, trustedOutlets: outlets(100) })).toMatchObject({ ok: true });
    expect(parseSettings({ ...valid, trustedOutlets: outlets(101) })).toEqual({ ok: false, problem: "Keep each list to 100 entries." });
  });
});

describe("parseFeedLine", () => {
  it("takes the address from the end of the line and the outlet's name from the rest", () => {
    expect(parseFeedLine("European Parliament (IMCO) https://www.europarl.europa.eu/rss/committee/imco/en.xml")).toEqual({
      name: "European Parliament (IMCO)",
      url: "https://www.europarl.europa.eu/rss/committee/imco/en.xml",
    });
    expect(parseFeedLine("   ")).toBeNull();
  });

  it("says what is wrong with a line it cannot read", () => {
    expect(parseFeedLine("EDRi edri.org/feed")).toBe("Put each feed's address, starting https://, at the end of its line: EDRi edri.org/feed");
    expect(parseFeedLine("EDRi https://")).toBe("Put each feed's address, starting https://, at the end of its line: EDRi https://");
    expect(parseFeedLine("EDRi http://edri.org/feed/")).toBe("Put each feed's address, starting https://, at the end of its line: EDRi http://edri.org/feed/");
    for (const url of ["https://169.254.169.254/latest", "https://[::1]/feed", "https://localhost:3000/feed", "https://intranet/feed", "https://db.internal/feed", "https://0x7f000001/"]) {
      expect(parseFeedLine(`Inside ${url}`)).toBe(`Give each feed's address by the outlet's domain name: ${url}`);
    }
    expect(parseFeedLine(`${"x".repeat(121)} https://edri.org/feed/`)).toBe("Keep each outlet's name under 120 characters.");
    expect(parseFeedLine(`EDRi https://edri.org/${"x".repeat(500)}`)).toBe("Keep each feed's address under 500 characters.");
  });
});

describe("topicId", () => {
  it("makes a unique id from the name", () => {
    expect(topicId("GDPR & AI!", new Set())).toBe("gdpr-ai");
    expect(topicId("GDPR & AI!", new Set(["gdpr-ai", "gdpr-ai-2"]))).toBe("gdpr-ai-3");
    expect(topicId("¡¡", new Set())).toBe("topic");
  });
});
