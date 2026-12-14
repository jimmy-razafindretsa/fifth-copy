import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_RACE_SETTINGS,
  INTERNAL_HEADERS,
  INTERNAL_NONCE_HEX,
  INTERNAL_REQUEST_ID_HEADER,
  openRoomRequestSchema,
  PROTOCOL_VERSION,
  roomStatusRequestSchema,
  roomTypeRequestSchema,
  sharedRoomRequestSchema,
  type OpenRoomRequest,
  type SharedRoomRequest,
  type RoomTypeRequest,
  type RoomStatusRequest,
  type RoomCode,
} from "@fifth-copy/protocol";
import { createLogger, type LogLevel } from "@/server/logger";
import { createInternalApiClient } from "./client";
import { signInternalBody } from "./sign";
import { startRaceServerStub, unreachableUrl, type RaceServerStub } from "./stub-server";

// The client's default logger reads the env per line; the #1008 tests inject a capturing one.
vi.mock("@/env", () => ({ env: { NODE_ENV: "test" } }));

const secret = "r".repeat(32);
const request: OpenRoomRequest = {
  v: PROTOCOL_VERSION,
  lobbyId: "lob_1",
  code: "KGB-4821" as RoomCode,
  hostUserId: "usr_1",
  settings: DEFAULT_RACE_SETTINGS,
};
const opened = { v: PROTOCOL_VERSION, roomId: "lob_1", phase: "waiting", created: true };

describe("internal API client: openRoom", () => {
  let stub: RaceServerStub;

  beforeAll(async () => {
    stub = await startRaceServerStub();
  });
  beforeEach(() => {
    stub.requests.length = 0;
    stub.reply(() => ({ status: 200, body: opened }));
  });
  afterAll(() => stub.close());

  it("C3: POSTs /internal/rooms once with a schema-valid body and a valid signature over the raw body", async () => {
    const client = createInternalApiClient({ baseUrl: stub.url, secret, now: () => 1_767_225_600 });
    await expect(client.openRoom(request)).resolves.toEqual({ ok: true, data: opened });

    expect(stub.requests).toHaveLength(1);
    const [sent] = stub.requests;
    expect(sent).toMatchObject({ method: "POST", url: "/internal/rooms" });
    expect(openRoomRequestSchema.parse(JSON.parse(sent!.body))).toEqual(request);
    const timestamp = sent!.headers[INTERNAL_HEADERS.timestamp];
    expect(timestamp).toBe("1767225600");
    const nonce = sent!.headers[INTERNAL_HEADERS.nonce];
    expect(nonce).toMatch(INTERNAL_NONCE_HEX);
    expect(sent!.headers[INTERNAL_HEADERS.signature]).toBe(
      signInternalBody({
        timestamp: "1767225600",
        nonce: String(nonce),
        rawBody: sent!.body,
        secret,
      }),
    );
  });

  it("#518: two calls carry two different nonces", async () => {
    const client = createInternalApiClient({ baseUrl: stub.url, secret, now: () => 1_767_225_600 });
    await client.openRoom(request);
    await client.openRoom(request);
    const [a, b] = stub.requests.map((r) => r.headers[INTERNAL_HEADERS.nonce]);
    expect(a).toMatch(INTERNAL_NONCE_HEX);
    expect(b).toMatch(INTERNAL_NONCE_HEX);
    expect(a).not.toBe(b);
  });

  it.each([500, 401, 204])("a %i answer is race-server-unavailable", async (status) => {
    stub.reply(() => ({ status, body: { v: PROTOCOL_VERSION, error: "bad-signature" } }));
    const client = createInternalApiClient({ baseUrl: stub.url, secret });
    await expect(client.openRoom(request)).resolves.toEqual({
      ok: false,
      error: "race-server-unavailable",
    });
  });

  it("a 200 whose body is not an OpenRoomResponse is race-server-unavailable", async () => {
    stub.reply(() => ({ status: 200, body: { nope: true } }));
    const client = createInternalApiClient({ baseUrl: stub.url, secret });
    await expect(client.openRoom(request)).resolves.toMatchObject({ ok: false });
  });

  it("a refused connection is race-server-unavailable", async () => {
    const client = createInternalApiClient({ baseUrl: await unreachableUrl(), secret });
    await expect(client.openRoom(request)).resolves.toMatchObject({ ok: false });
  });

  it("a server that never answers is cut at the 2 s timeout", async () => {
    stub.reply(() => "hang");
    const client = createInternalApiClient({ baseUrl: stub.url, secret });
    const started = Date.now();
    await expect(client.openRoom(request)).resolves.toMatchObject({ ok: false });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(1_900);
    expect(elapsed).toBeLessThan(3_000);
  });
});

