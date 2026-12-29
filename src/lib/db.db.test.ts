import { sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";

describe("the database pool", () => {
  it("closes a connection soon after its last query, so the database can sleep", async () => {
    await db.execute(sql`select 1`);
    const pool = db.$client;
    expect(pool.totalCount).toBeGreaterThan(0);
    await vi.waitFor(() => expect(pool.totalCount).toBe(0), { timeout: 2500, interval: 50 });
  });
});
