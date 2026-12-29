/**
 * `npm run funding-budget -- <command>`: checks funding budget pages and fills a pitch page's
 * figures from its working page. The pages and their rules are described in the
 * `funding-budget` skill (.claude/skills/funding-budget/SKILL.md).
 *
 * The working page computes its figures with its own script, so it is run here in jsdom. The
 * pitch page has no script: its figures are written into the file, which keeps them readable
 * in a mail or file preview that doesn't run scripts.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { JSDOM, VirtualConsole } from "jsdom";

export const USAGE = `Usage: npm run -s funding-budget -- <command>

  check <working.html> [pitch.html]   Checks the working page's sums and input boxes, and that the
                                      pitch page's figures match it
  fill <working.html> <pitch.html>    Writes the working page's figures into the pitch page`;

/** The working page's tier names, and what the pitch page calls them. */
const PITCH_TIERS = { Minimum: "Lean", Recommended: "Proposed", Maximum: "Extended" };

/**
 * A page as its own script leaves it, with any error the script threw.
 * @param {string} html
 */
export function openWorking(html) {
  /** @type {string[]} */
  const errors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on("jsdomError", (error) => {
    // jsdom's CSS parser is older than some of the CSS here; only the script matters.
    if (error.type !== "css-parsing") errors.push(`Script error: ${error.cause?.message ?? error.message}`);
  });
  const { window } = new JSDOM(html, { runScripts: "dangerously", virtualConsole });
  if (!window.budget && !errors.length) errors.push("The page's script sets no window.budget; is this a working page?");
  return { window, errors };
}

const euros = (n) => `€${Math.round(n).toLocaleString("en-GB")}`;
/** The amount in a cell such as "€1,234", or 0 for "–". */
const amount = (text) => Number(text.replace(/[€,]/g, "").replace("–", "0"));
const sum = (rows) => [0, 1, 2].map((i) => rows.reduce((total, row) => total + row[i], 0));
const same = (a, b) => a.every((x, i) => x === b[i]);

/** What doesn't add up on the page as it is now shown. */
function sumProblems(window) {
  const { document, budget } = window;
  const problems = [];
  const figures = (row) => [...row.querySelectorAll("td.n")].map((cell) => amount(cell.textContent));
  let items = [];
  const allItems = [];
  const subtotals = [];
  let total = [NaN, NaN, NaN];
  for (const row of document.querySelectorAll("#items tr")) {
    const label = row.cells[0].firstChild.textContent;
    if (row.className === "i") {
      items.push(figures(row));
      allItems.push({ recurring: row.hasAttribute("data-recurring"), figures: figures(row) });
    } else if (row.className === "s") {
      if (!same(figures(row), sum(items))) problems.push(`"${label}" isn't the sum of its items`);
      subtotals.push(figures(row));
      items = [];
    } else if (row.className === "t") {
      total = figures(row);
      if (!same(total, sum(subtotals))) problems.push(`"${label}" isn't the sum of the subtotals`);
    } else if (row.className === "m") {
      if (!same(figures(row), total.map((x) => Math.round(x / 12)))) problems.push(`"${label}" isn't the total divided by 12`);
    }
  }
  const { v } = budget;
  if (!same([v.min, v.rec, v.max], total.map(euros))) problems.push("The figures in the text don't match the table's total");
  const recurring = sum(allItems.filter((item) => item.recurring).map((item) => item.figures))[1];
  if (v.y2 !== euros(recurring)) problems.push("Year two isn't the recurring items at the recommended level");
  const chart = [...document.querySelectorAll("#bars .tot")].map((tot) => tot.firstChild.textContent);
  if (!same(total.map(euros), chart)) problems.push("The chart's totals don't match the table's");
  for (const element of document.querySelectorAll("[data-v]")) {
    if (element.textContent !== v[element.dataset.v]) problems.push(`Nothing fills data-v="${element.dataset.v}"`);
  }
  return problems;
}

/**
 * Everything wrong with a working page: its sums as it opens and after changing each input box,
 * and any box that changes nothing.
 * @param {string} html
 * @returns {string[]}
 */
export function checkWorking(html) {
  const { window, errors } = openWorking(html);
  if (errors.length) return errors;
  const { document } = window;
  const problems = sumProblems(window);
  // The figures as well as the table, since a box may change only year two.
  const shown = () => document.getElementById("items").textContent + JSON.stringify(window.budget);
  for (const input of document.querySelectorAll("input")) {
    const name = input.dataset.in ?? input.outerHTML;
    const set = (value) => {
      input.value = value;
      input.dispatchEvent(new window.Event("input", { bubbles: true }));
    };
    const original = input.value;
    const before = shown();
    let changed = false;
    // The last is far higher, for a price that is flat up to some number.
    for (const value of [0, Number(original) * 2 + 1, Number(original) * 100 + 1]) {
      set(String(value));
      changed ||= shown() !== before;
      problems.push(...sumProblems(window).map((problem) => `After changing "${name}": ${problem}`));
    }
    if (!changed) problems.push(`Changing the "${name}" box changes nothing`);
    set(original);
  }
  return [...new Set([...problems, ...errors])];
}

