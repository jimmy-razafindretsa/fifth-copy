/** Why `deleteMyData` refused (success never returns: it redirects to `/?deleted=1`). */
export type DeleteMyDataResult = {
  ok: false;
  /** `mismatch`: the typed confirmation is wrong; `unauthenticated`: nobody to delete; `failed`: try again. */
  code: "mismatch" | "unauthenticated" | "failed";
};

/** What a guest (or an account without a username) types to confirm. */
export const GUEST_CONFIRMATION = "DELETE";
