import type { DeletionStep } from "@/features/identity";

// Account deletion (#81): the user's race rows and per-key daily stats go. A race the user hosted keeps
// every other player's rows and only loses its host (`Race.hostUserId`, ADR 0027). Registered by this
// feature's index.ts.
export const deletionSteps: readonly DeletionStep[] = [
  {
    model: "Race",
    run: async (tx, userId) =>
      (await tx.race.updateMany({ where: { hostUserId: userId }, data: { hostUserId: null } }))
        .count,
  },
  {
    model: "RaceResult",
    run: async (tx, userId) => (await tx.raceResult.deleteMany({ where: { userId } })).count,
  },
  {
    model: "RaceKeystrokes",
    run: async (tx, userId) => (await tx.raceKeystrokes.deleteMany({ where: { userId } })).count,
  },
  {
    model: "CharStatDaily",
    run: async (tx, userId) => (await tx.charStatDaily.deleteMany({ where: { userId } })).count,
  },
  {
    model: "BigramStatDaily",
    run: async (tx, userId) => (await tx.bigramStatDaily.deleteMany({ where: { userId } })).count,
  },
];