/**
 * The pitch page with its figures, chart and year table taken from the working page.
 * @param {string} workingHtml
 * @param {string} pitchHtml
 * @returns {string}
 */
export function fillPitch(workingHtml, pitchHtml) {
  const { window, errors } = openWorking(workingHtml);
  if (errors.length) throw new Error(errors.join("\n"));
  const { v, years } = window.budget;
  const dom = new JSDOM(pitchHtml);
  const { document } = dom.window;
  const part = (id) => {
    const element = document.getElementById(id);
    if (!element) throw new Error(`The pitch page has no element with id="${id}"`);
    return element;
  };

  for (const element of document.querySelectorAll("[data-v]")) {
    const figure = v[element.dataset.v];
    if (figure === undefined) throw new Error(`The working page has no figure called "${element.dataset.v}"`);
    element.textContent = figure;
  }
  part("legend").innerHTML = window.document.getElementById("legend").innerHTML;
  part("bars").innerHTML = window.document.getElementById("bars").innerHTML;
  for (const row of part("bars").children) {
    const name = row.querySelector("b");
    row.classList.toggle("rec", name.textContent === "Recommended");
    name.textContent = PITCH_TIERS[name.textContent] ?? name.textContent;
  }

  const tableRow = (label, year1, year2, className) => {
    const row = part("years").insertRow();
    if (className) row.className = className;
    row.insertCell().textContent = label;
    for (const n of [year1, year2]) {
      const cell = row.insertCell();
      cell.className = "n";
      cell.textContent = n ? euros(n) : "–";
    }
    row.after("\n");
  };
  part("years").textContent = "\n";
  for (const { name, year1, year2 } of years) tableRow(name, year1, year2);
  const year1 = years.reduce((total, group) => total + group.year1, 0);
  const year2 = years.reduce((total, group) => total + group.year2, 0);
  tableRow("Total", year1, year2, "t");
  tableRow("Per month", year1 / 12, year2 / 12, "m");

  // The parser moves whitespace after </body> inside it; without this each fill would add a line.
  return dom.serialize().replace(/\s*<\/body>\s*<\/html>\s*$/, "\n</body>\n</html>\n");
}

/**
 * Where a pitch page's figures differ from the working page's.
 * @param {string} workingHtml
 * @param {string} pitchHtml
 * @returns {string[]}
 */
export function checkPitch(workingHtml, pitchHtml) {
  const wanted = new JSDOM(fillPitch(workingHtml, pitchHtml)).window.document;
  const actual = new JSDOM(pitchHtml).window.document;
  const text = (element) => element.textContent.replace(/\s+/g, " ").trim();
  const problems = [];
  const wantedFigures = wanted.querySelectorAll("[data-v]");
  actual.querySelectorAll("[data-v]").forEach((element, i) => {
    if (text(element) !== text(wantedFigures[i])) {
      problems.push(`Pitch figure "${element.dataset.v}" is "${text(element)}", but the working page says "${text(wantedFigures[i])}"`);
    }
  });
  for (const id of ["legend", "bars", "years"]) {
    const html = (page) => page.getElementById(id).innerHTML.replace(/>\s+/g, ">").replace(/\s+</g, "<").trim();
    if (html(actual) !== html(wanted)) problems.push(`Pitch #${id} doesn't match the working page`);
  }
  return problems;
}

/** Template text nobody has replaced yet, such as "[date]" or "Example item A". */
export function placeholders(html) {
  const { document } = openWorking(html).window;
  document.querySelectorAll("script, style").forEach((element) => element.remove());
  return [...new Set(document.documentElement.textContent.match(/\[[^\]]+\]|Example (topic|group|item)( [A-Z](?![a-z]))?/g) ?? [])];
}

/**
 * Runs one command and returns the exit code.
 * @param {string[]} args
 * @param {(line: string) => void} print
 */
export function main(args, print) {
  const [command, workingFile, pitchFile] = args;
  const known = (command === "check" && workingFile) || (command === "fill" && pitchFile);
  if (!known || args.length > 3) {
    print(USAGE);
    return 2;
  }
  try {
    const working = readFileSync(workingFile, "utf8");
    const pitch = pitchFile && readFileSync(pitchFile, "utf8");
    const problems = checkWorking(working);
    if (command === "check" && pitch && !problems.length) problems.push(...checkPitch(working, pitch));
    if (problems.length) {
      problems.forEach((problem) => print(`✗ ${problem}`));
      return 1;
    }
    if (command === "fill") {
      writeFileSync(pitchFile, fillPitch(working, pitch));
      print(`Filled ${pitchFile} from ${workingFile}`);
      return 0;
    }
    print(pitch ? "✓ The sums and input boxes work, and the pitch matches" : "✓ The sums and input boxes work");
    for (const [file, html] of [[workingFile, working], [pitchFile, pitch]]) {
      const left = html ? placeholders(html) : [];
      if (left.length) print(`${file} still has template text to replace: ${left.join(", ")}`);
    }
    return 0;
  } catch (error) {
    print(`✗ ${error.message}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2), console.log);
}
