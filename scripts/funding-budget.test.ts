import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { USAGE, checkPitch, checkWorking, fillPitch, main, openWorking, placeholders } from "./funding-budget.mjs";

/** The funding budget command, run on the skill's own templates and on broken copies of them. */

const TEMPLATES = ".claude/skills/funding-budget/templates";
const working = fs.readFileSync(`${TEMPLATES}/working.html`, "utf8");
const pitch = fs.readFileSync(`${TEMPLATES}/pitch.html`, "utf8");

/** The page with one piece of its source changed, failing if that piece isn't there. */
function edit(html: string, from: string, to: string) {
  expect(html).toContain(from);
  return html.replace(from, () => to);
}

describe("the templates", () => {
  it("add up, and match each other", () => {
    expect(checkWorking(working)).toEqual([]);
    expect(checkPitch(working, pitch)).toEqual([]);
  });

  it("share one block of CSS", () => {
    const shared = (html: string) => html.slice(html.indexOf("/* Shared"), html.indexOf("/* This page only"));
    expect(shared(working)).toContain("--teal");
    expect(shared(pitch)).toBe(shared(working));
  });
});

describe("checkWorking", () => {
  it.each([
    ["a subtotal", "sums.forEach((s, i) => put(`g${i}`, s));", "sums.forEach((s, i) => put(`g${i}`, s.map(x => x + 1)));", `"Example group A subtotal" isn't the sum of its items`],
    ["the total", 'put("total", year1);', 'put("total", year1.map(x => x + 1));', `"Total, year one" isn't the sum of the subtotals`],
    ["the monthly figure", "year1.map(x => x / 12)", "year1.map(x => x / 10)", `"Per month" isn't the total divided by 12`],
    ["year two", "g.rows.filter(r => r.recurring)", "g.rows", "Year two isn't the recurring items at the recommended level"],
    ["the chart", "${eur(year1[i])}<small>", "${eur(year1[i] + 1)}<small>", "The chart's totals don't match the table's"],
    ["a figure in the text", 'data-v="recK"', 'data-v="recX"', 'Nothing fills data-v="recX"'],
    ["an input box", 'data-in="people"', 'data-in="persons"', `Changing the "persons" box changes nothing`],
  ])("reports a fault in %s", (_name, from, to, problem) => {
    expect(checkWorking(edit(working, from, to))).toContain(problem);
  });

  it("reports a figure that goes wrong only once a box is changed", () => {
    const stuck = edit(working, 'put("total", year1);', 'if (S.rate === 100) put("total", year1);');
    expect(checkWorking(stuck)).toContain(`After changing "rate": "Total, year one" isn't the sum of the subtotals`);
  });

  it("passes a box that changes only a price band well above its starting value", () => {
    const band = edit(working, "[0, S.people, S.people].map(p => p * 10 * 12 * VAT)", "[0, 1, 1].map(p => p * (S.people > 20 ? 2000 : 1000))");
    expect(checkWorking(band)).toEqual([]);
  });

  it("reports a script error, and a page that isn't a working page", () => {
    expect(checkWorking(edit(working, "const VAT = 1.21;", "nonsense();"))).toEqual(["Script error: nonsense is not defined"]);
    expect(checkWorking(pitch)).toEqual(["The page's script sets no window.budget; is this a working page?"]);
  });
});

