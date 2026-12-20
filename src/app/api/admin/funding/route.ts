import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-guard";
import { recordAdminAction } from "@/lib/audit-log";
import { insertFundingDocument } from "@/lib/funding-store";
import { readUpload } from "./read-upload";

/** Uploads a new funding document. Any admin may: the area is open to every admin. */
export async function POST(request: Request) {
  const session = await requireAdmin(request);
  if (session instanceof NextResponse) return session;

  const upload = await readUpload(request);
  if (!upload.ok) return NextResponse.json({ error: upload.error }, { status: upload.status });

  const id = await insertFundingDocument({ title: upload.title, html: upload.html, by: session.email });
  await recordAdminAction({
    actorEmail: session.email,
    action: "funding_document_upload",
    detail: { id, title: upload.title, bytes: upload.bytes },
  });
  return NextResponse.json({ id }, { status: 201 });
}
