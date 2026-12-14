import {
  PROTOCOL_VERSION,
  raceResultsRequestSchema,
  type InternalError,
} from "@fifth-copy/protocol";
import { env } from "@/env";
import { touchRacersLastSeen } from "@/features/identity/server";
import { MAX_RESULTS_BODY_BYTES, persistRaceResults } from "@/features/results";
import { awardAchievements, recordPersonalBests } from "@/features/stats/server";
import { webNonceStore } from "@/server/internal-api/nonces";
import { logger } from "@/server/logger";
import { internalRefusalResponse, requireInternal } from "@/server/internal-api/verify";

const refuse = (status: number, error: InternalError["error"]) =>
  Response.json({ v: PROTOCOL_VERSION, error } satisfies InternalError, { status });

/**
 * `POST /api/internal/races/:id/results` (race server -> web at race end, ADR 0008, ARCHITECTURE
 * 9.3): verify the HMAC, parse the protocol schema (the path id must be the body's `raceId`), then
 * `persistRaceResults` stores the chunk in one transaction, idempotent per (race, desk). Refusals:
 * 401 bad-signature / stale-timestamp / replay, 400 bad-body, 426 version, 404 not-found; a bare
 * 503 when the nonce store is unavailable (#716). Any other failure is a bare 500 (the race server
 * retries). Never logs a body or an error detail. In the same transaction, the stats steps record the
 * chunk's personal bests and award its achievements (#999 C35, C41; results never imports stats), and
 * the identity step marks its racers active for the guest purge (#86 C4).
 */
export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const verified = await requireInternal(request, {
    secret: env.RACE_TOKEN_SECRET,
    maxBodyBytes: MAX_RESULTS_BODY_BYTES,
    nonces: webNonceStore(),
  });
  if (!verified.ok) return internalRefusalResponse(verified);
  const parsed = raceResultsRequestSchema.safeParse(verified.body);
  const { id } = await ctx.params;
  if (!parsed.success || parsed.data.raceId !== id) return refuse(400, "bad-body");
  try {
    const result = await persistRaceResults(parsed.data, {
      afterSave: [recordPersonalBests, awardAchievements, touchRacersLastSeen],
    });
    if (!result.ok) return refuse(result.error === "not-found" ? 404 : 400, result.error);
    return Response.json(result.response);
  } catch {
    logger.error("internal", { path: "/api/internal/races/:id/results" });
    return new Response(null, { status: 500 });
  }
}
