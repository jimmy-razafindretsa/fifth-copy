import { BOT_LEVEL_WPM, MAX_BOTS, MIN_TYPISTS_TO_START } from "@fifth-copy/protocol";
import {
  OAUTH_MIN_AGE,
  RECOVERY_CODE_WORDS,
  RESET_CODE_LENGTH,
  RESET_CODE_TTL_MS,
} from "@/features/identity";
import { PHONE_MAX_WIDTH_PX } from "@/lib/phone";

/**
 * The numbers a help text may quote (`{n:<key>}`, #395 C5, #1034 C4): each one read from the code's own
 * constant, so the help never states a limit the product no longer has.
 */
export const HELP_NUMBERS = {
  /** Bots a room may seat (`MAX_BOTS`, the protocol schema's limit). */
  maxBots: MAX_BOTS,
  /** Seated typists, bots included, a race needs before START (the race server's guard). */
  minTypists: MIN_TYPISTS_TO_START,
  /** Characters in a teacher reset code (#788). */
  resetCodeLength: RESET_CODE_LENGTH,
  /** Minutes a teacher reset code stays valid (#788). */
  resetCodeMinutes: RESET_CODE_TTL_MS / 60_000,
  /** Words in the one-time recovery code (#46). */
  recoveryWords: RECOVERY_CODE_WORDS,
  /** The age GitHub, Discord and Google sign-in is for (R164). */
  oauthMinAge: OAUTH_MIN_AGE,
  /** The widest viewport, in pixels, that only watches (#999 C9, the phone rule). */
  phoneMaxWidth: PHONE_MAX_WIDTH_PX,
  /** Words per minute of the slowest and the fastest bot level (`recruit`, `major`). */
  botSlowestWpm: BOT_LEVEL_WPM.recruit,
  botFastestWpm: BOT_LEVEL_WPM.major,
} as const;

export type HelpNumberKey = keyof typeof HELP_NUMBERS;
