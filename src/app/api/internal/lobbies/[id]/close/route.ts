import {
  closeLobbyRequestSchema,
  PROTOCOL_VERSION,
  type CloseLobbyResponse,
  type InternalError,
} from "@fifth-copy/protocol";
import { env } from "@/env";
import { closeLobby } from "@/features/lobby/server";
import { webNonceStore } from "@/server/internal-api/nonces";
import { internalRoute } from "@/server/internal-api/route-log";
import { internalRefusalResponse, requireInternal } from "@/server/internal-api/verify";

const refuse = (status: number, error: InternalError["error"]) =>
  Response.json({ v: PROTOCOL_VERSION, error } satisfies InternalError, { status });

/** Same printable rule as the protocol's names and keys (#557): ids reach Postgres as text. */
const UNPRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Zl}\p{Zp}]/u;

/**
 * `POST /api/internal/lobbies/:id/close` (race server -> web when the last human leaves the room,
 * #734, ADR 0006 point 6): verify the HMAC and nonce, parse the protocol schema (the path id must be
 * the body's `lobbyId`), then `closeLobby` writes CLOSED once (idempotent: a repeat answers
 * `changed: false`). Refusals: 401 bad-signature / stale-timestamp / replay, 400 bad-body, 426
 * version, 404 not-found; a bare 503 when the nonce store is unavailable (#716), a bare 500 on any
 * other failure (the race server's outbox retries).
 * Logged by `internalRoute` (#1008): one `internal` line per call with its `requestId`, never a
 * body or an error detail.
 */
export const POST = internalRoute(
  "/api/internal/lobbies/:id/close",
  async (request: Request, ctx: { params: Promise<{ id: string }> }) => {
    const verified = await requireInternal(request, {
      secret: env.RACE_TOKEN_SECRET,
      nonces: webNonceStore(),
    });
    if (!verified.ok) return internalRefusalResponse(verified);
    const parsed = closeLobbyRequestSchema.safeParse(verified.body);
    const { id } = await ctx.params;
    if (!parsed.success || parsed.data.lobbyId !== id || UNPRINTABLE.test(id)) {
      return refuse(400, "bad-body");
    }
    try {
      const result = await closeLobby(id, new Date(parsed.data.closedAt));
      if (!result.ok) return refuse(404, result.error);
      return Response.json({
        v: PROTOCOL_VERSION,
        lobbyId: id,
        changed: result.changed,
      } satisfies CloseLobbyResponse);
    } catch {
      return new Response(null, { status: 500 });
    }
  },
);
