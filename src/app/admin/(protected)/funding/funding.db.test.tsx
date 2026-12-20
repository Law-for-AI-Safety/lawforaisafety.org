import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adminAuditLog, adminSessions, fundingDocuments } from "@/drizzle/schema";
import { db } from "@/lib/db";
import { insertFundingDocument } from "@/lib/funding-store";
import { startAdminSession } from "@/lib/session";
import { cookieJar } from "../../../../../test/next-headers";
import { navigation } from "../../../../../test/next-navigation";
import FundingPage from "./page";
import FundingDocumentPage from "./[id]/page";

vi.mock("next/headers", () => import("../../../../../test/next-headers"));

/**
 * The Funding admin pages against a real database, signed in as an admin with no other access
 * (reviewer@example.com): the list, uploading, the sandboxed view, replacing and deleting.
 */

const DOC = "<!DOCTYPE html><html><body><input id=days value=3><script>document.title='x'</script></body></html>";
const MISSING = "00000000-0000-4000-8000-000000000000";

const listPage = () => FundingPage();
const viewPage = (id: string) => FundingDocumentPage({ params: Promise.resolve({ id }) });
const htmlFile = (body = DOC, name = "budget.html") => new File([body], name, { type: "text/html" });

beforeEach(async () => {
  await db.delete(adminSessions);
  await db.delete(adminAuditLog);
  await db.delete(fundingDocuments);
  vi.stubEnv("ADMIN_EMAILS", "reviewer@example.com");
  cookieJar.reset();
  await startAdminSession({ email: "reviewer@example.com", name: "Reviewer" });
  navigation.push.mockClear();
  navigation.refresh.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("signed out", () => {
  it("sends both pages to the login page", async () => {
    cookieJar.reset();
    await expect(listPage()).rejects.toThrow("NEXT_REDIRECT:/admin/login");
    await expect(viewPage(MISSING)).rejects.toThrow("NEXT_REDIRECT:/admin/login");
  });
});

describe("the list", () => {
  it("says when there are no documents", async () => {
    render(await listPage());
    expect(screen.getByText("No documents yet.")).toBeTruthy();
  });

  it("lists every document, most recently changed first, with who uploaded it and its size", async () => {
    const older = await insertFundingDocument({ title: "Older budget", html: DOC, by: "tech@example.com" });
    await insertFundingDocument({ title: "Middle Powers IT budget", html: DOC, by: "reviewer@example.com" });
    render(await listPage());
    const links = screen.getAllByRole("link").filter((a) => a.getAttribute("href")?.startsWith("/admin/funding/"));
    expect(links.map((a) => a.textContent)).toEqual(["Middle Powers IT budget", "Older budget"]);
    expect(links[1].getAttribute("href")).toBe(`/admin/funding/${older}`);
    expect(screen.getByText(/Uploaded by tech@example.com, .* · 1 KB/)).toBeTruthy();
  });

  it("uploads a document and opens it", async () => {
    render(await listPage());
    await userEvent.type(screen.getByLabelText("Title"), "Middle Powers IT budget");
    await userEvent.upload(screen.getByLabelText("HTML file"), htmlFile());
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    await waitFor(() => expect(navigation.push).toHaveBeenCalled());
    const [row] = await db.select().from(fundingDocuments);
    expect(row).toMatchObject({ title: "Middle Powers IT budget", html: DOC, createdBy: "reviewer@example.com" });
    expect(navigation.push).toHaveBeenCalledWith(`/admin/funding/${row.id}`);
  });

  it("shows why an upload was refused", async () => {
    render(await listPage());
    await userEvent.type(screen.getByLabelText("Title"), "Not a page");
    await userEvent.upload(screen.getByLabelText("HTML file"), htmlFile("just text"));
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    expect((await screen.findByRole("alert")).textContent).toBe("That file doesn't start like an HTML document (<!DOCTYPE html>, <html>, <head>, <meta> or <title>).");
    expect(await db.select().from(fundingDocuments)).toEqual([]);
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it("shows why the server refused an upload", async () => {
    render(await listPage());
    await userEvent.type(screen.getByLabelText("Title"), "   ");
    await userEvent.upload(screen.getByLabelText("HTML file"), htmlFile());
    await userEvent.click(screen.getByRole("button", { name: "Upload document" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Give the document a title.");
    expect(await db.select().from(fundingDocuments)).toEqual([]);
  });
});

describe("a document's page", () => {
  it("shows the document in an iframe that may run scripts but has no origin", async () => {
    const id = await insertFundingDocument({ title: "Middle Powers IT budget", html: DOC, by: "tech@example.com" });
    render(await viewPage(id));
    expect(screen.getByRole("heading", { name: "Middle Powers IT budget" })).toBeTruthy();
    const frame = screen.getByTitle("Middle Powers IT budget");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("src")).toMatch(new RegExp(`^/api/admin/funding/${id}/html\\?v=\\d+$`));
    expect(frame.hasAttribute("srcdoc")).toBe(false);
    expect(screen.getByText(/Uploaded by tech@example.com/).textContent).not.toMatch(/replaced by/);
  });

  it("is not found for a document that doesn't exist, or an address that isn't one", async () => {
    await expect(viewPage(MISSING)).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(viewPage("nope")).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("replaces the document with a new version and says who replaced it", async () => {
    const id = await insertFundingDocument({ title: "Budget", html: DOC, by: "tech@example.com" });
    render(await viewPage(id));
    const oldSrc = screen.getByTitle("Budget").getAttribute("src");
    const title = screen.getByLabelText("Title");
    await userEvent.clear(title);
    await userEvent.type(title, "Budget v2");
    await userEvent.upload(screen.getByLabelText("New version (.html file)"), htmlFile(DOC.replace("3", "5")));
    await userEvent.click(screen.getByRole("button", { name: "Replace document" }));
    expect((await screen.findByRole("status")).textContent).toBe("Replaced.");
    expect(navigation.refresh).toHaveBeenCalled();
    expect((await db.select().from(fundingDocuments))[0]).toMatchObject({ title: "Budget v2", updatedBy: "reviewer@example.com" });

    cleanup();
    render(await viewPage(id));
    expect(screen.getByText(/replaced by reviewer@example.com/)).toBeTruthy();
    // A new address, so the iframe loads the new version.
    expect(screen.getByTitle("Budget v2").getAttribute("src")).not.toBe(oldSrc);
    render(await listPage());
    expect(screen.getByText(/Replaced by reviewer@example.com/)).toBeTruthy();
  });

  it("deletes the document once confirmed, and goes back to the list", async () => {
    const id = await insertFundingDocument({ title: "Budget", html: DOC, by: "tech@example.com" });
    render(await viewPage(id));
    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    const button = screen.getByRole("button", { name: "Delete document" });
    await userEvent.click(button);
    expect(await db.select().from(fundingDocuments)).toHaveLength(1);
    await userEvent.click(button);
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith("/admin/funding"));
    expect(confirm).toHaveBeenLastCalledWith('Delete "Budget"? This can\'t be undone.');
    expect(await db.select().from(fundingDocuments)).toEqual([]);
  });

  it("shows why a delete failed", async () => {
    const id = await insertFundingDocument({ title: "Budget", html: DOC, by: "tech@example.com" });
    render(await viewPage(id));
    await db.delete(fundingDocuments);
    vi.spyOn(window, "confirm").mockReturnValue(true);
    await userEvent.click(within(screen.getByRole("main")).getByRole("button", { name: "Delete document" }));
    expect((await screen.findByRole("alert")).textContent).toBe("There is no such document. It may have been deleted.");
    expect(navigation.push).not.toHaveBeenCalled();
  });
});
