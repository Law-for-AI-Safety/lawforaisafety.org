import { beforeEach, describe, expect, it, vi } from "vitest";
import { adminAuditLog, adminSessions, fundingDocuments } from "@/drizzle/schema";
import { db } from "@/lib/db";
import { startAdminSession } from "@/lib/session";
import { MAX_HTML_BYTES } from "@/funding/upload";
import { ACTION_LABELS } from "@/app/admin/(protected)/audit/labels";
import { cookieJar } from "../../../../../test/next-headers";
import { POST } from "./route";
import { DELETE, PUT } from "./[id]/route";
import { GET } from "./[id]/html/route";

vi.mock("next/headers", () => import("../../../../../test/next-headers"));

/** The funding documents' API against a real database: upload, replace, delete and serving the HTML. */

const BASE = "http://localhost:3001/api/admin/funding";
const DOC = "<!DOCTYPE html><html><head><style>td{color:red}</style></head><body><input id=days value=3><script>document.title='x'</script></body></html>";
const MISSING = "00000000-0000-4000-8000-000000000000";

const form = (title: unknown, html: unknown = DOC) => ({ title, html });

const send = (method: string, url: string, body?: unknown, headers?: HeadersInit) =>
  new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function signIn(email = "reviewer@example.com") {
  cookieJar.reset();
  await startAdminSession({ email, name: "Some Admin" });
}

async function upload(title = "Middle Powers IT budget", body = DOC) {
  const response = await POST(send("POST", BASE, form(title, body)));
  expect(response.status).toBe(201);
  return ((await response.json()) as { id: string }).id;
}

const audit = async () => (await db.select().from(adminAuditLog)).filter((r) => r.action.startsWith("funding_"));

beforeEach(async () => {
  await db.delete(adminSessions);
  await db.delete(adminAuditLog);
  await db.delete(fundingDocuments);
  cookieJar.reset();
  // Any admin, not only a technical one: the area is open to every admin.
  vi.stubEnv("ADMIN_EMAILS", "reviewer@example.com,other@example.com");
});

describe("signed out or from another site", () => {
  it("refuses every call without a session", async () => {
    expect((await POST(send("POST", BASE, form("A")))).status).toBe(401);
    expect((await PUT(send("PUT", `${BASE}/${MISSING}`, form("A")), params(MISSING))).status).toBe(401);
    expect((await DELETE(send("DELETE", `${BASE}/${MISSING}`), params(MISSING))).status).toBe(401);
    expect((await GET(send("GET", `${BASE}/${MISSING}/html`), params(MISSING))).status).toBe(401);
    expect(await db.select().from(fundingDocuments)).toEqual([]);
  });

  it("refuses a signed-in admin's request started by another site", async () => {
    await signIn();
    const response = await POST(send("POST", BASE, form("A"), { origin: "https://evil.test" }));
    expect(response.status).toBe(403);
    expect(await db.select().from(fundingDocuments)).toEqual([]);
  });
});

