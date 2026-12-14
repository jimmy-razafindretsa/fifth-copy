import { deletionSteps as lobby } from "@/features/lobby/deletion-steps";
import { deletionSteps as results } from "@/features/results/deletion-steps";
import { deletionSteps as stats } from "@/features/stats/deletion-steps";
import type { PurgeGuestsJobOptions } from "@/features/identity/jobs/purge-inactive-guests";

/**
 * Every feature's account deletion steps (#81), for deletions the worker runs (the guest purge, #86).
 * The web registers them from each feature's index; the worker never loads an index (it would pull the
 * features' screens and auth into its bundle), so it lists the same arrays here. A feature that adds a
 * `deletion-steps.ts` adds it here: purge-inactive-guests.test.ts fails until it does, and `deleteUser`
 * refuses to run without it (fail closed).
 */
export const featureDeletionSteps: PurgeGuestsJobOptions["featureSteps"] = [
  ...lobby,
  ...results,
  ...stats,
];
