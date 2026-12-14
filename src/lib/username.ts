/**
 * Canonical form for case-insensitive username uniqueness (stored in User.usernameNormalized). The one
 * normalizer for every username lookup: sign-up, sign-in (`verifyCredentials`), recovery, resets.
 */
export function normalizeUsername(username: string): string {
  return username.normalize("NFKC").trim().toLowerCase();
}

/**
 * True when `text` holds a control character (U+0000 to U+001F); Postgres rejects NUL outright. The one
 * guard for every typed username: the identity feature's `usernameLookup` and `verifyCredentials` (#812).
 */
export function hasControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) < 0x20) return true;
  return false;
}
