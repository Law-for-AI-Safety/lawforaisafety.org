"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { sendJson } from "../../api";

export default function DeleteButton({ id, title }: { id: string; title: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function remove() {
    if (!window.confirm(`Delete "${title}"? This can't be undone.`)) return;
    setError(null);
    startTransition(async () => {
      try {
        await sendJson(`/api/admin/funding/${id}`, "DELETE");
        router.push("/admin/funding");
      } catch (err) {
        setError((err as Error).message);
      }
    });
  }

  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        onClick={remove}
        disabled={pending}
        className="self-start rounded-sm border border-brand-red px-4 py-2 text-brand-red disabled:opacity-60"
      >
        {pending ? "Deleting…" : "Delete document"}
      </button>
      {error && (
        <p role="alert" className="text-sm text-brand-red">
          {error}
        </p>
      )}
    </div>
  );
}
