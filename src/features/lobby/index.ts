// Registers the Lobby step of the guest merge (#56); mergeGuestInto refuses to run without it.
import "./merge-step";
// Account deletion steps (#81): exported by ./deletion-steps, registered here (this index is a declared
// side effect); deleteUser refuses to run without them.
import { registerDeletionSteps } from "@/features/identity";
import { deletionSteps } from "./deletion-steps";
registerDeletionSteps(deletionSteps);
export { createLobby } from "./actions/create-lobby";
export { createPracticeLobby } from "./actions/create-practice-lobby";
export { quickRace } from "./actions/quick-race";
export { createInvite } from "./actions/create-invite";
export { joinByCode } from "./actions/join-by-code";
export { peekInvite, redeemInvite } from "./actions/redeem-invite";
export { INVITE_TOKEN_RE } from "./invite-token";
export { mintRaceToken } from "./actions/mint-race-token";
// #999 C12, C13: the reusable spectator link, its spectator mint, and the race page's code entry
export { createSpectatorLink } from "./actions/create-spectator-link";
export { mintSpectatorToken } from "./actions/mint-spectator-token";
export { RoomCodeGate, type RoomCodeGateLabels } from "./components/room-code-gate";
export { InlineError } from "./components/inline-error";
export { LobbyEntries } from "./components/lobby-entries";
export { QuickRaceButton } from "./components/quick-race-button";
export { PracticeButton } from "./components/practice-button";
export type {
  CreateInviteResult,
  CreateLobbyResult,
  JoinByCodeResult,
  ListOpenLobbiesResult,
  OpenLobby,
  PeekInviteResult,
  QuickRaceResult,
  RaceTokenResult,
  RedeemInviteResult,
  SpectatorTokenResult,
  CreateSpectatorLinkResult,
  ProveRoomCodeResult,
} from "./types";
export type { CreateLobbyOptions } from "./actions/create-lobby";
export { LobbyScreen } from "./components/lobby-screen";
export { InvitePage } from "./components/invite-page";
export { InviteRefused } from "./components/invite-refused";
