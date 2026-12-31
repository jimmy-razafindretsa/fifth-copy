"use server";

import { parseRoomCode } from "@fifth-copy/protocol";
import { limitCode, requestIpSubject, requestSubject } from "@/server/limiter";
import { codeInputSchema } from "../schema";
import { findLobbyByCode } from "../queries/get-lobby-by-code";
import type { JoinByCodeResult } from "../types";

// Resolves a typed room code to an open lobby. Read-only: creates no guest. Every attempt is
// checked before the lookup (#207, #699): per (guest or IP, code), so a class behind one address
// can all join its lobby, and against the distinct-code budgets of the subject, its address and the
// app (#1035), so codes cannot be guessed fast.
export async function joinByCode(input: { code: string }): Promise<JoinByCodeResult> {
  const parsed = codeInputSchema.safeParse(input);
  const code = parsed.success ? parseRoomCode(parsed.data.code) : null;
  const who = { client: await requestSubject(), address: await requestIpSubject() };
  if (!(await limitCode("join-by-code", who, code)).ok) {
    return { ok: false, error: "rate-limited" };
  }
  if (!code) return { ok: false, error: "invalid-format" };

  const lobby = await findLobbyByCode(code);
  if (!lobby) return { ok: false, error: "not-found" };
  if (lobby.status !== "WAITING") return { ok: false, error: "closed" };
  return { ok: true, code };
}
