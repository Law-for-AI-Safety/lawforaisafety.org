---
name: funding-budget
description: Makes and checks the budget pages for funding applications, as self-contained HTML files in local-docs/. Use when asked for a funding budget page, a grant budget, a budget pitch for a funder, or a change to an existing *-budget.html or *-budget-pitch.html.
---

# Funding budget pages

Each budget is up to two HTML files in `local-docs/`:

| Page | File | For |
|---|---|---|
| Working page | `<topic>-budget.html` | The team, to settle the numbers. Interactive. |
| Pitch page | `<topic>-budget-pitch.html` | The funder. Short, static and printable. |

**Privacy.** This repo is public and `local-docs/` is gitignored. Real figures, day rates, names and programme names live only there. Never commit a page, paste one into an issue or PR, or put a screenshot of one in a PR. Never add real figures to this skill or its templates.

## Making the pages

1. Get what only the user can supply: the topic, who the budget is for, the day rate and its currency, and how many people it covers. Never invent a day rate or take one from this skill.
2. Copy `templates/working.html` to `local-docs/<topic>-budget.html`.
3. In its script, edit the part marked "Edit this part": the constants, the assumptions in `S`, and `groups`. Everything below "The engine" stays as it is.
4. Write the text, replacing every `[bracketed]` prompt and every "Example" name.
5. Check it (see Checking a page) and settle the numbers with the user.
6. Copy `templates/pitch.html` to `local-docs/<topic>-budget-pitch.html`, write its text, then fill in its figures:

   ```
   npm run -s funding-budget -- fill local-docs/<topic>-budget.html local-docs/<topic>-budget-pitch.html
   ```

After any change to the working page, run `fill` again. It replaces the pitch's figures, chart and year table and leaves its text alone.

To bring an older page up to this standard, move its line items and text into a fresh copy of the template rather than patching its code.

## The working page

- **Top band.** "Prepared <date> for <purpose>", then the title "<Topic>: <kind> budget", then an opening paragraph: what it is in plain words, the year-one range, the suggested figure, and what most of the money is.
- **Chart.** One stacked bar per tier, split into 3 or 4 cost groups, with each tier's total and monthly figure. Under it, a sentence on what each tier adds.
- **Four headline figures.** Year one, year two, days of work, and one more that suits the topic (the template shows contingency).
- **Assumption boxes** in the `.ctl` bar above the table. Keep only those worth trying. Each has a `data-in` naming a value in `S`.
- **Line items.** Each has Min, Rec and Max figures, a calculation line, and a "What it's for" with the reason in plain words.
- **Explanations.** What it does, what already exists and isn't budgeted, risks and legal questions, phasing, and what the page assumes.

In the script:

- `days(label, () => [min, rec, max], why, opts)` is work priced at the day rate. `cost(label, calc, euros, why, opts)` is anything else. `calc` returns the calculation line and `euros` returns the three amounts including VAT. All of these are functions, so an item can use a value in `S` and follow its input box.
- `{ recurring: true }` as `opts` marks an item as recurring and puts it in year two. Anything else is one-off. The calculation line says which.
- Items in `build` are the ones contingency applies to. With no build work, drop the `contingency` row, its input box, and the figure and wording about it on both pages.
- Labels and group names are plain text. The "What it's for" text can contain HTML, such as a link.
- Every figure in the text is `<span data-v="name"></span>`, never typed. The names are in the `v` object. The rates among them come from `rates`, in the part to edit.
- Each line is rounded to whole euros before adding, so the figures shown add up exactly.

## The pitch page

- The title is the finding: "€X a year to <outcome>". X is the year-one figure. If year two costs much less, write "in year one" instead of "a year".
- "What the funding buys" is 4 to 6 bullets, each opening with an outcome in bold. Write about outcomes, not tools.
- "The budget" has year one and year two, with the working page's groups.
- "Who does the work", then "Other options", with one paragraph each for the lower and higher tiers.
- The page has no script. `fill` writes the figures into the file, so they show in a mail or file preview too. Each bar segment's width is its group's share of the largest tier's total. Never type or edit a figure by hand.

The tier names differ on purpose, because "Proposed" reads better to a funder. `fill` translates them, and highlights Proposed:

| Working page | Pitch page |
|---|---|
| Minimum | Lean |
| Recommended | Proposed |
| Maximum | Extended |

## Rules for the content

- **Currency and VAT.** The organisation is in Belgium (`src/app/organisation.ts`), so figures are in euros including 21% VAT, which a small nonprofit usually can't reclaim. Say so on the page, and that every figure falls by about a sixth if it can. Convert pounds and dollars at the European Central Bank (ECB) reference rate for a named date, and state the rate. The template has a rate for pounds: `GBP`, used in `net` and shown through `gbp` in `rates`. Add one for dollars the same way. If nothing is in pounds, remove `GBP` from all three places, the sentence quoting it on both pages, and "in pounds" from the day-rate label.
- **People's time.** Days times a day rate, shown both before and with VAT. Justify the rate with a market comparison, such as ITJobsWatch medians, with each source named and dated.
- **Prices.** List prices on yearly contracts, checked on a named date. Name the plan and what it includes. Label anything that isn't a quote as an estimate: "About €X + VAT; replace with a quote".
- **Tiers.** Minimum is the smallest version that still works. Maximum adds what is worth it only if a funder asks.
- **Year two** is the recurring lines at the recommended tier.
- **Contingency** applies to build work only, and is its own row with an editable percentage.
- **Software built with AI agents.** Estimate the real agent-assisted time, not a conventional developer's. Say how it compares with doing it the conventional way, and why the saving isn't larger: decisions, legal sign-off, pilots and review aren't sped up.
- **Writing.** Plain British English in full sentences. Spell out each abbreviation the first time a page uses it: "value added tax (VAT)". Avoid jargon a funder wouldn't know, and words like "simply". Don't hedge.

## Format

- One file with everything inline and no build step. The only external resource is Google Fonts (Libre Franklin 400, 600 and 800).
- `<title>` is 2 to 4 words.
- Colours come from the tokens on `:root`, which cover light and dark. Chart groups use `--teal`, `--claret`, `--sand` and `--slate`, in that order.
- The CSS block marked "Shared" is the same in both templates. Change it in both, and put anything else under "This page only". Remove CSS a page no longer uses.
- It works at 360px wide with a 16px gutter. Tables sit in `.scroll`, so the page itself never scrolls sideways.
- Don't use browser storage. The admin's Funding area shows uploaded pages in a sandbox where it throws.

## Checking a page

1. Run the check:

   ```
   npm run -s funding-budget -- check local-docs/<topic>-budget.html [local-docs/<topic>-budget-pitch.html]
   ```

   It confirms that subtotals and totals add up, a month is the total divided by 12, year two is the recurring lines only, and the text and chart agree with the table. It tries several values in each input box and checks all of that again. With a pitch page, it confirms every filled figure matches. It also lists template text still to replace.
2. Take screenshots with `shot file://<absolute path> --size 1440x900` and `shot file://<absolute path> --mobile --full`, and look at both. The chart and table should read well on a phone, with no sideways scroll.
3. Read the text against the rules above. The check can't see a figure typed into a sentence, an abbreviation that isn't spelled out, or an estimate that isn't labelled.
