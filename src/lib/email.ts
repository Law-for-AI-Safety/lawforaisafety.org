import { isProductionDeploy } from "./deploy-context";
// Anything interpolated into email HTML goes through escapeHtml. On the email-only apply path
// the applicant types both the name and the recipient address, so an unescaped name is
// attacker-chosen HTML sent from our domain to a third party.
import { escapeHtml } from "./escape-html";
import { digestEmail } from "../news-radar/digest";
import { DEFAULT_SETTINGS } from "../news-radar/defaults";

const BREVO_SEND_URL = "https://api.brevo.com/v3/smtp/email";

// Admin notification targets — org aliases, not personal admin addresses, so
// sendAllowed() below only lets these actually fire in production (see its
// own comment); outside production they log-skip like every other send.
export const GENERAL_NOTIFY_EMAIL = "info@lawforaisafety.org";
const RED_LINES_NOTIFY_EMAIL = "redlines@lawforaisafety.org";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

// Duplicated from lib/session.ts rather than imported — that module pulls
// in next/headers, which only works inside Next's server request context
// and would break plain-Node usage of this file (test scripts, etc).
function isAdminEmail(email: string): boolean {
  const allowed = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(email.toLowerCase());
}

function siteUrl(): string {
  return process.env.NEXT_PUBLIC_SITE_URL ?? "https://lawforaisafety.org";
}

/**
 * Wraps body content in the shared branded shell (card, footer logo).
 * Inline styles only — email clients strip <style> blocks, and Outlook
 * desktop in particular doesn't reliably inherit CSS from parent elements,
 * so styling stays on each individual tag rather than a shared class.
 * SVG isn't used for the logo (Outlook desktop doesn't render it in HTML
 * email) — public/logo-email.png is a generated PNG export instead.
 */
function wrapEmailHtml(bodyHtml: string): string {
  return `
<div style="background-color:#f3f0ec;padding:32px 16px;font-family:Georgia,'Times New Roman',serif;">
  <div style="max-width:480px;margin:0 auto;background-color:#ffffff;border-radius:4px;overflow:hidden;">
    <div style="padding:32px 32px 24px;color:#16161d;font-size:16px;line-height:1.6;">
      ${bodyHtml}
    </div>
    <div style="padding:24px 32px;border-top:1px solid #e5e2dc;text-align:center;">
      <img src="${siteUrl()}/logo-email.png" alt="Law for AI Safety" width="160" style="display:block;margin:0 auto 8px;height:auto;border:0;" />
      <p style="margin:0;font-size:12px;color:#1b334c;opacity:0.6;">Law for AI Safety</p>
    </div>
  </div>
</div>`;
}

/**
 * Outside production (the deploy context captured at build time, see
 * deploy-context.ts — empty locally, or "deploy-preview"/"branch-deploy" on
 * Netlify), real sends are
 * restricted to admin addresses only. Brevo has no sandbox key that fakes
 * delivery, so without this a preview deploy exercising the apply/approve
 * flow would send real mail to whatever address was used to test it.
 */
function sendAllowed(to: string): boolean {
  return isProductionDeploy() || isAdminEmail(to);
}

/** The sender every email from the site uses: transactional mail and the newsletter. */
export function emailSender(): { email: string; name: string } {
  return {
    email: requireEnv("BREVO_FROM_EMAIL"),
    name: process.env.BREVO_FROM_NAME || "Law for AI Safety",
  };
}

