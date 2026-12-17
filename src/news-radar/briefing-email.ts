import { escapeHtml } from "../lib/escape-html";
import type { BriefingLink, StoredBriefing } from "./briefing-types";

/**
 * The AI Summary as the top of the weekly email (body content for the shared email shell, so
 * inline styles only), and the line that stands in for it when it could not be made.
 */

export const AI_SUMMARY_LABEL = "AI Summary";
export const AI_SUMMARY_NOTE = "Drafted by AI (Claude), without review, from the items listed below and any older ones the team marked Useful.";
export const AI_SUMMARY_FOOTER = "AI Summary: drafted by Claude from the items below and those marked Useful; check the sources before relying on it.";
export const AI_SUMMARY_FAILED = "The AI Summary could not be made this week; the items are below as usual.";

const p = (html: string, style = "") => `<p style="margin:0 0 8px;${style}">${html}</p>`;
const muted = "font-size:14px;color:#1b334c;opacity:0.7;";

function source(link: BriefingLink): string {
  const label = escapeHtml(link.outlet || link.title);
  return `<a href="${escapeHtml(link.url)}" style="color:#9b1c1f;">${label}</a>`;
}

export function briefingHtml(briefing: StoredBriefing): string {
  const head = `<p style="margin:0 0 4px;font-weight:bold;font-size:18px;">${AI_SUMMARY_LABEL}</p>${p(escapeHtml(AI_SUMMARY_NOTE), muted)}`;
  const bottom = p(`<strong>Bottom line.</strong> ${escapeHtml(briefing.bottomLine)}`, "margin-top:8px;");
  const entries = briefing.entries
    .map((e, i) => {
      const outlook = e.outlook
        ? `<br><em>Outlook:</em> ${escapeHtml(e.outlook.text)} (${escapeHtml(e.outlook.likelihood)}; ${escapeHtml(e.outlook.confidence)} confidence)`
        : "";
      return `<li style="margin:0 0 12px;"><strong>${i + 1}. ${e.update ? "Update: " : ""}${escapeHtml(e.headline)}</strong><br>${escapeHtml(e.happened)} (${source(e.link)})<br>${escapeHtml(e.why)}${outlook}</li>`;
    })
    .join("");
  const list = entries ? `<ul style="margin:8px 0 8px;padding-left:0;list-style:none;">${entries}</ul>` : "";
  const watch =
    briefing.watch.length > 0
      ? `${p("<strong>What to watch</strong>")}<ul style="margin:0 0 8px;padding-left:20px;">${briefing.watch
          .map((w) => `<li style="margin:0 0 4px;">${escapeHtml(w.date)}: ${escapeHtml(w.what)} (${source(w.link)})</li>`)
          .join("")}</ul>`
      : "";
  return `<div style="margin:0 0 24px;padding:16px;border:1px solid #d6dbe1;border-radius:4px;">${head}${bottom}${list}${watch}${p(escapeHtml(AI_SUMMARY_FOOTER), `${muted}margin:8px 0 0;`)}</div>`;
}

export const briefingFailedHtml = () => p(escapeHtml(AI_SUMMARY_FAILED), `${muted}margin:0 0 16px;`);