describe("internal API client: roomStatus (#806 C3)", () => {
  let stub: RaceServerStub;
  const lookup: RoomStatusRequest = { v: PROTOCOL_VERSION, lobbyIds: ["lob_1", "lob_2"] };
  const status = {
    v: PROTOCOL_VERSION,
    rooms: [{ lobbyId: "lob_1", phase: "waiting", typists: 2, bots: 1, seats: 30 }],
  };

  beforeAll(async () => {
    stub = await startRaceServerStub();
  });
  beforeEach(() => {
    stub.requests.length = 0;
    stub.reply(() => ({ status: 200, body: status }));
  });
  afterAll(() => stub.close());

  it("POSTs /internal/rooms/status once, signed over the raw body, and returns the parsed rooms", async () => {
    const client = createInternalApiClient({ baseUrl: stub.url, secret, now: () => 1_767_225_600 });
    await expect(client.roomStatus(lookup)).resolves.toEqual({ ok: true, data: status });
    expect(stub.requests).toHaveLength(1);
    const [sent] = stub.requests;
    expect(sent).toMatchObject({ method: "POST", url: "/internal/rooms/status" });
    expect(roomStatusRequestSchema.parse(JSON.parse(sent!.body))).toEqual(lookup);
    const nonce = String(sent!.headers[INTERNAL_HEADERS.nonce]);
    expect(nonce).toMatch(INTERNAL_NONCE_HEX);
    expect(sent!.headers[INTERNAL_HEADERS.signature]).toBe(
      signInternalBody({ timestamp: "1767225600", nonce, rawBody: sent!.body, secret }),
    );
  });

  it.each([500, 503, 401, 204])("a %i answer is race-server-unavailable", async (code) => {
    stub.reply(() => ({ status: code, body: { v: PROTOCOL_VERSION, error: "bad-signature" } }));
    const client = createInternalApiClient({ baseUrl: stub.url, secret });
    await expect(client.roomStatus(lookup)).resolves.toEqual({
      ok: false,
      error: "race-server-unavailable",
    });
  });

  it("a 200 whose body is not a RoomStatusResponse is race-server-unavailable", async () => {
    stub.reply(() => ({ status: 200, body: { v: PROTOCOL_VERSION, rooms: [{ lobbyId: "x" }] } }));
    const client = createInternalApiClient({ baseUrl: stub.url, secret });
    await expect(client.roomStatus(lookup)).resolves.toMatchObject({ ok: false });
  });

  it("a refused connection is race-server-unavailable", async () => {
    const client = createInternalApiClient({ baseUrl: await unreachableUrl(), secret });
    await expect(client.roomStatus(lookup)).resolves.toMatchObject({ ok: false });
  });

  it("a server that never answers is cut at the same timeout as openRoom", async () => {
    stub.reply(() => "hang");
    const client = createInternalApiClient({ baseUrl: stub.url, secret, timeoutMs: 300 });
    const started = Date.now();
    await expect(client.roomStatus(lookup)).resolves.toMatchObject({ ok: false });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(250);
    expect(elapsed).toBeLessThan(1_500);
  });
});