/** `html` is a whole email when `wrapped`, or else body content for the shared shell. */
async function send(to: string, subject: string, bodyHtml: string, { wrapped = false } = {}): Promise<void> {
  if (!sendAllowed(to)) {
    // No address in the log line — function logs are outside the erasure tool's reach.
    console.log(
      `[email] Skipping send outside production (recipient not in ADMIN_EMAILS): "${subject}"`,
    );
    return;
  }

  // Marks the send visibly as non-production, on top of it already only
  // ever reaching an admin inbox (see sendAllowed) — so a test send is
  // never mistaken for a real notification while scanning an inbox.
  const isProduction = isProductionDeploy();
  const finalSubject = isProduction ? subject : `[TESTING] ${subject}`;

  const res = await fetch(BREVO_SEND_URL, {
    method: "POST",
    headers: {
      "api-key": requireEnv("BREVO_API_KEY"),
      "Content-Type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      sender: emailSender(),
      to: [{ email: to }],
      subject: finalSubject,
      htmlContent: wrapped ? bodyHtml : wrapEmailHtml(bodyHtml),
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Brevo send failed: ${res.status} ${body}`);
  }
}

/** First word of a full name, for a natural-reading greeting — falls back to no greeting at all if there's no name. */
function greeting(name: string | null): string {
  const firstName = name?.trim().split(/\s+/)[0];
  return firstName
    ? `<p style="margin:0 0 16px;">Hi ${escapeHtml(firstName)},</p>`
    : "";
}

function approvedEmail(name: string | null) {
  return {
    subject: "Your application to Law for AI Safety has been approved",
    bodyHtml: `${greeting(name)}<p style="margin:0 0 16px;">Good news. Your application to work with Law for AI Safety has been approved.</p>
     <p style="margin:0;">We'll be in touch shortly with next steps.</p>`,
  };
}

function rejectedEmail(name: string | null) {
  return {
    subject: "Update on your Law for AI Safety application",
    bodyHtml: `${greeting(name)}<p style="margin:0 0 16px;">Thank you for your interest in working with Law for AI Safety.</p>
     <p style="margin:0 0 16px;">After review, we're not able to move forward with your application at this time.</p>
     <p style="margin:0;">We appreciate you taking the time to apply, and wish you the best.</p>`,
  };
}

/**
 * Real double opt-in — standalone `/api/newsletter` signups aren't otherwise
 * verified, so this is the actual confirmation gate (Phase 1 builds this
 * ourselves via Brevo's transactional API + a token; Phase 2 can hand it off
 * to Brevo's own DOI mechanism instead, see Implementation Phasing).
 */
function newsletterConfirmationEmail(confirmUrl: string) {
  return {
    subject: "Confirm your subscription",
    bodyHtml: `<p style="margin:0 0 16px;">Please confirm you'd like to receive the Law for AI Safety newsletter.</p>
     <p style="margin:0 0 16px;"><a href="${escapeHtml(confirmUrl)}" style="color:#9b1c1f;">Confirm your subscription</a></p>
     <p style="margin:0;">If you didn't request this, you can ignore this email.</p>`,
  };
}

/**
 * Email-only apply path: the applicant typed this address, nothing proves
 * they hold it. The application only reaches reviewers once this link is
 * clicked — that's what stops someone applying (or overwriting an
 * application) in another person's name.
 */
function applicationConfirmationEmail(name: string | null, confirmUrl: string) {
  return {
    subject: "Confirm your application to Law for AI Safety",
    bodyHtml: `${greeting(name)}<p style="margin:0 0 16px;">Please confirm your email address to submit your application to work with Law for AI Safety.</p>
     <p style="margin:0 0 16px;"><a href="${escapeHtml(confirmUrl)}" style="color:#9b1c1f;">Confirm and submit application</a></p>
     <p style="margin:0;">The link works for 24 hours. If you didn't apply, you can ignore this email and nothing will be submitted.</p>`,
  };
}

/**
 * Sent right after identity is confirmed, on either verification path.
 * Courtesy only: there's no confirm link here, since by this point the
 * LinkedIn/Google callback (or the emailed link below, on its own second
 * step) has already proved the address.
 *
 * Unlike the volunteer apply flow, there's no matching approved/rejected
 * email: the working group contacts applicants about the outcome by hand
 * (see red-lines-admin-flow.ts), not through an automated send.
 */
function redLinesApplicationReceivedEmail(name: string | null) {
  return {
    subject: "Your Red Lines Dialogues application",
    bodyHtml: `${greeting(name)}<p style="margin:0 0 16px;">Thanks for applying to contribute to the Red Lines Dialogues. We've received and confirmed your details, and your application is with the working group.</p>
     <p style="margin:0;">We'll be in touch once it's been reviewed.</p>`,
  };
}

/**
 * Red Lines Dialogues equivalent of applicationConfirmationEmail, for the
 * name/email verification path (no LinkedIn OAuth).
 */
function redLinesApplicationConfirmationEmail(name: string | null, confirmUrl: string) {
  return {
    subject: "Confirm your Red Lines Dialogues application",
    bodyHtml: `${greeting(name)}<p style="margin:0 0 16px;">Please confirm your email address to submit your application to contribute to the Red Lines Dialogues.</p>
     <p style="margin:0 0 16px;"><a href="${escapeHtml(confirmUrl)}" style="color:#9b1c1f;">Confirm and submit application</a></p>
     <p style="margin:0;">The link works for 24 hours. If you didn't apply, you can ignore this email and nothing will be submitted.</p>`,
  };
}

/**
 * Courtesy notice only, no confirm link — used when the email is already
 * verified another way (OAuth, for the apply-flow newsletter opt-in), so a
 * separate double opt-in click would be redundant.
 */
function newsletterSignupReceivedEmail() {
  return {
    subject: "You're on the list",
    bodyHtml: `<p style="margin:0 0 16px;">Thanks for signing up to the Law for AI Safety newsletter.</p>
     <p style="margin:0;">We're still finishing setup on our mailing list, so you'll start hearing from us once it's live.</p>`,
  };
}

/**
 * Email path of /opportunities/submit: the submitter typed this address, so the submission only
 * reaches the team once this link is used, the same as an application.
 */
function opportunitySubmissionConfirmationEmail(name: string | null, confirmUrl: string) {
  return {
    subject: "Confirm your opportunity for Law for AI Safety",
    bodyHtml: `${greeting(name)}<p style="margin:0 0 16px;">Please confirm your email address to send us the opportunity you submitted for our opportunities board.</p>
     <p style="margin:0 0 16px;"><a href="${escapeHtml(confirmUrl)}" style="color:#9b1c1f;">Confirm and send</a></p>
     <p style="margin:0;">The link works for 24 hours. If you didn't submit anything, you can ignore this email and nothing will be sent.</p>`,
  };
}

/** Sent when an opportunities admin publishes a listing made from someone's submission. */
function opportunitySubmissionPublishedEmail(name: string | null, title: string, listingUrl: string) {
  return {
    subject: "Your opportunity is on the Law for AI Safety board",
    bodyHtml: `${greeting(name)}<p style="margin:0 0 16px;">Thanks for sending us an opportunity. We've published it on our board as <strong>${escapeHtml(title)}</strong>.</p>
     <p style="margin:0;"><a href="${escapeHtml(listingUrl)}" style="color:#9b1c1f;">See it on the board</a></p>`,
  };
}

/**
 * Sent only when the admin rejecting a submission chooses to tell the submitter; the reason, if
 * given, is the admin's own words.
 */
function opportunitySubmissionRejectedEmail(name: string | null, what: string, reason: string | null) {
  const reasonHtml = reason
    ? `<p style="margin:0 0 16px;">${escapeHtml(reason).replaceAll("\n", "<br>")}</p>`
    : "";
  return {
    subject: "About the opportunity you sent Law for AI Safety",
    bodyHtml: `${greeting(name)}<p style="margin:0 0 16px;">Thanks for sending us ${escapeHtml(what)}. We've decided not to add it to our opportunities board.</p>
     ${reasonHtml}<p style="margin:0;">We appreciate you taking the time, and you're welcome to send us others.</p>`,
  };
}

/**
 * A test copy of a newsletter, sent to one admin through the transactional API (no Brevo
 * contact or test list needed). `html` is the whole newsletter email.
 */
export async function sendNewsletterTestEmail(to: string, subject: string, html: string): Promise<void> {
  await send(to, `[Test] ${subject}`, html, { wrapped: true });
}

/** The News radar's weekly summary (src/news-radar/digest.ts) to the team group in its settings. */
export async function sendNewsRadarDigestEmail(to: string, subject: string, bodyHtml: string): Promise<void> {
  await send(to, subject, bodyHtml);
}

export async function sendApplicationApprovedEmail(
  to: string,
  name: string | null,
): Promise<void> {
  const { subject, bodyHtml } = approvedEmail(name);
  await send(to, subject, bodyHtml);
}

export async function sendApplicationRejectedEmail(
  to: string,
  name: string | null,
): Promise<void> {
  const { subject, bodyHtml } = rejectedEmail(name);
  await send(to, subject, bodyHtml);
}

export async function sendNewsletterConfirmationEmail(
  to: string,
  confirmUrl: string,
): Promise<void> {
  const { subject, bodyHtml } = newsletterConfirmationEmail(confirmUrl);
  await send(to, subject, bodyHtml);
}

export async function sendApplicationConfirmationEmail(
  to: string,
  name: string | null,
  confirmUrl: string,
): Promise<void> {
  const { subject, bodyHtml } = applicationConfirmationEmail(name, confirmUrl);
  await send(to, subject, bodyHtml);
}

export async function sendNewsletterSignupReceivedEmail(
  to: string,
): Promise<void> {
  const { subject, bodyHtml } = newsletterSignupReceivedEmail();
  await send(to, subject, bodyHtml);
}

export async function sendRedLinesApplicationReceivedEmail(
  to: string,
  name: string | null,
): Promise<void> {
  const { subject, bodyHtml } = redLinesApplicationReceivedEmail(name);
  await send(to, subject, bodyHtml);
}

export async function sendRedLinesApplicationConfirmationEmail(
  to: string,
  name: string | null,
  confirmUrl: string,
): Promise<void> {
  const { subject, bodyHtml } = redLinesApplicationConfirmationEmail(name, confirmUrl);
  await send(to, subject, bodyHtml);
}

export async function sendAdminNewApplicationEmail(params: {
  applicantName: string;
  organisation: string | null;
  authProviderLabel: string;
  purposeLabel: string;
  audienceLabel: string;
  applicationId: string;
}): Promise<void> {
  const { subject, bodyHtml } = adminNewApplicationEmail(params);
  await send(GENERAL_NOTIFY_EMAIL, subject, bodyHtml);
}

export async function sendAdminNewRedLinesApplicationEmail(params: {
  applicantName: string;
  affiliation: string | null;
  applicationId: string;
}): Promise<void> {
  const { subject, bodyHtml } = adminNewRedLinesApplicationEmail(params);
  await send(RED_LINES_NOTIFY_EMAIL, subject, bodyHtml);
}

export async function sendOpportunitySubmissionConfirmationEmail(
  to: string,
  name: string | null,
  confirmUrl: string,
): Promise<void> {
  const { subject, bodyHtml } = opportunitySubmissionConfirmationEmail(name, confirmUrl);
  await send(to, subject, bodyHtml);
}

export async function sendOpportunitySubmissionPublishedEmail(
  to: string,
  name: string | null,
  title: string,
  listingUrl: string,
): Promise<void> {
  const { subject, bodyHtml } = opportunitySubmissionPublishedEmail(name, title, listingUrl);
  await send(to, subject, bodyHtml);
}

export async function sendOpportunitySubmissionRejectedEmail(
  to: string,
  name: string | null,
  what: string,
  reason: string | null,
): Promise<void> {
  const { subject, bodyHtml } = opportunitySubmissionRejectedEmail(name, what, reason);
  await send(to, subject, bodyHtml);
}

export async function sendAdminNewOpportunitySubmissionEmail(params: {
  submitterName: string;
  what: string;
  authProviderLabel: string;
  submissionId: string;
}): Promise<void> {
  const { subject, bodyHtml } = adminNewOpportunitySubmissionEmail(params);
  await send(GENERAL_NOTIFY_EMAIL, subject, bodyHtml);
}

/**
 * To the team, not the applicant — a Slack message goes out alongside this
 * (see slack.ts), so this is a second, independent channel in case Slack is
 * down or nobody's watching that channel right now.
 */
function adminNewApplicationEmail({
  applicantName,
  organisation,
  authProviderLabel,
  purposeLabel,
  audienceLabel,
  applicationId,
}: {
  applicantName: string;
  organisation: string | null;
  authProviderLabel: string;
  purposeLabel: string;
  audienceLabel: string;
  applicationId: string;
}) {
  const orgLine = organisation
    ? `<p style="margin:0 0 8px;">Organisation: ${escapeHtml(organisation)}</p>`
    : "";
  return {
    subject: `New application: ${applicantName}`,
    bodyHtml: `<p style="margin:0 0 16px;">${escapeHtml(applicantName)} applied to work with Law for AI Safety, confirmed via ${escapeHtml(authProviderLabel)}.</p>
     ${orgLine}<p style="margin:0 0 8px;">Applying as: ${escapeHtml(audienceLabel)}</p>
     <p style="margin:0 0 8px;">Purpose: ${escapeHtml(purposeLabel)}</p>
     <p style="margin:0;"><a href="${siteUrl()}/admin/applications/${applicationId}" style="color:#9b1c1f;">Review the application</a></p>`,
  };
}

/** Red Lines Dialogues equivalent of adminNewApplicationEmail — sent to redlines@ instead of info@. */
function adminNewRedLinesApplicationEmail({
  applicantName,
  affiliation,
  applicationId,
}: {
  applicantName: string;
  affiliation: string | null;
  applicationId: string;
}) {
  const affiliationLine = affiliation
    ? `<p style="margin:0 0 8px;">Affiliation: ${escapeHtml(affiliation)}</p>`
    : "";
  return {
    subject: `New Red Lines Dialogues application: ${applicantName}`,
    bodyHtml: `<p style="margin:0 0 16px;">${escapeHtml(applicantName)} applied to contribute to the Red Lines Dialogues, confirmed via LinkedIn.</p>
     ${affiliationLine}
     <p style="margin:0;"><a href="${siteUrl()}/admin/red-lines-dialogue/${applicationId}" style="color:#9b1c1f;">Review the application</a></p>`,
  };
}

/** Opportunities board equivalent of adminNewApplicationEmail. */
function adminNewOpportunitySubmissionEmail({
  submitterName,
  what,
  authProviderLabel,
  submissionId,
}: {
  submitterName: string;
  what: string;
  authProviderLabel: string;
  submissionId: string;
}) {
  return {
    subject: `New opportunity submitted by ${submitterName}`,
    bodyHtml: `<p style="margin:0 0 16px;">${escapeHtml(submitterName)} sent in ${escapeHtml(what)} for the opportunities board, confirmed via ${escapeHtml(authProviderLabel)}.</p>
     <p style="margin:0;"><a href="${siteUrl()}/admin/opportunities/submissions/${submissionId}" style="color:#9b1c1f;">Review the submission</a></p>`,
  };
}

/** A made-up week for the email preview page. */
function newsRadarPreview() {
  const now = new Date("2026-11-30T06:00:00Z");
  return digestEmail({
    fresh: [
      { title: "Regulator opens first AI Act market surveillance case", url: "https://example.com/ai-act-case", outlet: "Example News", publishedAt: new Date("2026-11-27T00:00:00Z"), topics: ["ai-act-enforcement"], score: 7 },
      { title: "Families sue chatbot maker over harms to teenagers", url: "https://example.com/chatbot-lawsuit", outlet: "Example Wire", publishedAt: new Date("2026-11-26T00:00:00Z"), topics: ["ai-litigation"], score: 5 },
      { title: "Liability for AI systems under the revised Product Liability Directive", url: "https://doi.org/10.0000/example", outlet: "Example Law Review", publishedAt: new Date("2026-11-25T00:00:00Z"), topics: ["ai-liability"], score: 4 },
    ],
    seenBefore: 4,
    topics: DEFAULT_SETTINGS.topics,
    failures: [{ source: "outlet_feeds", ok: false, error: "Lawfare answered HTTP 503" }],
    now,
  });
}

/**
 * Rendered HTML for every transactional email template, for the admin
 * preview page — not sent anywhere. Uses a placeholder confirm link since
 * the real one only exists per-signup.
 */
export function getEmailPreviews(): { label: string; subject: string; html: string }[] {
  const templates = [
    { label: "Application approved", ...approvedEmail("Alex Applicant") },
    { label: "Application rejected", ...rejectedEmail("Alex Applicant") },
    {
      label: "Newsletter confirmation",
      ...newsletterConfirmationEmail(
        `${siteUrl()}/newsletter/confirm?token=preview-token`,
      ),
    },
    { label: "Newsletter signup received", ...newsletterSignupReceivedEmail() },
    {
      label: "Application confirmation (email-only path)",
      ...applicationConfirmationEmail(
        "Alex Applicant",
        `${siteUrl()}/apply/confirm?token=preview-token`,
      ),
    },
    { label: "Red Lines Dialogues - received", ...redLinesApplicationReceivedEmail("Alex Applicant") },
    {
      label: "Red Lines Dialogues - confirmation (email-only path)",
      ...redLinesApplicationConfirmationEmail(
        "Alex Applicant",
        `${siteUrl()}/red-lines-dialogue/confirm?token=preview-token`,
      ),
    },
    {
      label: "Opportunity submission - confirmation (email-only path)",
      ...opportunitySubmissionConfirmationEmail(
        "Alex Submitter",
        `${siteUrl()}/opportunities/submit/confirm?token=preview-token`,
      ),
    },
    {
      label: "Opportunity submission - published",
      ...opportunitySubmissionPublishedEmail(
        "Alex Submitter",
        "Senior Policy Counsel at Example Org",
        `${siteUrl()}/opportunities/example-org-senior-policy-counsel`,
      ),
    },
    {
      label: "Opportunity submission - rejected",
      ...opportunitySubmissionRejectedEmail(
        "Alex Submitter",
        "Senior Policy Counsel at Example Org",
        "The role isn't focused on AI safety or governance.",
      ),
    },
    {
      label: "Admin notification - new application (info@)",
      ...adminNewApplicationEmail({
        applicantName: "Alex Applicant",
        organisation: "Example Org",
        authProviderLabel: "LinkedIn",
        purposeLabel: "Volunteering, research, or funding for field-building",
        audienceLabel: "Individual",
        applicationId: "preview-id",
      }),
    },
    {
      label: "Admin notification - new Red Lines Dialogues application (redlines@)",
      ...adminNewRedLinesApplicationEmail({
        applicantName: "Alex Applicant",
        affiliation: "Example Org",
        applicationId: "preview-id",
      }),
    },
    {
      label: "Admin notification - new opportunity submission (info@)",
      ...adminNewOpportunitySubmissionEmail({
        submitterName: "Alex Submitter",
        what: "Senior Policy Counsel at Example Org",
        authProviderLabel: "LinkedIn",
        submissionId: "preview-id",
      }),
    },
    { label: "News radar - weekly summary (team group)", ...newsRadarPreview() },
  ];
  return templates.map(({ label, subject, bodyHtml }) => ({
    label,
    subject,
    html: wrapEmailHtml(bodyHtml),
  }));
}
