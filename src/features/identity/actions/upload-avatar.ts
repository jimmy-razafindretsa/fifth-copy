"use server";

import { revalidatePath } from "next/cache";
import { requireViewer } from "@/server/auth";
import { db } from "@/server/db";
import { throttleAvatarUpload, throttledMessage } from "../auth/throttle";
import { AvatarError, type AvatarErrorCode } from "../avatars/errors";
import { MAX_AVATAR_BYTES, storeAvatar, type StoredAvatarStatus } from "../avatars/store-avatar";
import { touchLastSeen } from "../last-seen";
import { uploadAvatarInput } from "../schema";

/** `status` PENDING: stored but hidden behind the default portrait until reviewed (ADR 0015). */
export type UploadAvatarResult =
  | { ok: true; version: number; status: StoredAvatarStatus }
  | { ok: false; code: AvatarErrorCode }
  /** Over the viewer's upload budget (#87 C5): the generic bilingual "try again in {m} min". */
  | { ok: false; code: "RateLimited"; retryAfterMs: number; message: string };

/**
 * Sets the viewer's own avatar (ADR 0014). Guests allowed. Reads only the `file` and `crop` fields:
 * the target is always the viewer, never an id from the form. The size cap is checked before the
 * bytes are read; storeAvatar does the rest (moderation included, ADR 0015) and commits the new key
 * before old files are removed. A rejected picture is `{ ok: false, code: "Rejected" }`: nothing
 * written, the previous avatar and row untouched.
 */
export async function uploadAvatar(formData: FormData): Promise<UploadAvatarResult> {
  const viewer = await requireViewer();
  // #87 C5: 5 uploads per minute per viewer, spent before the bytes are read or decoded
  const verdict = await throttleAvatarUpload(viewer.id);
  if (!verdict.ok) {
    const { retryAfterMs } = verdict;
    return {
      ok: false,
      code: "RateLimited",
      retryAfterMs,
      message: await throttledMessage(retryAfterMs),
    };
  }

  const file = formData.get("file");
  if (!(file instanceof Blob)) return { ok: false, code: "WrongType" };
  if (file.size > MAX_AVATAR_BYTES) return { ok: false, code: "TooLarge" };
  const input = uploadAvatarInput.safeParse({ file, crop: formData.get("crop") });
  if (!input.success) return { ok: false, code: "BadCrop" };

  const bytes = new Uint8Array(await file.arrayBuffer());
  try {
    const { version, status } = await storeAvatar(viewer.id, bytes, input.data.crop, {
      commit: async ({ key, status }) => {
        await db.user.update({
          where: { id: viewer.id },
          data: { avatarKey: key, avatarStatus: status },
        });
      },
    });
    // a settings change is activity for the guest purge (#86, docs/privacy/retention.md)
    await touchLastSeen(viewer.id, { db });
    revalidatePath("/", "layout");
    return { ok: true, version, status };
  } catch (error) {
    if (error instanceof AvatarError) return { ok: false, code: error.code };
    throw error;
  }
}
