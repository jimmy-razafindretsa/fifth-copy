import "server-only";
import {
  INTERNAL_REQUEST_ID_HEADER,
  openRoomResponseSchema,
  roomStatusResponseSchema,
  roomTypeResponseSchema,
  sharedRoomResponseSchema,
  type OpenRoomRequest,
  type OpenRoomResponse,
  type RoomStatusRequest,
  type RoomStatusResponse,
  type RoomTypeRequest,
  type RoomTypeResponse,
  type SharedRoomRequest,
  type SharedRoomResponse,
} from "@fifth-copy/protocol";
import { logger, type Logger } from "@/server/logger";
import { acceptRequestId, newRequestId } from "./request-id";
import { internalHeaders } from "./sign";

export const INTERNAL_TIMEOUT_MS = 2_000;

export type InternalCallResult<T> =
  { ok: true; data: T } | { ok: false; error: "race-server-unavailable" };

export type InternalApiClient = {
  openRoom(request: OpenRoomRequest): Promise<InternalCallResult<OpenRoomResponse>>;
  /** Which of these lobbies have a live room, its phase and desk counts (#806). Read only. */
  roomStatus(request: RoomStatusRequest): Promise<InternalCallResult<RoomStatusResponse>>;
  /**
   * The host filed PUBLIC or PRIVATE (#815): the room's answer (`ok`, `no-room`, `not-waiting`) before
   * the web writes `Lobby.type`.
   */
  setRoomType(request: RoomTypeRequest): Promise<InternalCallResult<RoomTypeResponse>>;
  /**
   * Whether two users are members of the same live room (#65, ADR 0022). Read only. Fails closed:
   * anything but a parsed 200 is `race-server-unavailable`, which callers treat as not shared.
   */
  sharedRoom(request: SharedRoomRequest): Promise<InternalCallResult<SharedRoomResponse>>;
};

type ClientOptions = {
  baseUrl: string;
  secret: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** Unix seconds, injected for tests. */
  now?: () => number;
  /**
   * The id of the web request being handled (#1008), sent on every call of this client; a malformed
   * one is replaced. Without one, each call gets a fresh id.
   */
  requestId?: string;
  /** Where the `internal-api` line of each call goes; the web logger unless a test injects one. */
  log?: Logger;
};

// Web -> race server signed internal API (ADR 0006 point 6). Extension point: `patchSettings`
// and `closeRoom` are one method each over the same `post`.
export function createInternalApiClient({
  baseUrl,
  secret,
  fetchImpl = fetch,
  timeoutMs = INTERNAL_TIMEOUT_MS,
  now = () => Math.floor(Date.now() / 1000),
  requestId,
  log = logger,
}: ClientOptions): InternalApiClient {
  const handled = requestId === undefined ? undefined : acceptRequestId(requestId);
  async function post<T>(
    path: string,
    body: unknown,
    parse: (json: unknown) => T,
  ): Promise<InternalCallResult<T>> {
    // Serialised once: these exact bytes are signed and sent.
    const rawBody = JSON.stringify(body);
    // Correlation only (#1008): the header is sent beside the signed ones, never signed itself.
    const id = handled ?? newRequestId();
    let status = 0;
    try {
      const response = await fetchImpl(new URL(path, baseUrl), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...internalHeaders({ rawBody, secret, now: now() }),
          [INTERNAL_REQUEST_ID_HEADER]: id,
        },
        body: rawBody,
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = response.status;
      if (status !== 200) return failed();
      const data = parse(await response.json());
      log.with({ requestId: id }).info("internal-api", { path, status, outcome: "ok" });
      return { ok: true, data };
    } catch {
      // Refused, timed out, or a 200 whose body is not the declared response.
      return failed();
    }

    function failed(): InternalCallResult<T> {
      // The path, status and outcome only, never a body or a header (ADR 0028).
      log.with({ requestId: id }).warn("internal-api", { path, status, outcome: "failed" });
      return { ok: false, error: "race-server-unavailable" };
    }
  }

  return {
    openRoom: (request) =>
      post("/internal/rooms", request, (json) => openRoomResponseSchema.parse(json)),
    roomStatus: (request) =>
      post("/internal/rooms/status", request, (json) => roomStatusResponseSchema.parse(json)),
    setRoomType: (request) =>
      post("/internal/rooms/type", request, (json) => roomTypeResponseSchema.parse(json)),
    sharedRoom: (request) =>
      post("/internal/rooms/shared", request, (json) => sharedRoomResponseSchema.parse(json)),
  };
}