describe("POST /api/admin/funding", () => {
  it("stores the document with who uploaded it, and records it in the audit log", async () => {
    await signIn();
    const id = await upload();
    const [row] = await db.select().from(fundingDocuments);
    expect(row).toMatchObject({ id, title: "Middle Powers IT budget", html: DOC, createdBy: "reviewer@example.com", updatedBy: "reviewer@example.com" });
    expect(await audit()).toEqual([
      expect.objectContaining({
        actorEmail: "reviewer@example.com",
        action: "funding_document_upload",
        detail: { id, title: "Middle Powers IT budget", bytes: DOC.length },
      }),
    ]);
  });

  it("refuses a missing title or a file that isn't HTML, storing nothing", async () => {
    await signIn();
    const refused = async (data: unknown) => {
      const response = await POST(send("POST", BASE, data));
      expect(response.status).toBe(400);
      return ((await response.json()) as { error: string }).error;
    };
    expect(await refused(form(""))).toBe("Give the document a title.");
    expect(await refused(form("A", null))).toBe("Choose an HTML file to upload.");
    expect(await refused(form("A", 42))).toBe("Choose an HTML file to upload.");
    expect(await refused(form("A", "<html>\u0000</html>"))).toBe("That file contains binary data, so it isn't an HTML document.");
    expect(await refused(form("A", "%PDF-1.7"))).toBe("That file doesn't start like an HTML document (<!DOCTYPE html>, <html>, <head>, <meta> or <title>).");
    expect(await db.select().from(fundingDocuments)).toEqual([]);
    expect(await audit()).toEqual([]);
  });

  it("refuses a body that isn't a JSON object", async () => {
    await signIn();
    const response = await POST(new Request(BASE, { method: "POST", headers: { "content-type": "application/json" }, body: "nope" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "The upload was not understood. Try again." });
  });

  it("refuses a file over 2 MB, before reading a body declared bigger than that", async () => {
    await signIn();
    const tooBig = await POST(send("POST", BASE, form("A", DOC + " ".repeat(MAX_HTML_BYTES))));
    expect(tooBig.status).toBe(400);
    expect((await tooBig.json()).error).toMatch(/The most it can be is 2\.0 MB\./);

    const declared = await POST(send("POST", BASE, form("A"), { "content-length": String(10 * 1024 * 1024) }));
    expect(declared.status).toBe(413);
    expect(await declared.json()).toEqual({ error: "That file is too big. The most it can be is 2.0 MB." });
    expect(await db.select().from(fundingDocuments)).toEqual([]);
  });

  it("stops reading a body sent without a length once it passes the cap", async () => {
    await signIn();
    let sent = 0;
    const chunk = new TextEncoder().encode(" ".repeat(64 * 1024));
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        sent += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const response = await POST(new Request(BASE, { method: "POST", body: endless, duplex: "half" } as RequestInit));
    expect(response.status).toBe(413);
    expect(sent).toBeLessThan(6 * MAX_HTML_BYTES);
  });

  it("refuses a body that can't be read", async () => {
    await signIn();
    const broken = new ReadableStream<Uint8Array>({ pull: (controller) => controller.error(new Error("connection reset")) });
    const response = await POST(new Request(BASE, { method: "POST", body: broken, duplex: "half" } as RequestInit));
    expect(response.status).toBe(400);
  });
});

describe("PUT /api/admin/funding/[id]", () => {
  it("replaces the title and HTML, keeping the address and who first uploaded it", async () => {
    await signIn();
    const id = await upload();
    await signIn("other@example.com");
    const newer = DOC.replace("value=3", "value=5");
    const response = await PUT(send("PUT", `${BASE}/${id}`, form("Budget v2", newer)), params(id));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id });
    const [row] = await db.select().from(fundingDocuments);
    expect(row).toMatchObject({ id, title: "Budget v2", html: newer, createdBy: "reviewer@example.com", updatedBy: "other@example.com" });
    expect(row.updatedAt.getTime()).toBeGreaterThan(row.createdAt.getTime());
    expect((await audit()).map((r) => [r.actorEmail, r.action])).toEqual(
      expect.arrayContaining([["other@example.com", "funding_document_replace"]]),
    );
  });

  it("keeps the old version when the new upload is refused", async () => {
    await signIn();
    const id = await upload();
    const response = await PUT(send("PUT", `${BASE}/${id}`, form("Budget v2", "not html")), params(id));
    expect(response.status).toBe(400);
    expect((await db.select().from(fundingDocuments))[0]).toMatchObject({ title: "Middle Powers IT budget", html: DOC });
  });

  it("is a 404 for a document that doesn't exist, or an address that isn't one", async () => {
    await signIn();
    expect((await PUT(send("PUT", `${BASE}/${MISSING}`, form("A")), params(MISSING))).status).toBe(404);
    expect((await PUT(send("PUT", `${BASE}/nope`, form("A")), params("nope"))).status).toBe(404);
    expect(await audit()).toEqual([]);
  });
});

describe("the audit log page", () => {
  it("names each funding action", () => {
    expect([ACTION_LABELS.funding_document_upload, ACTION_LABELS.funding_document_replace, ACTION_LABELS.funding_document_delete]).toEqual([
      "Uploaded a funding document",
      "Replaced a funding document",
      "Deleted a funding document",
    ]);
  });
});

describe("DELETE /api/admin/funding/[id]", () => {
  it("deletes the document and records its title in the audit log", async () => {
    await signIn();
    const id = await upload();
    const response = await DELETE(send("DELETE", `${BASE}/${id}`), params(id));
    expect(response.status).toBe(200);
    expect(await db.select().from(fundingDocuments)).toEqual([]);
    expect((await audit()).find((r) => r.action === "funding_document_delete")?.detail).toEqual({ id, title: "Middle Powers IT budget" });
  });

  it("is a 404 for a document that doesn't exist, or an address that isn't one", async () => {
    await signIn();
    expect((await DELETE(send("DELETE", `${BASE}/${MISSING}`), params(MISSING))).status).toBe(404);
    expect((await DELETE(send("DELETE", `${BASE}/nope`), params("nope"))).status).toBe(404);
  });
});

describe("GET /api/admin/funding/[id]/html", () => {
  it("serves the document as HTML, never cached", async () => {
    await signIn();
    const id = await upload();
    const response = await GET(send("GET", `${BASE}/${id}/html`), params(id));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await response.text()).toBe(DOC);
  });

  it("is a 404 for a document that doesn't exist, or an address that isn't one", async () => {
    await signIn();
    expect((await GET(send("GET", `${BASE}/${MISSING}/html`), params(MISSING))).status).toBe(404);
    expect((await GET(send("GET", `${BASE}/nope/html`), params("nope"))).status).toBe(404);
  });
});
