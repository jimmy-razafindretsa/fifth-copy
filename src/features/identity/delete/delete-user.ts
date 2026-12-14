import { z } from "zod";
import type { createPrismaClient } from "@/server/db-client";
import type { AvatarStore } from "../avatars/store";
import { MODELS_WITHOUT_USER } from "../merge/registry";
import { deletionSteps, modelsWithoutDeletionStep, type DeletionStep } from "./registry";
import { IDENTITY_DELETION_STEPS } from "./steps";

// Delete one user completely (#81, Law 25 s. 28): every registered step, then the User row, in one
// transaction; a failing step rolls everything back. The avatar files (AVATAR_DIR, ADR 0014) go after
// commit. One structured line `{ event: "user.deleted", userId }` is the record a backup restore is
// purged against (docs/privacy/backup-retention.md); it carries no other personal field.
//
// The core takes its dependencies, so the operator script (scripts/delete-user.ts) runs the very same
// code against its own client; `deleteUser` binds the app's client, avatar store and logger on first
// use (server-only modules, imported lazily so this file stays importable outside Next).

type Db = ReturnType<typeof createPrismaClient>;

export class DeleteUserError extends Error {
  override get name() {
    return "DeleteUserError";
  }
}

export type DeletedEvent = { event: "user.deleted"; userId: string };

export type DeleteUserDeps = {
  db: Pick<Db, "$transaction">;
  avatars: Pick<AvatarStore, "delete">;
  /** Writes the one `user.deleted` line. */
  record: (event: DeletedEvent) => void;
  /** A cleanup after commit failed: the error's name and the deleted id (no other field). */
  warn: (msg: string, fields: { error: string; userId: string }) => void;
  /** Every Prisma model name (`MODEL_NAMES`), for the fail-closed coverage check. */
  modelNames: readonly string[];
  /** The features' registered steps (default: the registry). Identity's own steps always run. */
  steps?: readonly DeletionStep[];
};

const userId = z.string().min(1).max(64);

/** Feature steps first, identity's last; the User row goes after both. */
export function allDeletionSteps(registered: readonly DeletionStep[] = deletionSteps()) {
  return [...registered, ...IDENTITY_DELETION_STEPS];
}

/** Rows removed or unlinked per model (`User`: 1). */
export type DeletionCounts = Record<string, number>;

export async function deleteUserWith(deps: DeleteUserDeps, id: string): Promise<DeletionCounts> {
  if (!userId.safeParse(id).success) throw new DeleteUserError("Invalid user id");
  const steps = allDeletionSteps(deps.steps);
  // Fail closed: a model with no step would keep rows pointing at a user that no longer exists, or
  // lose them silently to a cascade nobody reviewed.
  const missing = modelsWithoutDeletionStep(deps.modelNames, MODELS_WITHOUT_USER, steps);
  if (missing.length > 0) {
    throw new DeleteUserError(`No deletion step registered for: ${missing.join(", ")}`);
  }

  const counts = await deps.db.$transaction(async (tx) => {
    // Lock the row so a concurrent merge, sign-in or second deletion waits for us.
    const rows = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "User" WHERE "id" = ${id} FOR UPDATE`;
    if (rows.length === 0) throw new DeleteUserError("Unknown user");
    const result: DeletionCounts = {};
    for (const step of steps) {
      result[step.model] = (result[step.model] ?? 0) + (await step.run(tx, id));
    }
    await tx.user.delete({ where: { id } });
    result.User = 1;
    return result;
  });

  try {
    await deps.avatars.delete(id);
  } catch (error) {
    // the row is gone; the files stay until removed by hand: the id says whose
    deps.warn("avatar cleanup after deletion failed", {
      error: error instanceof Error ? error.name : "unknown",
      userId: id,
    });
  }
  deps.record({ event: "user.deleted", userId: id });
  return counts;
}

/** The app's deletion: the shared client, the AVATAR_DIR store and the structured logger. */
export async function deleteUser(id: string): Promise<DeletionCounts> {
  const [{ db }, { avatarStore }, { logger }, { MODEL_NAMES }] = await Promise.all([
    import("@/server/db"),
    import("../avatars/default-store"),
    import("@/server/logger"),
    import("@/server/db-models"),
  ]);
  return deleteUserWith(
    {
      db,
      avatars: avatarStore,
      record: (event) => logger.info("user deleted", event),
      warn: (msg, fields) => logger.warn(msg, fields),
      modelNames: MODEL_NAMES,
    },
    id,
  );
}
