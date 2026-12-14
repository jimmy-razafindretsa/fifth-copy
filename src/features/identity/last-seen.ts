import type { createPrismaClient } from "@/server/db-client";

// The activity clock of a User (#86 C4). The guest purge (`identity.purge-guests`) deletes guests whose
// `lastSeenAt` is older than the retention period of docs/privacy/retention.md, whose activity is "a race,
// a sign-in or a settings change": every identity write action calls `touchLastSeen`, and the results
// filing route runs `touchRacersLastSeen` in its transaction. One conditional UPDATE, so a busy player
// costs at most one write a day.

type Db = ReturnType<typeof createPrismaClient>;
type UserWriter = { user: Pick<Db["user"], "updateMany"> };

/** `lastSeenAt` moves at most this often (one day). */
export const LAST_SEEN_EVERY_MS = 24 * 60 * 60 * 1000;

export type TouchOptions = {
  /** The client to write through; the app's by default. */
  db?: UserWriter;
  now?: Date;
};

async function touch(ids: readonly string[], db: UserWriter, now: Date): Promise<number> {
  if (ids.length === 0) return 0;
  const { count } = await db.user.updateMany({
    where: {
      id: { in: [...new Set(ids)] },
      lastSeenAt: { lte: new Date(now.getTime() - LAST_SEEN_EVERY_MS) },
    },
    data: { lastSeenAt: now },
  });
  return count;
}

/**
 * Marks `userId` as active now, unless it already was within the last day. Returns whether a row was
 * written. An unknown id writes nothing. Never throws: the caller's own write already succeeded, so a
 * failure here is logged (error name only, ADR 0028) and the next activity tries again.
 */
export async function touchLastSeen(userId: string, options: TouchOptions = {}): Promise<boolean> {
  try {
    const db = options.db ?? (await import("@/server/db")).db;
    return (await touch([userId], db, options.now ?? new Date())) > 0;
  } catch (error) {
    const { logger } = await import("@/server/logger");
    logger.warn("last seen not recorded", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return false;
  }
}

/**
 * The results filing after-save step (`AfterSaveStep` of `@/features/results/server`, composed by the
 * route): a filed race is activity for every human in the chunk. Runs inside the filing transaction.
 */
export async function touchRacersLastSeen(
  tx: UserWriter,
  filed: { results: readonly { userId: string }[] },
  now: Date = new Date(),
): Promise<void> {
  await touch(
    filed.results.map((r) => r.userId),
    tx,
    now,
  );
}
