import type { DeletionStep } from "@/features/identity";

// Account deletion (#81): the user's medals and personal bests go. Registered by this feature's index.ts.
export const deletionSteps: readonly DeletionStep[] = [
  {
    model: "Achievement",
    run: async (tx, userId) => (await tx.achievement.deleteMany({ where: { userId } })).count,
  },
  {
    model: "PersonalBest",
    run: async (tx, userId) => (await tx.personalBest.deleteMany({ where: { userId } })).count,
  },
];
