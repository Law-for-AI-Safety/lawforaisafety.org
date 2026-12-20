"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { readHtmlFile } from "@/funding/upload";
import { sendJson } from "../../api";

/**
 * Uploads a new funding document, or with `replace`, a new version of an existing one. The file
 * is read here and sent as text; the server checks that text again.
 */
export default function UploadForm({ replace }: { replace?: { id: string; title: string } }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = form.elements as HTMLFormControlsCollection & { title: HTMLInputElement; file: HTMLInputElement };
    setError(null);
    setDone(false);
    startTransition(async () => {
      const file = await readHtmlFile(fields.file.files?.[0]);
      if (!file.ok) {
        setError(file.error);
        return;
      }
      const body = { title: fields.title.value, html: file.html };
      try {
        if (replace) {
          await sendJson(`/api/admin/funding/${replace.id}`, "PUT", body);
          form.reset();
          setDone(true);
          router.refresh();
        } else {
          const { id } = await sendJson("/api/admin/funding", "POST", body);
          router.push(`/admin/funding/${id}`);
        }
      } catch (err) {
        setError((err as Error).message);
      }
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-brand-black">Title</span>
        <input
          name="title"
          required
          maxLength={200}
          defaultValue={replace?.title}
          className="rounded-sm border border-brand-black/20 px-3 py-2"
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm font-medium text-brand-black">{replace ? "New version (.html file)" : "HTML file"}</span>
        <input name="file" type="file" accept=".html,.htm,text/html" className="text-sm" />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="self-start rounded-sm bg-brand-navy px-4 py-2 text-brand-white disabled:opacity-60"
      >
        {pending ? "Uploading…" : replace ? "Replace document" : "Upload document"}
      </button>
      {error && (
        <p role="alert" className="text-sm text-brand-red">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="text-sm text-brand-black/70">
          Replaced.
        </p>
      )}
    </form>
  );
}
