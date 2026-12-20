import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getFundingDocumentSummary } from "@/lib/funding-store";
import { getAdminSession } from "@/lib/session";
import DeleteButton from "../DeleteButton";
import { formatSize, formatWhen } from "../format";
import UploadForm from "../UploadForm";

export const metadata: Metadata = {
  title: "LAIS - Funding",
  robots: { index: false, follow: false },
};

/**
 * One funding document, shown in an iframe. The iframe's sandbox (scripts only, no same-origin)
 * and the policy its address is served with (src/funding/document-headers.ts) let the document's
 * own script run while keeping it away from this page, the admin session and the network.
 */
export default async function FundingDocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  const { id } = await params;
  const doc = z.uuid().safeParse(id).success ? await getFundingDocumentSummary(id) : null;
  if (!doc) notFound();
  // Versioned, so the iframe reloads once the document is replaced.
  const src = `/api/admin/funding/${doc.id}/html?v=${doc.updatedAt.getTime()}`;

  return (
    <main className="flex w-full flex-col gap-4 px-4 py-6">
      <div className="flex flex-col gap-1">
        <Link href="/admin/funding" className="text-sm text-brand-black/70 underline">
          All funding documents
        </Link>
        <h1 className="font-sans text-2xl text-brand-black">{doc.title}</h1>
        <p className="text-sm text-brand-black/60">
          Uploaded by {doc.createdBy}, {formatWhen(doc.createdAt)}
          {doc.updatedAt.getTime() !== doc.createdAt.getTime() && ` · replaced by ${doc.updatedBy}, ${formatWhen(doc.updatedAt)}`} ·{" "}
          {formatSize(doc.bytes)} ·{" "}
          <a href={src} target="_blank" rel="noopener" className="underline">
            Open on its own
          </a>
        </p>
      </div>

      <iframe
        src={src}
        title={doc.title}
        sandbox="allow-scripts"
        referrerPolicy="no-referrer"
        className="h-[80vh] w-full rounded-sm border border-brand-black/20 bg-white"
      />

      <details className="max-w-3xl">
        <summary className="cursor-pointer text-brand-black">Replace or delete</summary>
        <div className="mt-4 flex flex-col gap-6">
          <UploadForm replace={{ id: doc.id, title: doc.title }} />
          <DeleteButton id={doc.id} title={doc.title} />
        </div>
      </details>
    </main>
  );
}
