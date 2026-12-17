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
      <entry><title>Single quotes</title><link rel='enclosure' href='https://a.test/a.mp3'/><link rel='alternate' href='https://a.test/4'/></entry>
    </feed>`;
    expect(parseFeed(xml)).toEqual([
      { title: "AI & liability", link: "https://a.test/1?a=1&b=2", pubDate: new Date("2026-11-23T09:00:00Z"), description: "Summary", source: "", sourceUrl: "" },
      { title: "Only updated", link: "https://a.test/2", pubDate: new Date("2026-11-24T09:00:00Z"), description: "Body", source: "", sourceUrl: "" },
      { title: "No date", link: "https://a.test/3", pubDate: null, description: "", source: "", sourceUrl: "" },
      { title: "Single quotes", link: "https://a.test/4", pubDate: null, description: "", source: "", sourceUrl: "" },
    ]);
  });

  it("reads an RSS feed as RSS, even one that quotes Atom, with dc:date for a date", () => {
    const rss = `<?xml version="1.0"?><!-- a comment --><rss><channel><item><title>T</title><link>https://a.test/1</link><dc:date>2026-11-23T09:00:00Z</dc:date>
      <description>&lt;pre&gt;&amp;lt;feed xmlns="http://www.w3.org/2005/Atom"&amp;gt;&lt;/pre&gt;</description></item></channel></rss>`;
    expect(parseFeed(rss)).toMatchObject([{ title: "T", pubDate: new Date("2026-11-23T09:00:00Z") }]);
  });

  it("tells a feed from a web page by its first element", () => {
    expect([isFeed("<?xml version=\"1.0\"?>\n<rss version=\"2.0\">"), isFeed("<feed xmlns=\"x\">"), isFeed("<rdf:RDF>"), isFeed("<!DOCTYPE html><html><body><rss></rss></body></html>")]).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  it("decodes numeric entities and leaves unknown ones", () => {
    expect(decodeEntities("&#8217;&#x2019;&bogus;&#0;")).toBe("’’&bogus;&#0;");
    expect(plainText("<b>a</b>&nbsp;b")).toBe("a b");
  });
});
