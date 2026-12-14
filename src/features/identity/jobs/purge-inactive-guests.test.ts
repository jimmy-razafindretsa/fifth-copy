import "dotenv/config";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createPrismaClient } from "@/server/db-client";
import { MODEL_NAMES } from "@/server/db-models";
import { durationMs, type JobContext, type JobLogger } from "@/worker/job";
import { FsAvatarStore } from "../avatars/fs-store";
import { deleteUserWith, DeleteUserError } from "../delete/delete-user";
import { loadFeatureDeletionSteps } from "../delete/feature-steps";
import {
  createPurgeInactiveGuestsJob,
  GUEST_RETENTION_DAYS,
  PURGE_GUESTS_BATCH,
  PURGE_GUESTS_MAX_BATCHES,
  purgeInactiveGuests,
} from "./purge-inactive-guests";
import { featureDeletionSteps } from "@/worker/deletion-steps";
import { purgeInactiveGuestsJob } from "@/worker/registry";

// #86: guests inactive for longer than the period of docs/privacy/retention.md are deleted by a weekly
// worker job (ADR 0011), through the deletion of #81 (`deleteUser`), so every feature's rows go with
// them. DB tests use the test database (ADR 0003) and scope runs to their own guests.

// eslint-disable-next-line no-restricted-properties
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const NOW = new Date("2026-12-14T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const repo = (...p: string[]) => readFileSync(path.join(__dirname, "../../../..", ...p), "utf8");
const FEATURES = path.resolve(__dirname, "../..");

type Line = { msg: string; fields?: Record<string, string | number | boolean | null> };
const recorder = () => {
  const lines: Line[] = [];
  const log: JobLogger = {
    info: (msg, fields) => lines.push({ msg, fields }),
    error: (msg, fields) => lines.push({ msg, fields }),
  };
  return { lines, log };
};

describe("guest retention period (C2, C5)", () => {
  it("C5 GUEST_RETENTION_DAYS is the 12 months approved on 2026-10-04", () => {
    expect(GUEST_RETENTION_DAYS).toBe(365);
  });

  it("C2 the same number is the guest row of docs/privacy/retention.md, in 12 months", () => {
    const row = repo("docs/privacy/retention.md")
      .split("\n")
      .find((l) => l.startsWith("| Inactive guest accounts"));
    expect(row).toBeTruthy();
    expect(row).toContain(`12 months (${GUEST_RETENTION_DAYS} days)`);
    expect(row).toContain("`identity.purge-guests`");
  });

  it("C2 the privacy page states the same 12 months", () => {
    // Still in the future tense: guests with an avatar wait for proposed ADR 0029 (see the job).
    const fr = repo("src/features/privacy/content/privacy.fr.ts");
    const en = repo("src/features/privacy/content/privacy.en.ts");
    expect(fr).toMatch(/Compte d'invité inactif : [^"]*12 mois/);
    expect(en).toMatch(/Inactive guest account: [^"]*12 months/);
  });
});

describe("purgeInactiveGuestsJob (C1, C3)", () => {
  it("C1 deletes in batches of 100, a bounded number of batches per run", () => {
    expect(PURGE_GUESTS_BATCH).toBe(100);
    expect(PURGE_GUESTS_MAX_BATCHES).toBeGreaterThan(0);
    expect(PURGE_GUESTS_MAX_BATCHES).toBeLessThanOrEqual(50);
  });

  it("C3 runs weekly and is listed in the worker registry that main.ts runs", () => {
    expect(purgeInactiveGuestsJob.name).toBe("identity.purge-guests");
    expect(durationMs(purgeInactiveGuestsJob.every)).toBe(7 * DAY);
    expect(repo("src/worker/registry.ts")).toMatch(
      /export const purgeInactiveGuestsJob = createPurgeInactiveGuestsJob\(\{\s*featureSteps: featureDeletionSteps,\s*\}\);[\s\S]*export const jobs[^;]*purgeInactiveGuestsJob/,
    );
    expect(repo("src/worker/main.ts")).toMatch(/import \{ jobs \} from "\.\/registry";/);
  });

  it("the worker's deletion carries every feature's deletion steps (the worker never loads feature indexes)", async () => {
    const expected = await loadFeatureDeletionSteps(FEATURES);
    const steps = featureDeletionSteps;
    expect(new Set(steps)).toEqual(new Set(expected));
    expect(steps).toHaveLength(expected.length);
  });
});

describe.skipIf(!testDatabaseUrl)("purgeInactiveGuests against the test database", () => {
  const db = createPrismaClient(testDatabaseUrl ?? "postgresql://unused");
  const PREFIX = "test-purge-guests-";
  const avatars = new FsAvatarStore(mkdtempSync(path.join(tmpdir(), "fc-purge-guests-")));
  const recorded: string[] = [];
  let scope: string[] = [];

  /** The worker's deletion (#81 `deleteUserWith`), bound to the test database. */
  const deleteUser = vi.fn((id: string) =>
    deleteUserWith(
      {
        db,
        avatars,
        record: (e) => recorded.push(e.userId),
        warn: () => {},
        modelNames: MODEL_NAMES,
        steps: featureDeletionSteps,
      },
      id,
    ),
  );

  const cleanup = async () => {
    await db.race.deleteMany({ where: { id: { startsWith: PREFIX } } });
    await db.user.deleteMany({ where: { typistName: { startsWith: PREFIX } } });
  };

  const user = async (idleMs: number, data: { isGuest?: boolean; avatarKey?: string } = {}) => {
    const { id } = await db.user.create({
      data: {
        typistName: `${PREFIX}${randomUUID().slice(0, 8)}`,
        lastSeenAt: new Date(NOW.getTime() - idleMs),
        ...data,
      },
    });
    scope.push(id);
    return id;
  };

  const exists = async (id: string) => (await db.user.count({ where: { id } })) === 1;

  const run = (opts: { batch?: number; log?: JobLogger; del?: typeof deleteUser } = {}) =>
    purgeInactiveGuests({
      now: NOW,
      db,
      deleteUser: opts.del ?? deleteUser,
      userIds: scope,
      batch: opts.batch,
      log: opts.log,
    });

  beforeEach(async () => {
    await cleanup();
    scope = [];
    recorded.length = 0;
    deleteUser.mockClear();
  });

  afterAll(async () => {
    await cleanup();
    await db.$disconnect();
  });

  it("C1 deletes guests idle longer than the period, and only them", async () => {
    const gone = await user(GUEST_RETENTION_DAYS * DAY + HOUR);
    const stays = await user(GUEST_RETENTION_DAYS * DAY - HOUR);
    const account = await user(2 * GUEST_RETENTION_DAYS * DAY, { isGuest: false });

    expect(await run()).toBe(1);
    expect(await exists(gone)).toBe(false);
    expect(await exists(stays)).toBe(true);
    expect(await exists(account)).toBe(true);
    expect(deleteUser).toHaveBeenCalledTimes(1);
    expect(recorded).toEqual([gone]);
  });

  it("C1 goes through deleteUser: the guest's race results go with it", async () => {
    const gone = await user(GUEST_RETENTION_DAYS * DAY + DAY);
    const raceId = `${PREFIX}${randomUUID()}`;
    await db.race.create({
      data: {
        id: raceId,
        textContent: "le chat",
        textLanguage: "FR",
        textWordCount: 2,
        settings: {},
        startedAt: NOW,
        engineVersion: "0.1.0",
        protocolVersion: 1,
        results: {
          create: {
            desk: 1,
            userId: gone,
            name: "Typist",
            isBot: false,
            place: 1,
            status: "FINISHED",
            wpm: 50,
            rawWpm: 50,
            cleanWpm: 50,
            adjustedWpm: 50,
            accuracy: 1,
            progress: 1,
            correct: 7,
            errors: 0,
            total: 7,
            durationMs: 10_000,
            finishedAtMs: 10_000,
            bonusesSent: 0,
            bonusesReceived: 0,
            bonusLog: [],
            engineVersion: "0.1.0",
          },
        },
      },
    });

    expect(await run()).toBe(1);
    expect(await db.raceResult.count({ where: { userId: gone } })).toBe(0);
  });

  it("C1 works in batches of `batch` until none is left, and is idempotent", async () => {
    const old = await Promise.all(Array.from({ length: 5 }, () => user(400 * DAY)));
    expect(await run({ batch: 2 })).toBe(5);
    for (const id of old) expect(await exists(id)).toBe(false);
    expect(await run({ batch: 2 })).toBe(0);
    expect(deleteUser).toHaveBeenCalledTimes(5);
  });

  it("C1 stops after PURGE_GUESTS_MAX_BATCHES batches: bounded work per run", async () => {
    await Promise.all(Array.from({ length: PURGE_GUESTS_MAX_BATCHES + 2 }, () => user(400 * DAY)));
    expect(await run({ batch: 1 })).toBe(PURGE_GUESTS_MAX_BATCHES);
    expect(await run({ batch: 1 })).toBe(2);
  });

  it("keeps a guest with avatar files: the worker cannot reach them yet (proposed ADR 0029)", async () => {
    const withAvatar = await user(400 * DAY, { avatarKey: "x/1700000000000" });
    const { lines, log } = recorder();
    expect(await run({ log })).toBe(0);
    expect(await exists(withAvatar)).toBe(true);
    expect(lines.at(-1)).toEqual({
      msg: "inactive guests purged",
      fields: { deleted: 0, keptWithAvatar: 1, batches: 1 },
    });
  });

  it("a guest deleted meanwhile (its own deletion, a merge) is skipped, not an error", async () => {
    const a = await user(400 * DAY);
    const b = await user(400 * DAY);
    const del = vi.fn(async (id: string) => {
      if (id === a) throw new DeleteUserError("Unknown user");
      return deleteUser(id);
    });
    expect(await run({ del })).toBe(1);
    expect(await exists(b)).toBe(false);
  });

  it("any other failure stops the run (the scheduler records it; nothing is half deleted)", async () => {
    await user(400 * DAY);
    const del = vi.fn(async () => {
      throw new DeleteUserError("No deletion step registered for: Lobby");
    });
    await expect(run({ del })).rejects.toThrow("No deletion step registered");
  });

  it("the job logs counts only: no id, no name", async () => {
    const gone = await user(400 * DAY);
    const { lines, log } = recorder();
    // the registered job is this factory's default; scoped here to this test's guests
    const job = createPurgeInactiveGuestsJob({
      featureSteps: featureDeletionSteps,
      userIds: scope,
      deleteUser,
    });
    expect(job.name).toBe(purgeInactiveGuestsJob.name);
    await job.run({ db, now: NOW, log } as JobContext);
    expect(await exists(gone)).toBe(false);
    const text = JSON.stringify(lines);
    expect(text).not.toContain(gone);
    expect(text).not.toContain(PREFIX);
  });
});
