/**
 * The age GitHub, Discord and Google sign-in is for (R164, ADR 0009): their terms set it, the auth screen's
 * age line states it (`auth.providers.age`) and the help FAQ quotes it; the help content test pins both
 * (#1034). Younger students use a username or play as a guest.
 */
export const OAUTH_MIN_AGE = 13;
