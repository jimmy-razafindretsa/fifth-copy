/** Why `deleteMyData` refused (success never returns: it redirects to `/?deleted=1`). */
export type DeleteMyDataResult = {
  ok: false;
  /**
   * `mismatch`: the typed confirmation is wrong; `unauthenticated`: nobody to delete; `failed`: try
   * again; `rate-limited`: too many attempts, `message` says when to retry.
   */
  code: "mismatch" | "unauthenticated" | "failed" | "rate-limited";
  /** The localized retry sentence of a `rate-limited` refusal. */
  message?: string;
};

/** What a guest (or an account without a username) types to confirm. */
export const GUEST_CONFIRMATION = "DELETE";

/** The word the viewer must type: the account's username, else `DELETE`. */
export function confirmationWord(row: { isGuest: boolean; username: string | null }): string {
  return !row.isGuest && row.username ? row.username : GUEST_CONFIRMATION;
}
