import type { DeletionStep } from "@/features/identity";

// Account deletion (#81): the lobbies the user hosts go with them (a race it linked keeps its rows and
// loses the link, `Race.lobbyId` SetNull). Registered by this feature's index.ts.
export const deletionSteps: readonly DeletionStep[] = [
  {
    model: "Lobby",
    run: async (tx, userId) => (await tx.lobby.deleteMany({ where: { hostUserId: userId } })).count,
  },
];
