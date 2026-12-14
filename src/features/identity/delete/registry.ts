import type { MergeTx } from "../merge/registry";

// The account deletion extension point (#81, mirrors the guest merge of #56). Every feature that stores
// rows pointing at a User exports its steps from src/features/<feature>/deletion-steps.ts and registers
// them from its index.ts; deleteUser runs them all in one transaction, then deletes the User row.
// coverage.test.ts fails the build when a model related to User has no step, and deleteUser refuses to
// run when one is missing at runtime (fail closed: nothing is half deleted).

/** The interactive transaction client a step writes through (Prisma's TransactionClient). */
export type DeletionTx = MergeTx;

export type DeletionStep = {
  /** The Prisma model this step clears (a key of Prisma.ModelName). */
  model: string;
  /** Removes (or unlinks) every row of `model` pointing at `userId`; returns how many it touched. */
  run(tx: DeletionTx, userId: string): Promise<number>;
};

/** The User row itself: deleted by deleteUser after every step. */
export const DELETION_IGNORED_MODELS: readonly string[] = ["User"];

const steps: DeletionStep[] = [];

/** Adds a step (once); returns a function that removes it (tests). */
export function registerDeletionStep(step: DeletionStep): () => void {
  if (!steps.includes(step)) steps.push(step);
  return () => {
    const i = steps.indexOf(step);
    if (i >= 0) steps.splice(i, 1);
  };
}

/** Registers a feature's exported steps (its `deletion-steps.ts`). */
export function registerDeletionSteps(list: readonly DeletionStep[]): void {
  for (const step of list) registerDeletionStep(step);
}

/** The registered steps, in registration order. */
export function deletionSteps(): readonly DeletionStep[] {
  return [...steps];
}

/**
 * Models that must have a step but have none, among `modelNames` (Prisma.ModelName values), given the
 * models known to hold no user data (`MODELS_WITHOUT_USER`, checked against the schema by the merge's
 * coverage test) and the steps passed in.
 */
export function modelsWithoutDeletionStep(
  modelNames: readonly string[],
  withoutUser: readonly string[],
  registered: readonly DeletionStep[] = steps,
): string[] {
  const covered = new Set(registered.map((s) => s.model));
  return modelNames.filter(
    (m) => !covered.has(m) && !DELETION_IGNORED_MODELS.includes(m) && !withoutUser.includes(m),
  );
}