describe("internal API client: setRoomType (#815 C4)", () => {
  let stub: RaceServerStub;
  const typed: RoomTypeRequest = { v: PROTOCOL_VERSION, lobbyId: "lob_1", lobbyType: "public" };
  const filed = { v: PROTOCOL_VERSION, result: "ok" };

  beforeAll(async () => {
    stub = await startRaceServerStub();
  });
  beforeEach(() => {
    stub.requests.length = 0;
    stub.reply(() => ({ status: 200, body: filed }));
  });
  afterAll(() => stub.close());

  it("POSTs /internal/rooms/type once, signed over the raw body, and returns the parsed result", async () => {
    const client = createInternalApiClient({ baseUrl: stub.url, secret, now: () => 1_767_225_600 });
    await expect(client.setRoomType(typed)).resolves.toEqual({ ok: true, data: filed });
    expect(stub.requests).toHaveLength(1);
    const [sent] = stub.requests;
    expect(sent).toMatchObject({ method: "POST", url: "/internal/rooms/type" });
    expect(roomTypeRequestSchema.parse(JSON.parse(sent!.body))).toEqual(typed);
    const nonce = String(sent!.headers[INTERNAL_HEADERS.nonce]);
    expect(nonce).toMatch(INTERNAL_NONCE_HEX);
    expect(sent!.headers[INTERNAL_HEADERS.signature]).toBe(
      signInternalBody({ timestamp: "1767225600", nonce, rawBody: sent!.body, secret }),
    );
  });

  it.each(["no-room", "not-waiting"] as const)("a %s result is a parsed answer", async (result) => {
    stub.reply(() => ({ status: 200, body: { v: PROTOCOL_VERSION, result } }));
    const client = createInternalApiClient({ baseUrl: stub.url, secret });
    await expect(client.setRoomType(typed)).resolves.toEqual({
      ok: true,
      data: { v: PROTOCOL_VERSION, result },
    });
  });

  it.each([500, 503, 401, 426])("a %i answer is race-server-unavailable", async (code) => {
    stub.reply(() => ({ status: code, body: { v: PROTOCOL_VERSION, error: "bad-signature" } }));
    const client = createInternalApiClient({ baseUrl: stub.url, secret });
    await expect(client.setRoomType(typed)).resolves.toEqual({
      ok: false,
      error: "race-server-unavailable",
    });
  });

  it("a 200 whose body is not a RoomTypeResponse is race-server-unavailable", async () => {
    stub.reply(() => ({ status: 200, body: { v: PROTOCOL_VERSION, result: "maybe" } }));
    const client = createInternalApiClient({ baseUrl: stub.url, secret });
    await expect(client.setRoomType(typed)).resolves.toEqual({
      ok: false,
      error: "race-server-unavailable",
    });
  });

  it("a refused connection is race-server-unavailable", async () => {
    const client = createInternalApiClient({ baseUrl: await unreachableUrl(), secret });
    await expect(client.setRoomType(typed)).resolves.toMatchObject({ ok: false });
  });

  it("a server that never answers is cut at the same timeout as openRoom", async () => {
    stub.reply(() => "hang");
    const client = createInternalApiClient({ baseUrl: stub.url, secret, timeoutMs: 300 });
    const started = Date.now();
    await expect(client.setRoomType(typed)).resolves.toMatchObject({ ok: false });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(250);
    expect(elapsed).toBeLessThan(1_500);
  });
});

