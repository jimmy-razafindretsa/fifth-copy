// Server-only identity API (ADR 0021): what routes and server code may import beside `index.ts`.
import "server-only";
import { isClean } from "@/features/texts";
import type { OAuthSignInHooks } from "@/server/auth";
import { importOauthAvatar } from "./avatars/import-oauth-avatar";
import { mergeGuestCookieInto } from "./merge/merge-on-sign-in";
import { refreshPreferenceCookies } from "./preferences/cookies";

// After sign-in the account's stored theme and locale replace the browser's cookies (#66 C3).
export { refreshPreferenceCookies };
// The Auth.js credentials callback spends the sign-in action's budgets (#87 C5).
export { withCredentialsThrottle } from "./auth/throttle";
// A guest created by another feature's action spends the same per-address budget (#840, #1035).
export { throttleGuestCreate } from "./auth/throttle";

/**
 * What Auth.js's OAuth sign-in needs from identity (#49): the name screen of sign-up for a provider
 * login, and the guest upgrade of the request's signed `fc_guest` cookie (merge, stamp, cookie cleared),
 * then the preference cookies refreshed from the account's row (#66), and a new account's provider
 * picture imported through the upload pipeline (#52, #539; never rejects, never stores the URL).
 */
export const oauthSignInHooks: OAuthSignInHooks = {
  isCleanName: isClean,
  // the merge first (a guest's preferences fill the account's gaps), then the cookies follow the row
  mergeGuest: async (accountId) => {
    await mergeGuestCookieInto(accountId);
    await refreshPreferenceCookies(accountId);
  },
  importAvatar: (accountId, imageUrl) => importOauthAvatar(accountId, imageUrl),
};