describe("the working page", () => {
  const filled = (html: string) => openWorking(fillPitch(html, pitch)).window.document;
  const table = (html: string) => openWorking(html).window.document;

  it("shows quarter days as they are priced", () => {
    const row = table(edit(working, "() => [2, 3, 4]", "() => [0.25, 3, 4]")).getElementById("r0-calc");
    expect(row?.textContent).toContain("0.25 / 3 / 4 days");
  });

  it("counts contingency only when it is a row in the table", () => {
    const without = edit(edit(working, "[...build, contingency]", "[...build]"), 'data-in="cont"', "disabled");
    expect(filled(without).querySelector('[data-v="cont"]')?.textContent).toBe("€0");
  });

  it("works with a rate in euros and no assumption boxes", () => {
    let euros = edit(working, "const GBP = 1.2;", "");
    euros = edit(euros, "S.rate * GBP", "S.rate");
    euros = edit(euros, "gbp: `€${GBP}`, ", "");
    euros = edit(euros, ': £1 = <span data-v="gbp"></span>', "");
    euros = euros.replace(/<div class="ctl">[\s\S]*?<\/div>/, "");
    expect(euros).not.toContain("<input");
    expect(checkWorking(euros)).toEqual([]);
  });

  it("copes with quotes and angle brackets in a group's name", () => {
    const name = 'The "Ask" <tool>';
    const page = filled(edit(working, '"Example group A"', JSON.stringify(name)));
    expect(page.querySelector("#legend span")?.textContent).toBe(name);
    expect(page.querySelector("#bars .bar div")?.getAttribute("title")).toMatch(`${name}: €`);
    expect(page.querySelector("#years td")?.textContent).toBe(name);
  });
});

describe("the pitch page", () => {
  const dearer = edit(working, "rate: 100", "rate: 200");

  it("takes its figures from the working page and keeps its own text", () => {
    const filled = fillPitch(dearer, edit(pitch, "[outcome]", "help more people"));
    expect(filled).toContain("a year to help more people");
    expect(filled).toContain('<div class="row rec"><b>Proposed</b>');
    expect(checkPitch(dearer, filled)).toEqual([]);
    expect(fillPitch(dearer, filled)).toBe(filled);
  });

  it("is reported when its figures, chart or table are out of date", () => {
    const problems = checkPitch(dearer, pitch).join("\n");
    expect(problems).toContain('Pitch figure "rec" is');
    expect(problems).toContain("Pitch #bars doesn't match");
    expect(problems).toContain("Pitch #years doesn't match");
  });

  it("can't use a figure the working page lacks, or do without a part that is filled in", () => {
    expect(() => fillPitch(working, edit(pitch, 'data-v="recK"', 'data-v="recX"'))).toThrow('no figure called "recX"');
    expect(() => fillPitch(working, edit(pitch, 'id="years"', 'id="table"'))).toThrow('no element with id="years"');
    expect(() => fillPitch(pitch, pitch)).toThrow("is this a working page?");
  });
});

it("lists the template text still to replace", () => {
  expect(placeholders(working)).toEqual(expect.arrayContaining(["[date]", "Example item A", "Example group A"]));
  expect(placeholders("<script>window.budget = {}</script><p>All written.</p>")).toEqual([]);
});

describe("the command", () => {
  let dir: string;
  let lines: string[];
  const run = (...args: string[]) => main(args, (line: string) => lines.push(line));
  const file = (name: string, html: string) => {
    const at = path.join(dir, name);
    fs.writeFileSync(at, html);
    return at;
  };

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "funding-budget-"));
    lines = [];
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("reports an out-of-date pitch, fills it, then passes it", () => {
    const from = file("a.html", edit(working, "rate: 100", "rate: 200"));
    const to = file("b.html", pitch);
    expect(run("check", from, to)).toBe(1);
    expect(lines.join("\n")).toContain("✗ Pitch figure");
    expect(run("fill", from, to)).toBe(0);
    expect(run("check", from, to)).toBe(0);
    expect(run("check", from)).toBe(0);
  });

  it("doesn't fill a pitch from a page that doesn't add up", () => {
    const to = file("b.html", pitch);
    expect(run("fill", file("a.html", edit(working, "year1.map(x => x / 12)", "year1.map(x => x / 10)")), to)).toBe(1);
    expect(fs.readFileSync(to, "utf8")).toBe(pitch);
  });

  it("explains itself when called wrongly", () => {
    expect(run()).toBe(2);
    expect(run("fill", "only-one.html")).toBe(2);
    expect(lines).toEqual([USAGE, USAGE]);
    expect(run("check", path.join(dir, "missing.html"))).toBe(1);
    expect(lines.at(-1)).toContain("no such file");
  });
});
