import {
  closeLobbyResponseSchema,
  INTERNAL_REQUEST_ID_HEADER,
  raceResultsResponseSchema,
  setLobbyHostResponseSchema,
  type CloseLobbyRequest,
  type CloseLobbyResponse,
  startRaceResponseSchema,
  type RaceResultsRequest,
  type RaceResultsResponse,
  type SetLobbyHostRequest,
  type SetLobbyHostResponse,
  type StartRaceRequest,
  type StartRaceResponse,
} from "@fifth-copy/protocol";
import type { Clock, Scheduler, TimerHandle } from "../clock";
import { internalHeaders } from "../http/sign";
import { logger } from "../logger";
import { acceptRequestId, newRequestId } from "../request-id";

/**
 * The race server's port to the web app's internal API (ADR 0006 point 6). `createWebApi` is the HMAC
 * HTTP implementation; it rejects on any transport error, non-200 (redirects are not followed),
 * timeout, body over `MAX_WEB_RESPONSE_BYTES` or unparsable body.
 */
export type WebApi = {
  /** `POST /api/internal/races`: creates the Race row and picks the text. Idempotent on `raceId`. */
  startRace(request: StartRaceRequest, opts?: CallOptions): Promise<StartRaceResponse>;
  /**
   * `POST /api/internal/races/:id/results` (#189): stores one chunk of results. Idempotent per
   * (race, desk); the outbox (`persist/outbox.ts`) is the retry.
   */
  postResults(request: RaceResultsRequest, opts?: CallOptions): Promise<RaceResultsResponse>;
  /**
   * `POST /api/internal/lobbies/:id/close` (#734): the room's last human left, so the `Lobby` row
   * becomes CLOSED. Idempotent; the outbox (`persist/lobby-close.ts`) is the retry.
   */
  closeLobby(request: CloseLobbyRequest, opts?: CallOptions): Promise<CloseLobbyResponse>;
  /**
   * `POST /api/internal/lobbies/:id/host` (#137): the room's host left for good and the race server
   * promoted another human, so `Lobby.hostUserId` follows. Idempotent; the outbox
   * (`persist/lobby-host.ts`) is the retry.
   */
  setLobbyHost(request: SetLobbyHostRequest, opts?: CallOptions): Promise<SetLobbyHostResponse>;
};

/**
 * Per call (#1008): `requestId` is sent as `x-fc-request-id` and logged on the call's `web-api` line;
 * the outbox passes the same id for every retry of one delivery. Absent, a fresh id per call; a
 * malformed one is replaced. Never signed.
 */
export type CallOptions = { requestId?: string };

/** A non-200 answer from the web; `status` lets a sender tell a final 404 from a retryable failure. */
export class WebApiStatusError extends Error {
  constructor(readonly status: number) {
    super(`web api status ${status}`);
    this.name = "WebApiStatusError";
  }
}

export const WEB_API_TIMEOUT_MS = 5_000;
/** Same cap as inbound internal bodies: a start answer is a few kB of text and settings, a results
 * answer a list of desks. */
export const MAX_WEB_RESPONSE_BYTES = 64 * 1024;

/** Reads at most `max` bytes of a response body, then gives up (the rest is never buffered). */
async function readCapped(response: Response, max: number): Promise<string> {
  const tooLarge = () => new Error(`web api response too large (> ${max} bytes)`);
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) throw tooLarge();
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}

type Options = {
  /** The web app's origin (`WEB_ORIGIN`). */
  baseUrl: string;
  /** RACE_TOKEN_SECRET, shared with the web app. */
  secret: string;
  clock: Clock;
  /** Drives the timeout, so the fake scheduler controls it in tests. */
  scheduler: Scheduler;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

/**
 * Signed JSON POSTs to the web app. No retry inside a call: `host:start` is the retry and the
 * lifecycle bounds it; for results the outbox retries. Logs the path, status, outcome and `requestId`
 * only, never a body or a header.
 */
export function createWebApi({
  baseUrl,
  secret,
  clock,
  scheduler,
  fetchImpl = fetch,
  timeoutMs = WEB_API_TIMEOUT_MS,
}: Options): WebApi {
  async function post<T>(
    path: string,
    body: unknown,
    parse: (json: unknown) => T,
    opts: CallOptions = {},
  ): Promise<T> {
    // Serialised once: these exact bytes are signed and sent.
    const rawBody = JSON.stringify(body);
    // Correlation only (#1008): sent beside the signed headers, never signed itself.
    const requestId =
      opts.requestId === undefined ? newRequestId() : acceptRequestId(opts.requestId);
    const controller = new AbortController();
    let timer: TimerHandle | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      timer = scheduler.setTimeout(() => {
        controller.abort();
        reject(new Error(`web api timeout after ${timeoutMs} ms`));
      }, timeoutMs);
    });
    let status = 0;
    const call = async () => {
      const response = await fetchImpl(new URL(path, baseUrl), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...internalHeaders({ rawBody, secret, nowMs: clock.now() }),
          [INTERNAL_REQUEST_ID_HEADER]: requestId,
        },
        body: rawBody,
        signal: controller.signal,
        // A redirect is an answer from the wrong place: never followed, never re-signed elsewhere.
        redirect: "manual",
      });
      status = response.status;
      if (status !== 200) {
        await response.body?.cancel().catch(() => {});
        throw new WebApiStatusError(status);
      }
      return parse(JSON.parse(await readCapped(response, MAX_WEB_RESPONSE_BYTES)));
    };
    try {
      const result = await Promise.race([call(), timedOut]);
      log(requestId, path, status, "ok");
      return result;
    } catch (err) {
      log(requestId, path, status, "failed");
      throw err;
    } finally {
      if (timer) scheduler.clear(timer);
    }
  }

  return {
    startRace: (request, opts) =>
      post("/api/internal/races", request, (json) => startRaceResponseSchema.parse(json), opts),
    postResults: (request, opts) =>
      post(
        `/api/internal/races/${encodeURIComponent(request.raceId)}/results`,
        request,
        (json) => raceResultsResponseSchema.parse(json),
        opts,
      ),
    closeLobby: (request, opts) =>
      post(
        `/api/internal/lobbies/${encodeURIComponent(request.lobbyId)}/close`,
        request,
        (json) => closeLobbyResponseSchema.parse(json),
        opts,
      ),
    setLobbyHost: (request, opts) =>
      post(
        `/api/internal/lobbies/${encodeURIComponent(request.lobbyId)}/host`,
        request,
        (json) => setLobbyHostResponseSchema.parse(json),
        opts,
      ),
  };
}

/** A failed call is a `warn`: the outbox retries it, and logs `outbox gave up` (error) at the end. */
function log(requestId: string, path: string, status: number, outcome: "ok" | "failed") {
  logger.with({ requestId })[outcome === "ok" ? "info" : "warn"]("web-api", {
    path,
    status,
    outcome,
  });
}