describe("internal API client: sharedRoom (#65 C5)", () => {
  let stub: RaceServerStub;
  const pair: SharedRoomRequest = { v: PROTOCOL_VERSION, userIds: ["usr_a", "usr_b"] };
  const shared = { v: PROTOCOL_VERSION, shared: true };

  beforeAll(async () => {
    stub = await startRaceServerStub();
  });
  beforeEach(() => {
    stub.requests.length = 0;
    stub.reply(() => ({ status: 200, body: shared }));
  });
  afterAll(() => stub.close());

  it("POSTs /internal/rooms/shared once, signed over the raw body, and returns the parsed answer", async () => {
    const client = createInternalApiClient({ baseUrl: stub.url, secret, now: () => 1_767_225_600 });
    await expect(client.sharedRoom(pair)).resolves.toEqual({ ok: true, data: shared });
    expect(stub.requests).toHaveLength(1);
    const [sent] = stub.requests;
    expect(sent).toMatchObject({ method: "POST", url: "/internal/rooms/shared" });
    expect(sharedRoomRequestSchema.parse(JSON.parse(sent!.body))).toEqual(pair);
    const nonce = String(sent!.headers[INTERNAL_HEADERS.nonce]);
    expect(nonce).toMatch(INTERNAL_NONCE_HEX);
    expect(sent!.headers[INTERNAL_HEADERS.signature]).toBe(
      signInternalBody({ timestamp: "1767225600", nonce, rawBody: sent!.body, secret }),
    );
  });

  it("a shared: false answer is a parsed answer", async () => {
    stub.reply(() => ({ status: 200, body: { v: PROTOCOL_VERSION, shared: false } }));
    const client = createInternalApiClient({ baseUrl: stub.url, secret });
    await expect(client.sharedRoom(pair)).resolves.toEqual({
      ok: true,
      data: { v: PROTOCOL_VERSION, shared: false },
    });
  });

  it.each([500, 503, 401, 426, 400])(
    "a %i answer is race-server-unavailable, never shared",
    async (code) => {
      stub.reply(() => ({ status: code, body: { v: PROTOCOL_VERSION, shared: true } }));
      const client = createInternalApiClient({ baseUrl: stub.url, secret });
      await expect(client.sharedRoom(pair)).resolves.toEqual({
        ok: false,
        error: "race-server-unavailable",
      });
    },
  );

  it.each([
    ["shared not a boolean", { v: PROTOCOL_VERSION, shared: "true" }],
    ["shared missing", { v: PROTOCOL_VERSION }],
    ["another version", { v: PROTOCOL_VERSION + 1, shared: true }],
    ["extra fields", { v: PROTOCOL_VERSION, shared: true, lobbyId: "lob_1" }],
    ["a bare string", "shared"],
  ])("a 200 with %s is race-server-unavailable, never shared", async (_, body) => {
    stub.reply(() => ({ status: 200, body }));
    const client = createInternalApiClient({ baseUrl: stub.url, secret });
    await expect(client.sharedRoom(pair)).resolves.toEqual({
      ok: false,
      error: "race-server-unavailable",
    });
  });

  it("a refused connection is race-server-unavailable", async () => {
    const client = createInternalApiClient({ baseUrl: await unreachableUrl(), secret });
    await expect(client.sharedRoom(pair)).resolves.toEqual({
      ok: false,
      error: "race-server-unavailable",
    });
  });

  it("a server that never answers is cut at the same timeout as openRoom", async () => {
    stub.reply(() => "hang");
    const client = createInternalApiClient({ baseUrl: stub.url, secret, timeoutMs: 300 });
    const started = Date.now();
    await expect(client.sharedRoom(pair)).resolves.toEqual({
      ok: false,
      error: "race-server-unavailable",
    });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(250);
    expect(elapsed).toBeLessThan(1_500);
  });
});

