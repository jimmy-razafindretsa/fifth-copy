import "server-only";
import { INTERNAL_REQUEST_ID_HEADER, internalErrorSchema } from "@fifth-copy/protocol";
import { logger, type Logger } from "@/server/logger";
import { acceptRequestId, newRequestId } from "./request-id";
import { requireInternal } from "./verify";

/** `requireInternal`, as handed to a route by `internalRoute`, which records whether it passed. */
export type Verify = typeof requireInternal;

/** A refusal line per outcome per this many ms at most (#1008); the rest are counted. */
export const REFUSAL_LOG_INTERVAL_MS = 1_000;

/**
 * Per process, in memory: the last emitted refusal line per outcome and how many were suppressed
 * since. Bounded: outcomes are the protocol error codes plus `failed`.
 */
const refusals = new Map<string, { at: number; suppressed: number }>();

/** Whether this refusal's line is written now, and how many were dropped before it. */
function refusalBudget(outcome: string, now: number): { emit: boolean; suppressed: number } {
  const seen = refusals.get(outcome);
  if (seen && now - seen.at < REFUSAL_LOG_INTERVAL_MS) {
    seen.suppressed += 1;
    return { emit: false, suppressed: 0 };
  }
  refusals.set(outcome, { at: now, suppressed: 0 });
  return { emit: true, suppressed: seen?.suppressed ?? 0 };
}

/**
 * Wraps a race server -> web internal route (`src/app/api/internal/**`, #1008). The handler verifies
 * through the `verify` it is given (`requireInternal`, unchanged); every answer is one `internal` line
 * with the route pattern, status and outcome (the protocol error code, `ok`, or `failed` for a bare
 * 5xx): info for 2xx, warn for 4xx, error for 5xx. Its `requestId` is the received `x-fc-request-id`
 * only when `verify` passed and the value matches `INTERNAL_REQUEST_ID`; otherwise a fresh id, and the
 * received value is never logged. A refusal by `verify` below 500 is logged at most once per outcome
 * per `REFUSAL_LOG_INTERVAL_MS` in this process, the next emitted line carrying `suppressed`; served
 * calls and 5xx are never throttled. The id decides nothing. Never logs a body or a header.
 */
export function internalRoute<Rest extends unknown[]>(
  path: string,
  handle: (verify: Verify, request: Request, ...rest: Rest) => Promise<Response>,
  base: Logger = logger,
): (request: Request, ...rest: Rest) => Promise<Response> {
  return async (request, ...rest) => {
    let verified = false;
    const verify: Verify = async (req, opts) => {
      const result = await requireInternal(req, opts);
      verified = result.ok;
      return result;
    };
    const response = await handle(verify, request, ...rest);
    const { status } = response;
    const outcome = await outcomeOf(response);
    let suppressed = 0;
    if (!verified && status < 500) {
      const budget = refusalBudget(outcome, Date.now());
      if (!budget.emit) return response;
      suppressed = budget.suppressed;
    }
    const requestId = verified
      ? acceptRequestId(request.headers.get(INTERNAL_REQUEST_ID_HEADER))
      : newRequestId();
    const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
    base.with({ requestId })[level]("internal", {
      path,
      status,
      outcome,
      ...(suppressed > 0 ? { suppressed } : {}),
    });
    return response;
  };
}

async function outcomeOf(response: Response): Promise<string> {
  if (response.ok) return "ok";
  // A refusal's body is the small protocol error object; anything else is a bare failure.
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  const parsed = internalErrorSchema.safeParse(body);
  return parsed.success ? parsed.data.error : "failed";
}
