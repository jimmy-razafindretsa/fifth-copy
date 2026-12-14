import type { PrismaClient } from "@/generated/prisma/client";
import type { Job, JobLogger } from "@/worker/job";
import { deleteUser, DeleteUserError } from "../delete/delete-user";
import { registerDeletionSteps, type DeletionStep } from "../delete/registry";

/**
 * Inactive guest accounts are deleted after 12 months (365 days) without a race, a sign-in or a settings
 * change: docs/privacy/retention.md (the only place periods are decided), approved by the human on
 * 2026-10-04 (#86 C5). The privacy page (#76) states the same 12 months.
 */
export const GUEST_RETENTION_DAYS = 365;

/** Guests selected, then deleted one by one, per batch (#86 C1). */
export const PURGE_GUESTS_BATCH = 100;

/** The most batches one run handles (ADR 0011: bounded); the next weekly run carries on. */
export const PURGE_GUESTS_MAX_BATCHES = 20;

const DAY_MS = 24 * 60 * 60 * 1000;

export type PurgeGuestsOptions = {
  /** The run's clock: a guest is inactive when `lastSeenAt` is more than the period before it. */
  now: Date;
  /** The client to read through; the app's by default. */
  db?: Pick<PrismaClient, "user">;
  /** The deletion of one user; the app's `deleteUser` (#81, its registered steps) by default. */
  deleteUser?: (id: string) => Promise<unknown>;
  /** Narrows the guests a run sees (tests sharing a database). */
  userIds?: readonly string[];
  /** Guests per batch; `PURGE_GUESTS_BATCH` by default. */
  batch?: number;
  /** One line of counts per run, when given. */
  log?: JobLogger;
};

/**
 * One guest purge (#86, ADR 0011). Selects at most `batch` guests (`isGuest`) whose `lastSeenAt` is
 * older than `GUEST_RETENTION_DAYS` before `now`, deletes each through `deleteUser` (#81: every
 * feature's rows in one transaction, then the avatar files), and repeats while a batch comes back full,
 * at most `PURGE_GUESTS_MAX_BATCHES` times. Returns how many guests were deleted. A second run with the
 * same `now` deletes nothing (idempotent). A guest deleted meanwhile is skipped; any other failure stops
 * the run (each deletion is its own transaction, so nothing is half deleted) and the scheduler records it.
 *
 * Guests with an avatar (`avatarKey`) are kept for now: their files live on the web service's volume,
 * which the worker cannot reach (ADR 0014, 0019); deleting their rows here would leave the files behind.
 * Proposed ADR 0029 decides how the worker removes them. They are counted in the log line.
 */
export async function purgeInactiveGuests(options: PurgeGuestsOptions): Promise<number> {
  const db = options.db ?? (await import("@/server/db")).db;
  const remove = options.deleteUser ?? deleteUser;
  const batch = options.batch ?? PURGE_GUESTS_BATCH;
  const before = new Date(options.now.getTime() - GUEST_RETENTION_DAYS * DAY_MS);
  const inactive = {
    isGuest: true,
    lastSeenAt: { lt: before },
    ...(options.userIds ? { id: { in: [...options.userIds] } } : {}),
  };

  let deleted = 0;
  let batches = 0;
  while (batches < PURGE_GUESTS_MAX_BATCHES) {
    batches += 1;
    const ids = await db.user.findMany({
      where: { ...inactive, avatarKey: null },
      select: { id: true },
      orderBy: { lastSeenAt: "asc" },
      take: batch,
    });
    for (const { id } of ids) {
      try {
        await remove(id);
        deleted += 1;
      } catch (error) {
        // merged or deleted by its owner since the select: nothing left to do
        if (error instanceof DeleteUserError && error.message === "Unknown user") continue;
        throw error;
      }
    }
    if (ids.length < batch) break;
  }

  const keptWithAvatar = await db.user.count({ where: { ...inactive, avatarKey: { not: null } } });
  options.log?.info("inactive guests purged", { deleted, keptWithAvatar, batches });
  return deleted;
}

export type PurgeGuestsJobOptions = Pick<PurgeGuestsOptions, "userIds" | "deleteUser"> & {
  /**
   * Every other feature's deletion steps (#81). The web registers them from each feature's index; the
   * worker never loads an index (it would pull the features' screens and auth into its bundle), so its
   * registry hands in the same arrays (src/worker/deletion-steps.ts). They are registered before each
   * deletion; `deleteUser` refuses to run (fail closed) when one is missing.
   */
  featureSteps: readonly DeletionStep[];
};

/**
 * `identity.purge-guests` (#86, ADR 0011): once a week, the guest period of docs/privacy/retention.md
 * is enforced. Built by the worker registry (src/worker/registry.ts) with the features' deletion steps.
 */
export function createPurgeInactiveGuestsJob({
  featureSteps,
  deleteUser: remove,
  userIds,
}: PurgeGuestsJobOptions): Job {
  const deleteWithSteps = async (id: string) => {
    registerDeletionSteps(featureSteps);
    return deleteUser(id);
  };
  return {
    name: "identity.purge-guests",
    every: { days: 7 },
    run: async ({ db, now, log }) => {
      await purgeInactiveGuests({ db, now, log, userIds, deleteUser: remove ?? deleteWithSteps });
    },
  };
}
