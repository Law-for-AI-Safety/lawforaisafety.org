import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-guard";
import { getFundingDocumentHtml } from "@/lib/funding-store";

/**
 * The document itself, for the iframe on its admin page. Its sandbox and content policy come from
 * next.config.ts (src/funding/document-headers.ts), so it stays sandboxed even opened on its own.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireAdmin(request);
  if (session instanceof NextResponse) return session;
  const { id } = await context.params;
  const html = z.uuid().safeParse(id).success ? await getFundingDocumentHtml(id) : null;
  if (html === null) return new NextResponse("There is no such document.", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
