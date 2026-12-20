import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { listFundingDocuments } from "@/lib/funding-store";
import { getAdminSession } from "@/lib/session";
import { formatSize, formatWhen } from "./format";
import UploadForm from "./UploadForm";

export const metadata: Metadata = {
  title: "LAIS - Funding",
  robots: { index: false, follow: false },
};

/** Grant budgets and funding write-ups, uploaded as self-contained HTML pages. Every admin may see and change them. */
export default async function FundingPage() {
  const session = await getAdminSession();
  if (!session) redirect("/admin/login");
  const documents = await listFundingDocuments();

  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-4 py-8">
      <div className="flex flex-col gap-2">
        <h1 className="font-sans text-3xl text-brand-black">Funding</h1>
        <p className="text-brand-black/70">
          Grant budgets and funding write-ups, each a self-contained HTML page. Only admins can open them. They are kept in
          the site&apos;s database, never in the code repository, which is public, so keep them out of it.
        </p>
      </div>

      {documents.length === 0 ? (
        <p className="text-brand-black/60">No documents yet.</p>
      ) : (
        <ul className="flex flex-col">
          {documents.map((doc) => (
            <li key={doc.id} className="flex flex-col border-t border-brand-black/10 py-4">
              <Link href={`/admin/funding/${doc.id}`} className="text-lg text-brand-black underline">
                {doc.title}
              </Link>
              <span className="text-sm text-brand-black/60">
                {doc.updatedAt.getTime() === doc.createdAt.getTime()
                  ? `Uploaded by ${doc.createdBy}, ${formatWhen(doc.createdAt)}`
                  : `Replaced by ${doc.updatedBy}, ${formatWhen(doc.updatedAt)}`}{" "}
                · {formatSize(doc.bytes)}
              </span>
            </li>
          ))}
        </ul>
      )}

      <section className="flex flex-col gap-3 border-t border-brand-black/10 pt-6">
        <h2 className="font-sans text-xl text-brand-black">Upload a document</h2>
        <p className="text-sm text-brand-black/70">
          A single .html file of up to 2 MB, with its styles and scripts inside it. It may use Google Fonts; other
          scripts, styles and images from elsewhere are blocked. Upload only pages you trust: a link in one can still
          lead elsewhere.
        </p>
        <UploadForm />
      </section>
    </main>
  );
}
