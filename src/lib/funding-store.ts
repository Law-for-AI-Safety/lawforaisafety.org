import { desc, eq, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { fundingDocuments } from "@/drizzle/schema";

/** Database reads and writes for the funding documents. Callers check permissions first; nothing here does. */

export type FundingDocument = typeof fundingDocuments.$inferSelect;
/** A document as the list shows it: everything but the HTML, plus its size. */
export type FundingDocumentSummary = Omit<FundingDocument, "html"> & { bytes: number };

const summaryColumns = {
  id: fundingDocuments.id,
  title: fundingDocuments.title,
  createdBy: fundingDocuments.createdBy,
  createdAt: fundingDocuments.createdAt,
  updatedBy: fundingDocuments.updatedBy,
  updatedAt: fundingDocuments.updatedAt,
  bytes: sql<number>`octet_length(${fundingDocuments.html})`.mapWith(Number),
};

/** Every document, most recently changed first, without its HTML. */
export async function listFundingDocuments(): Promise<FundingDocumentSummary[]> {
  return db.select(summaryColumns).from(fundingDocuments).orderBy(desc(fundingDocuments.updatedAt));
}

export async function getFundingDocumentSummary(id: string): Promise<FundingDocumentSummary | null> {
  const [row] = await db.select(summaryColumns).from(fundingDocuments).where(eq(fundingDocuments.id, id));
  return row ?? null;
}

export async function getFundingDocumentHtml(id: string): Promise<string | null> {
  const [row] = await db.select({ html: fundingDocuments.html }).from(fundingDocuments).where(eq(fundingDocuments.id, id));
  return row?.html ?? null;
}

export async function insertFundingDocument(entry: { title: string; html: string; by: string }): Promise<string> {
  const [row] = await db
    .insert(fundingDocuments)
    .values({ title: entry.title, html: entry.html, createdBy: entry.by, updatedBy: entry.by })
    .returning({ id: fundingDocuments.id });
  return row.id;
}

/** Overwrites a document's title and HTML. False when there is no such document. */
export async function replaceFundingDocument(id: string, entry: { title: string; html: string; by: string }): Promise<boolean> {
  const rows = await db
    .update(fundingDocuments)
    .set({ title: entry.title, html: entry.html, updatedBy: entry.by, updatedAt: new Date() })
    .where(eq(fundingDocuments.id, id))
    .returning({ id: fundingDocuments.id });
  return rows.length > 0;
}

/** The deleted document's title, or null when there was none. */
export async function removeFundingDocument(id: string): Promise<string | null> {
  const [row] = await db.delete(fundingDocuments).where(eq(fundingDocuments.id, id)).returning({ title: fundingDocuments.title });
  return row?.title ?? null;
}
