import "dotenv/config";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createPrismaClient } from "@/server/db-client";
import { LAST_SEEN_EVERY_MS, touchLastSeen, touchRacersLastSeen } from "./last-seen";

// #86 C4: `lastSeenAt` is the activity clock the guest purge reads (docs/privacy/retention.md: "no race,
// sign-in or settings change"). It moves at most once a day, and every identity write action, and the
// results filing route (races), move it.

// eslint-disable-next-line no-restricted-properties
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = new Date("2026-12-14T12:00:00Z");
const src = (...p: string[]) => readFileSync(path.join(__dirname, ...p), "utf8");
const root = (...p: string[]) => readFileSync(path.join(__dirname, "../../..", ...p), "utf8");

describe("touchLastSeen wiring (C4)", () => {
  it("is exported from @/features/identity", () => {
    expect(src("index.ts")).toMatch(/export \{[^}]*\btouchLastSeen\b[^}]*\} from "\.\/last-seen";/);
  });

  it("moves at most once a day", () => {
    expect(LAST_SEEN_EVERY_MS).toBe(DAY);
  });

  it.each([
    ["actions/update-preferences.ts"],
    ["actions/upload-avatar.ts"],
    ["actions/sign-in.ts"],
    ["actions/save-clerk-outfit.ts"],
  ])("the identity write action %s calls it", (file) => {
    expect(src(file)).toMatch(/touchLastSeen\(/);
  });

  it("the OAuth sign-in hook calls it", () => {
    expect(src("server.ts")).toMatch(/touchLastSeen\(accountId\)/);
  });

  it("the results filing route touches every filed racer", () => {
    const route = root("src/app/api/internal/races/[id]/results/route.ts");
    expect(route).toMatch(/afterSave: \[[^\]]*touchRacersLastSeen[^\]]*\]/);
    expect(root("src/features/identity/server.ts")).toMatch(/touchRacersLastSeen/);
  });
});

describe.skipIf(!testDatabaseUrl)("touchLastSeen against the test database", () => {
  const db = createPrismaClient(testDatabaseUrl ?? "postgresql://unused");
  const PREFIX = "test-last-seen-";

  const cleanup = () => db.user.deleteMany({ where: { typistName: { startsWith: PREFIX } } });
  const guest = async (lastSeenAt: Date) =>
    (
      await db.user.create({
        data: { typistName: `${PREFIX}${randomUUID().slice(0, 8)}`, lastSeenAt },
      })
    ).id;
  const seen = async (id: string) =>
    (await db.user.findUniqueOrThrow({ where: { id }, select: { lastSeenAt: true } })).lastSeenAt;

  beforeEach(cleanup);
  afterAll(async () => {
    await cleanup();
    await db.$disconnect();
  });

  it("moves lastSeenAt to now when the last move is a day old or more", async () => {
    const id = await guest(new Date(NOW.getTime() - DAY));
    expect(await touchLastSeen(id, { db, now: NOW })).toBe(true);
    expect(await seen(id)).toEqual(NOW);
  });

  it("writes nothing when lastSeenAt moved less than a day ago", async () => {
    const recent = new Date(NOW.getTime() - 23 * HOUR);
    const id = await guest(recent);
    expect(await touchLastSeen(id, { db, now: NOW })).toBe(false);
    expect(await seen(id)).toEqual(recent);
  });

  it("an unknown id writes nothing and does not throw", async () => {
    expect(await touchLastSeen("no-such-user", { db, now: NOW })).toBe(false);
  });

  it("the after-save step touches the chunk's racers, at most once a day each", async () => {
    const old = await guest(new Date(NOW.getTime() - 400 * DAY));
    const recent = new Date(NOW.getTime() - HOUR);
    const fresh = await guest(recent);
    await db.$transaction((tx) =>
      touchRacersLastSeen(tx, { results: [{ userId: old }, { userId: fresh }] }, NOW),
    );
    expect(await seen(old)).toEqual(NOW);
    expect(await seen(fresh)).toEqual(recent);
  });
});
