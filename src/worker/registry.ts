import { createPurgeInactiveGuestsJob } from "@/features/identity/jobs/purge-inactive-guests";
import { expireLobbies } from "@/features/lobby/jobs/expire-lobbies";
import { voidStaleRaces } from "@/features/results/jobs/void-stale-races";
import { purgeKeystrokes } from "@/features/stats/jobs/purge-keystrokes";
import { rollupCharStats } from "@/features/stats/jobs/rollup-char-stats";
import { featureDeletionSteps } from "./deletion-steps";
import { heartbeat } from "./heartbeat";
import type { Job } from "./job";

/** `identity.purge-guests` (#86): weekly, with every feature's deletion steps. */
export const purgeInactiveGuestsJob = createPurgeInactiveGuestsJob({
  featureSteps: featureDeletionSteps,
});

/**
 * Every job the worker runs (ADR 0011). To add one: export a `Job` from the owning feature's
 * `jobs/` folder (src/features/<feature>/jobs/<name>.ts) and list it here; nothing else changes.
 */

export const jobs: readonly Job[] = [
  heartbeat,
  voidStaleRaces,
  expireLobbies,
  rollupCharStats,
  purgeKeystrokes,
  purgeInactiveGuestsJob,
];
