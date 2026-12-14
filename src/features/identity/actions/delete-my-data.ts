"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { env } from "@/env";
import { THEME_COOKIE } from "@/features/preferences";
import { LOCALE_COOKIE } from "@/i18n/locale";
import {
  GUEST_COOKIE,
  requireViewer,
  signOut as authSignOut,
  UnauthenticatedError,
  verifyGuestCookie,
} from "@/server/auth";
import { db } from "@/server/db";
import { logger } from "@/server/logger";
import { throttleDeleteMyData, throttledMessage } from "../auth/throttle";
import { deleteUser } from "../delete/delete-user";
import { confirmationWord, type DeleteMyDataResult } from "./delete-my-data-state";

/**
 * "Delete my data" (#81 C5, Law 25 s. 28): the viewer deletes their own User row and everything it owns
 * (`deleteUser`: one transaction over every registered step, then the avatar files). Authorized here,
 * never in the UI: the id is the session's or the signed guest cookie's (`requireViewer`, ADR 0009),
 * never a form field, so nobody can name another user. The typed confirmation must equal the account's
 * username, or `DELETE` for a guest (and an account signed in only through a provider, which has no
 * username); anything else deletes nothing. On success the session cookie, `fc_guest`, `theme` and
 * `locale` are cleared and the viewer lands on `/?deleted=1`, the final bilingual notice.
 *
 * Attempts are budgeted per viewer (`delete-my-data`, ADR 0020), spent once the viewer is known and
 * before any lookup. A signed-in account whose browser still carries a validly signed `fc_guest` cookie
 * naming another, unmerged guest also deletes that guest: the cookie is cleared, so nothing could reach
 * that guest afterwards, and its data must not outlive the request.
 *
 * Presence and other live keys need no action (ADR 0008): nothing durable lives in Redis, and every key
 * that can carry this user's id expires on its own TTL: the race server's rooms, seats and presence, and
 * the web app's short-lived keys (rate-limit buckets, ADR 0020; the recovery-code reveal; code proofs).
 * The action's only Redis use is its own rate-limit bucket. A race token already minted for this user stops at its short
 * expiry, and the results it files find no user.
 */
const confirmation = z.string().max(64);

export async function deleteMyData(form: FormData): Promise<DeleteMyDataResult> {
  let viewerId: string;
  try {
    viewerId = (await requireViewer()).id;
  } catch (error) {
    if (error instanceof UnauthenticatedError) return { ok: false, code: "unauthenticated" };
    throw error;
  }
  const verdict = await throttleDeleteMyData(viewerId);
  if (!verdict.ok) {
    return {
      ok: false,
      code: "rate-limited",
      message: await throttledMessage(verdict.retryAfterMs),
    };
  }
  const typed = confirmation.safeParse(form.get("confirmation"));
  if (!typed.success) return { ok: false, code: "mismatch" };

  const row = await db.user.findUnique({
    where: { id: viewerId },
    select: { isGuest: true, username: true },
  });
  if (!row) return { ok: false, code: "unauthenticated" };
  if (typed.data.trim() !== confirmationWord(row)) return { ok: false, code: "mismatch" };

  try {
    await deleteUser(viewerId);
  } catch (error) {
    logger.warn("delete my data failed", {
      error: error instanceof Error ? error.name : "unknown",
    });
    return { ok: false, code: "failed" };
  }

  const jar = await cookies();
  await deleteOtherGuest(jar.get(GUEST_COOKIE)?.value, viewerId);
  await authSignOut({ redirect: false });
  for (const name of [GUEST_COOKIE, THEME_COOKIE, LOCALE_COOKIE]) jar.delete(name);
  redirect("/?deleted=1");
}

/**
 * The guest named by a validly signed `fc_guest` cookie, when it is not the viewer (an account session
 * over an unmerged guest), is deleted too. Only guest rows: a cookie can never name an account here.
 * A failure is logged and does not undo the viewer's deletion, which has committed.
 */
async function deleteOtherGuest(raw: string | undefined, viewerId: string): Promise<void> {
  const guestId = verifyGuestCookie(raw, env.AUTH_SECRET);
  if (guestId === null || guestId === viewerId) return;
  const guest = await db.user.findUnique({ where: { id: guestId }, select: { isGuest: true } });
  if (!guest?.isGuest) return;
  try {
    await deleteUser(guestId);
  } catch (error) {
    logger.warn("delete my data: guest cleanup failed", {
      error: error instanceof Error ? error.name : "unknown",
      userId: guestId,
    });
  }
}
