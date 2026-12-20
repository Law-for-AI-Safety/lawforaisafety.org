import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-guard";
import { recordAdminAction } from "@/lib/audit-log";
import { removeFundingDocument, replaceFundingDocument } from "@/lib/funding-store";
import { readUpload } from "../read-upload";

const NOT_FOUND = { error: "There is no such document. It may have been deleted." };
const isId = (id: string) => z.uuid().safeParse(id).success;

/** Replaces a document's title and HTML with a new upload, keeping its address. */
export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireAdmin(request);
  if (session instanceof NextResponse) return session;
  const { id } = await context.params;
  if (!isId(id)) return NextResponse.json(NOT_FOUND, { status: 404 });

  const upload = await readUpload(request);
  if (!upload.ok) return NextResponse.json({ error: upload.error }, { status: upload.status });

  const replaced = await replaceFundingDocument(id, { title: upload.title, html: upload.html, by: session.email });
  if (!replaced) return NextResponse.json(NOT_FOUND, { status: 404 });
  await recordAdminAction({
    actorEmail: session.email,
    action: "funding_document_replace",
    detail: { id, title: upload.title, bytes: upload.bytes },
  });
  return NextResponse.json({ id });
}

export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  const session = await requireAdmin(request);
  if (session instanceof NextResponse) return session;
  const { id } = await context.params;
  if (!isId(id)) return NextResponse.json(NOT_FOUND, { status: 404 });

  const title = await removeFundingDocument(id);
  if (title === null) return NextResponse.json(NOT_FOUND, { status: 404 });
  await recordAdminAction({ actorEmail: session.email, action: "funding_document_delete", detail: { id, title } });
  return NextResponse.json({ id });
}
