import { describe, expect, it } from "vitest";
import { decodeEntities, isFeed, parseFeed, parseRss, plainText } from "./rss";

describe("parseRss", () => {
  it("reads each item's fields, CDATA and entities included", () => {
    const xml = `<rss><channel><title>x</title>
      <item><title><![CDATA[AI & the law]]></title><link>https://a.test/1</link><pubDate>Mon, 23 Nov 2026 09:00:00 GMT</pubDate>
        <description>&lt;p&gt;Hello &amp;amp; welcome&lt;/p&gt;</description><source url="https://www.a.test">A &amp; B</source></item>
      <item><title>No link</title></item>
      <item><title>Bad date</title><link>https://a.test/2</link><pubDate>someday</pubDate></item>
    </channel></rss>`;
    expect(parseRss(xml)).toEqual([
      { title: "AI & the law", link: "https://a.test/1", pubDate: new Date("2026-11-23T09:00:00Z"), description: "Hello & welcome", source: "A & B", sourceUrl: "https://www.a.test" },
      { title: "Bad date", link: "https://a.test/2", pubDate: null, description: "", source: "", sourceUrl: "" },
    ]);
  });

  it("reads Atom entries: the alternate link, the published date (or else updated), the summary (or else content)", () => {
    const xml = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>x</title>
      <entry><title type="html">AI &amp;amp; liability</title><link rel="self" href="https://a.test/self"/><link rel="alternate" href="https://a.test/1?a=1&amp;b=2"/>
        <published>2026-11-23T09:00:00Z</published><updated>2026-11-24T09:00:00Z</updated><summary type="html">&lt;p&gt;Summary&lt;/p&gt;</summary></entry>
      <entry><title>Only updated</title><link href="https://a.test/2"/><updated>2026-11-24T09:00:00Z</updated><content type="html">&lt;b&gt;Body&lt;/b&gt;</content></entry>
      <entry><title>No date</title><link href="https://a.test/3"/><published>someday</published></entry>
      <entry><title>No link</title><link rel="replies" href="https://a.test/r"/></entry>
    </feed>`;
    expect(parseFeed(xml)).toEqual([
      { title: "AI & liability", link: "https://a.test/1?a=1&b=2", pubDate: new Date("2026-11-23T09:00:00Z"), description: "Summary", source: "", sourceUrl: "" },
      { title: "Only updated", link: "https://a.test/2", pubDate: new Date("2026-11-24T09:00:00Z"), description: "Body", source: "", sourceUrl: "" },
      { title: "No date", link: "https://a.test/3", pubDate: null, description: "", source: "", sourceUrl: "" },
    ]);
  });

  it("reads an RSS feed as RSS, and tells a feed from a web page", () => {
    expect(parseFeed(`<rss><channel><item><title>T</title><link>https://a.test/1</link></item></channel></rss>`)).toHaveLength(1);
    expect([isFeed("<rss version=\"2.0\">"), isFeed("<feed xmlns=\"x\">"), isFeed("<rdf:RDF>"), isFeed("<html><body>Just a moment</body></html>")]).toEqual([true, true, true, false]);
  });

  it("decodes numeric entities and leaves unknown ones", () => {
    expect(decodeEntities("&#8217;&#x2019;&bogus;&#0;")).toBe("’’&bogus;&#0;");
    expect(plainText("<b>a</b>&nbsp;b")).toBe("a b");
  });
});