describe("internal API client: request ids (#1008 C2)", () => {
  let stub: RaceServerStub;
  const lookup: RoomStatusRequest = { v: PROTOCOL_VERSION, lobbyIds: ["lob_1"] };
  const status = { v: PROTOCOL_VERSION, rooms: [] };

  /** A logger whose lines land in `lines`, parsed. */
  function capture() {
    const lines: (Record<string, unknown> & { level: LogLevel })[] = [];
    const log = createLogger({
      service: () => "web",
      release: () => null,
      nodeEnv: () => "test",
      sink: (_level, line) => void lines.push(JSON.parse(line)),
    });
    return { log, lines };
  }

  beforeAll(async () => {
    stub = await startRaceServerStub();
  });
  beforeEach(() => {
    stub.requests.length = 0;
    stub.reply(() => ({ status: 200, body: status }));
  });
  afterAll(() => stub.close());

  it("without a request being handled, each call sends a fresh 32-hex id and logs it as requestId", async () => {
    const { log, lines } = capture();
    const client = createInternalApiClient({ baseUrl: stub.url, secret, log });
    await client.roomStatus(lookup);
    await client.roomStatus(lookup);
    const sent = stub.requests.map((r) => String(r.headers[INTERNAL_REQUEST_ID_HEADER]));
    expect(sent[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(sent[1]).toMatch(/^[0-9a-f]{32}$/);
    expect(sent[0]).not.toBe(sent[1]);
    expect(lines).toEqual([
      expect.objectContaining({
        level: "info",
        msg: "internal-api",
        path: "/internal/rooms/status",
        status: 200,
        outcome: "ok",
        requestId: sent[0],
      }),
      expect.objectContaining({ msg: "internal-api", requestId: sent[1] }),
    ]);
  });

  it("with the id of the web request being handled, every call sends and logs that id", async () => {
    const { log, lines } = capture();
    const requestId = "0123456789abcdef0123456789abcdef";
    const client = createInternalApiClient({ baseUrl: stub.url, secret, log, requestId });
    await client.roomStatus(lookup);
    await client.openRoom(request);
    expect(stub.requests.map((r) => r.headers[INTERNAL_REQUEST_ID_HEADER])).toEqual([
      requestId,
      requestId,
    ]);
    expect(lines.map((l) => l.requestId)).toEqual([requestId, requestId]);
  });

  it("a malformed id of the request being handled is replaced by a fresh one, never sent or logged", async () => {
    const { log, lines } = capture();
    const bad = 'bad id\n{"level":"error"}';
    const client = createInternalApiClient({ baseUrl: stub.url, secret, log, requestId: bad });
    await client.roomStatus(lookup);
    const sent = String(stub.requests[0]!.headers[INTERNAL_REQUEST_ID_HEADER]);
    expect(sent).toMatch(/^[0-9a-f]{32}$/);
    expect(lines[0]!.requestId).toBe(sent);
    expect(JSON.stringify(lines)).not.toContain("bad id");
  });

  it("a failed call is a warn line with the same id; the header stays outside the signature", async () => {
    const { log, lines } = capture();
    stub.reply(() => ({ status: 503, body: {} }));
    const client = createInternalApiClient({
      baseUrl: stub.url,
      secret,
      log,
      now: () => 1_767_225_600,
    });
    await expect(client.roomStatus(lookup)).resolves.toMatchObject({ ok: false });
    const [sent] = stub.requests;
    expect(lines).toEqual([
      expect.objectContaining({
        level: "warn",
        msg: "internal-api",
        path: "/internal/rooms/status",
        status: 503,
        outcome: "failed",
        requestId: sent!.headers[INTERNAL_REQUEST_ID_HEADER],
      }),
    ]);
    expect(sent!.headers[INTERNAL_HEADERS.signature]).toBe(
      signInternalBody({
        timestamp: "1767225600",
        nonce: String(sent!.headers[INTERNAL_HEADERS.nonce]),
        rawBody: sent!.body,
        secret,
      }),
    );
  });

  it("a refused connection logs status 0, outcome failed", async () => {
    const { log, lines } = capture();
    const client = createInternalApiClient({ baseUrl: await unreachableUrl(), secret, log });
    await client.roomStatus(lookup);
    expect(lines).toEqual([
      expect.objectContaining({
        level: "warn",
        status: 0,
        outcome: "failed",
        requestId: expect.stringMatching(/^[0-9a-f]{32}$/),
      }),
    ]);
  });
});
