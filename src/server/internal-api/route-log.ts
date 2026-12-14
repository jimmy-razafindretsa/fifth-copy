import "server-only";
import { INTERNAL_REQUEST_ID_HEADER, internalErrorSchema } from "@fifth-copy/protocol";
import { logger, type Logger } from "@/server/logger";
import { acceptRequestId } from "./request-id";

/**
 * Wraps a race server -> web internal route (`src/app/api/internal/**`, #1008): every answer, refusals
 * included, is one `internal` line bound to the call's `requestId` (the received `x-fc-request-id`
 * when it matches `INTERNAL_REQUEST_ID`, else a fresh id; the raw header is never logged) with the route pattern, status and outcome (the protocol error code,
 * `ok`, or `failed` for a bare 5xx): info for 2xx, warn for 4xx, error for 5xx. The id is a log field
 * only: it is read after nothing and decides nothing, so verification (`requireInternal`) and the
 * answer are exactly what they were without it. Never logs a body or a header.
 */
export function internalRoute<Rest extends unknown[]>(
  path: string,
  handle: (request: Request, ...rest: Rest) => Promise<Response>,
  base: Logger = logger,
): (request: Request, ...rest: Rest) => Promise<Response> {
  return async (request, ...rest) => {
    const log = base.with({
      requestId: acceptRequestId(request.headers.get(INTERNAL_REQUEST_ID_HEADER)),
    });
    const response = await handle(request, ...rest);
    const { status } = response;
    const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
    log[level]("internal", { path, status, outcome: await outcomeOf(response) });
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
