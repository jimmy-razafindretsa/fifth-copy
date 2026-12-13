import "server-only";
import type { Viewer } from "@/server/auth";
import { db } from "@/server/db";
import { confirmationWord } from "../actions/delete-my-data-state";

/** What the delete dialog asks the viewer to type (#81): their username, or `DELETE`. */
export async function getDeletionConfirmation(viewer: Viewer): Promise<string> {
  const row = await db.user.findUnique({
    where: { id: viewer.id },
    select: { isGuest: true, username: true },
  });
  return confirmationWord(row ?? { isGuest: true, username: null });
}
