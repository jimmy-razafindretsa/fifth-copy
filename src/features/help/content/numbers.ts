import { MAX_BOTS, MIN_TYPISTS_TO_START } from "@fifth-copy/protocol";
import { RESET_CODE_LENGTH, RESET_CODE_TTL_MS } from "@/features/identity";

/**
 * The numbers a help text may quote (`{n:<key>}`, #395 C5): each one read from the code's own constant,
 * so the help never states a limit the product no longer has.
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
} as const;

export type HelpNumberKey = keyof typeof HELP_NUMBERS;
