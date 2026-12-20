import { cleanup, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { opportunities } from "@/drizzle/schema";
import { db } from "@/lib/db";
import { dataCache } from "../../../test/next-cache";
import { createOpportunity, deleteOpportunity, publishOpportunity, updateOpportunity } from "@/lib/opportunities-flow";
import OpportunitiesPage, { metadata } from "./page";

const FIXTURE = {
  slug: "fixture-job",
  type: "job" as const,
  title: "Fixture Job",
  org: "Fixture Org",
  summary: "A short summary.",
  description: "A longer description.",
  locationCountry: "GLOBAL",
  remote: true,
  applyUrl: "https://example.com/apply",
  publishedAt: "2026-01-01",
  createdBy: "admin@example.com",
};

beforeEach(async () => {
  await db.delete(opportunities);
  await db.insert(opportunities).values(FIXTURE);
});

describe("the opportunities index page", () => {
  it("renders a heading and at least one listing", async () => {
    render(await OpportunitiesPage());
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Opportunities");
    expect(screen.getByText(FIXTURE.title)).toBeInTheDocument();
  });

  it("leaves out a listing whose deadline has passed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-31T12:00:00Z"));
    await db.insert(opportunities).values([
      { ...FIXTURE, slug: "closed-job", title: "Closed Job", deadline: "2026-10-30" },
      { ...FIXTURE, slug: "open-job", title: "Open Job", deadline: "2026-10-31" },
    ]);
    render(await OpportunitiesPage());
    expect(screen.queryByText("Closed Job")).not.toBeInTheDocument();
    expect(screen.getByText("Open Job")).toBeInTheDocument();
  });

  it("serves the listings from the cache however long passes, until a write through the flow", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-01T12:00:00Z"));
    render(await OpportunitiesPage());
    await db.insert(opportunities).values({ ...FIXTURE, slug: "inserted-job", title: "Inserted Job" });

    // A week on, with any refresh a visit started given time to finish, the list is the one cached.
    vi.setSystemTime(new Date("2026-10-08T12:00:00Z"));
    cleanup();
    render(await OpportunitiesPage());
    await dataCache.settle();
    cleanup();
    render(await OpportunitiesPage());
    expect(screen.queryByText("Inserted Job")).not.toBeInTheDocument();

    await publishOpportunity(FIXTURE.slug, "admin@example.com");
    const { type, org, summary, description, locationCountry, remote, applyUrl } = FIXTURE;
    await updateOpportunity(FIXTURE.slug, { type, title: "Edited Job", org, summary, description, locationCountry, remote, applyUrl }, "admin@example.com");
    cleanup();
    render(await OpportunitiesPage());
    expect(screen.getByText("Inserted Job")).toBeInTheDocument();
    expect(screen.getByText("Edited Job")).toBeInTheDocument();
  });

  it("drops a cached listing from the board once its closing day ends, with no write to clear the cache", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-31T12:00:00Z"));
    await db.insert(opportunities).values({ ...FIXTURE, slug: "closing-job", title: "Closing Job", deadline: "2026-10-31" });
    render(await OpportunitiesPage());
    expect(screen.getByText("Closing Job")).toBeInTheDocument();
    const cached = dataCache.size;

    vi.setSystemTime(new Date("2026-11-02T12:00:00Z"));
    cleanup();
    render(await OpportunitiesPage());
    expect(screen.queryByText("Closing Job")).not.toBeInTheDocument();
    expect(screen.getByText(FIXTURE.title)).toBeInTheDocument();
    expect(dataCache.size).toBe(cached);
  });

  it("shows a listing created through the flow at once", async () => {
    render(await OpportunitiesPage());
    const { type, org, summary, description, locationCountry, remote, applyUrl } = FIXTURE;
    await createOpportunity(
      { type, title: "Created Job", org, summary, description, locationCountry, remote, applyUrl },
      "admin@example.com",
    );

    cleanup();
    render(await OpportunitiesPage());
    expect(screen.getByText("Created Job")).toBeInTheDocument();
  });

  it("leaves out a draft until it is published, then shows it at once", async () => {
    const { type, org, summary, description, locationCountry, remote, applyUrl } = FIXTURE;
    const draft = await createOpportunity(
      { type, title: "Drafted Job", org, summary, description, locationCountry, remote, applyUrl },
      "admin@example.com",
      "draft",
    );
    render(await OpportunitiesPage());
    expect(screen.queryByText("Drafted Job")).not.toBeInTheDocument();

    await publishOpportunity(draft.slug, "admin@example.com");
    cleanup();
    render(await OpportunitiesPage());
    expect(screen.getByText("Drafted Job")).toBeInTheDocument();
  });

  it("keeps serving its cached list while drafts are written, since none of them is public", async () => {
    render(await OpportunitiesPage());
    await db.insert(opportunities).values({ ...FIXTURE, slug: "inserted-job", title: "Inserted Job" });
    const { type, org, summary, description, locationCountry, remote, applyUrl } = FIXTURE;
    const draft = await createOpportunity(
      { type, title: "Drafted Job", org, summary, description, locationCountry, remote, applyUrl },
      "admin@example.com",
      "draft",
    );
    await updateOpportunity(draft.slug, { type, title: "Redrafted Job", org, summary, description, locationCountry, remote, applyUrl }, "admin@example.com");
    await deleteOpportunity(draft.slug, "admin@example.com");

    cleanup();
    render(await OpportunitiesPage());
    expect(screen.queryByText("Inserted Job")).not.toBeInTheDocument();
  });

  it("has metadata for the canonical URL", () => {
    expect(metadata).toMatchObject({ alternates: { canonical: "/opportunities" } });
  });
});
