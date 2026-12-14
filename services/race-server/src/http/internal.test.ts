import type { Redis } from "ioredis";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  INTERNAL_HEADERS,
  INTERNAL_HMAC_TEST_VECTOR as V,
  INTERNAL_MAX_SKEW_S,
  INTERNAL_NONCE_TTL_S,
  INTERNAL_REQUEST_ID_HEADER,
  PROTOCOL_VERSION,
  DEFAULT_RACE_SETTINGS,
  internalErrorSchema,
  openRoomResponseSchema,
  roomStatusResponseSchema,
  roomTypeResponseSchema,
  sharedRoomResponseSchema,
} from "@fifth-copy/protocol";
import { createHmac, randomBytes } from "node:crypto";
import { createRaceServer, type RaceServer } from "../app";
import { createFakeClock, createFakeScheduler } from "../clock";
import { desksKey, membersKey, nonceKey, roomKey } from "../rooms/keys";
import { ROOM_SEATS } from "../rooms/registry";
import { connectRedis, fixtureWebApi } from "../testing/harness";
import { internalRoutes, MAX_INTERNAL_BODY_BYTES } from "./internal";
import { logLine } from "../testing/logs";

// Over real HTTP and real Redis. The vector's lobby id (`lob_test`) and nonce are fixed, so their keys
// are deleted before and after each test; its secret is the vector's, not the worktree's. Every other
// request signs a fresh random nonce (#518).
let server: RaceServer | undefined;
async function resetVectorKeys() {
  const redis = await connectRedis(process.env.REDIS_URL);
  await redis.del(roomKey("lob_test"), membersKey("lob_test"), nonceKey(V.nonce));
  redis.disconnect();
}
beforeEach(resetVectorKeys);
afterEach(async () => {
  vi.restoreAllMocks();
  await server?.close();
  server = undefined;
  await resetVectorKeys();
});

async function start(skewS = 0, redisOverride?: (redis: Redis) => Redis) {
  // A test may restart the server on another clock; the Redis state stays.
  await server?.close();
  let redis = await connectRedis(process.env.REDIS_URL);
  if (redisOverride) redis = redisOverride(redis);
  const clock = createFakeClock((Number(V.timestamp) + skewS) * 1000);
  server = createRaceServer({
    env: { RACE_TOKEN_SECRET: V.secret, WEB_ORIGIN: "http://localhost:3000", RACE_FAST_CLOCK: "0" },
    redis,
    clock,
    scheduler: createFakeScheduler(clock),
    webApi: fixtureWebApi(clock).api,
    // The shared test db's `rooms` index lists other test files' live rooms (#204).
    recovery: false,
  });
  return `http://127.0.0.1:${await server.listen(0, "127.0.0.1")}`;
}

const freshNonce = () => randomBytes(16).toString("hex");

function sign(body: string, nonce: string, timestamp: string = V.timestamp) {
  return createHmac("sha256", V.secret).update(`${timestamp}.${nonce}.${body}`).digest("hex");
}

/** The vector request by default; `nonce: null` leaves the nonce header out. */
function post(
  base: string,
  {
    body = V.body as string,
    timestamp = V.timestamp as string,
    nonce = V.nonce as string | null,
    signature = V.signature as string,
    path = "/internal/rooms",
    requestId = undefined as string | undefined,
  } = {},
) {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [INTERNAL_HEADERS.timestamp]: timestamp,
      ...(nonce === null ? {} : { [INTERNAL_HEADERS.nonce]: nonce }),
      [INTERNAL_HEADERS.signature]: signature,
      ...(requestId === undefined ? {} : { [INTERNAL_REQUEST_ID_HEADER]: requestId }),
    },
    body,
  });
}

/** `body` signed with a fresh nonce at the vector timestamp. */
function postSigned(base: string, body: string, path?: string, requestId?: string) {
  const nonce = freshNonce();
  return post(base, { body, nonce, signature: sign(body, nonce), path, requestId });
}

async function expectError(res: Response, status: number, error: string) {
  expect(res.status).toBe(status);
  const json = internalErrorSchema.parse(await res.json());
  expect(json).toEqual({ v: PROTOCOL_VERSION, error });
}

describe("POST /internal/rooms (C3)", () => {
  it("opens the room with the test vector; the same body with a fresh nonce answers created: false", async () => {
    const base = await start();
    const first = await post(base);
    expect(first.status).toBe(200);
    expect(openRoomResponseSchema.parse(await first.json())).toEqual({
      v: PROTOCOL_VERSION,
      roomId: "lob_test",
      phase: "waiting",
      created: true,
    });
    const again = await postSigned(base, V.body);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ created: false });
    expect(await server!.registry.members("lob_test")).toEqual([]);
    expect(await (await fetch(`${base}/health`)).json()).toMatchObject({ rooms: 1 });
  });

  it("#518 C2: answers 401 replay for the identical request inside the skew window", async () => {
    const base = await start();
    expect((await post(base)).status).toBe(200);
    await expectError(await post(base), 401, "replay");
    // Still a replay at the far edge of the window, 300 s later.
    const later = await start(INTERNAL_MAX_SKEW_S);
    await expectError(await post(later), 401, "replay");
  });

  it("#518 C2: keeps the nonce key with a TTL >= INTERNAL_MAX_SKEW_S", async () => {
    const base = await start();
    expect((await post(base)).status).toBe(200);
    const redis = await connectRedis(process.env.REDIS_URL);
    const ttl = await redis.ttl(nonceKey(V.nonce));
    redis.disconnect();
    expect(ttl).toBeGreaterThanOrEqual(INTERNAL_MAX_SKEW_S);
    expect(ttl).toBeLessThanOrEqual(INTERNAL_NONCE_TTL_S);
  });

  it("#518 C3: answers 401 bad-signature for a missing or malformed nonce, opening nothing", async () => {
    const base = await start();
    await expectError(await post(base, { nonce: null }), 401, "bad-signature");
    for (const nonce of ["", V.nonce.toUpperCase(), V.nonce.slice(1), `${V.nonce}0`]) {
      await expectError(
        await post(base, { nonce, signature: sign(V.body, nonce) }),
        401,
        "bad-signature",
      );
    }
    expect(await server!.registry.members("lob_test")).toBeNull();
  });

  it("#518: a request that fails the signature does not consume its nonce", async () => {
    const base = await start();
    await expectError(await post(base, { signature: "0".repeat(64) }), 401, "bad-signature");
    const stale = await start(INTERNAL_MAX_SKEW_S + 1);
    await expectError(await post(stale), 401, "stale-timestamp");
    const redis = await connectRedis(process.env.REDIS_URL);
    expect(await redis.exists(nonceKey(V.nonce))).toBe(0);
    redis.disconnect();
    const ok = await start();
    expect((await post(ok)).status).toBe(200);
  });

  it("#518: fails closed with a 500 when Redis cannot record the nonce", async () => {
    const base = await start(0, (redis) => {
      const set = redis.set.bind(redis);
      vi.spyOn(redis, "set").mockImplementation(((...args: Parameters<typeof set>) =>
        String(args[0]).startsWith("internal:nonce:")
          ? Promise.reject(new Error("redis down"))
          : set(...args)) as typeof redis.set);
      return redis;
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const res = await post(base);
    expect(res.status).toBe(500);
    expect(await server!.registry.members("lob_test")).toBeNull();
  });

  it("answers 401 bad-signature for a wrong signature or a body changed after signing", async () => {
    const base = await start();
    await expectError(await post(base, { signature: "0".repeat(64) }), 401, "bad-signature");
    await expectError(
      await post(base, { body: V.body.replace("usr_test", "usr_evil") }),
      401,
      "bad-signature",
    );
    expect(await server!.registry.members("lob_test")).toBeNull();
  });

  it("answers 401 stale-timestamp for a timestamp 301 s old", async () => {
    const base = await start(301);
    await expectError(await post(base), 401, "stale-timestamp");
  });

  it("answers 400 bad-body for an unparseable or invalid body with a valid signature", async () => {
    const base = await start();
    for (const body of [
      "{not json",
      "null",
      "[]",
      JSON.stringify({ v: PROTOCOL_VERSION, lobbyId: "x" }),
    ]) {
      await expectError(await postSigned(base, body), 400, "bad-body");
    }
  });

  it("answers 400 bad-body for a body without settings or with invalid settings, opening nothing (#568)", async () => {
    const base = await start();
    const { settings, ...rest } = JSON.parse(V.body) as Record<string, unknown>;
    for (const body of [
      JSON.stringify(rest),
      JSON.stringify({ ...rest, settings: { ...(settings as object), wordCount: 5 } }),
    ]) {
      await expectError(await postSigned(base, body), 400, "bad-body");
    }
    expect(await server!.registry.members("lob_test")).toBeNull();
  });

  it("answers 400 bad-body for an oversized body, before hashing it", async () => {
    const base = await start();
    const body = "x".repeat(MAX_INTERNAL_BODY_BYTES + 1);
    await expectError(await postSigned(base, body), 400, "bad-body");
  });

  it("answers 426 version for another protocol version", async () => {
    const base = await start();
    const body = V.body.replace(`"v":${PROTOCOL_VERSION}`, '"v":1');
    await expectError(await postSigned(base, body), 426, "version");
  });

  it("checks the signature before parsing: garbage with a bad signature is 401, not 400", async () => {
    const base = await start();
    await expectError(
      await post(base, { body: "{not json", signature: "0".repeat(64) }),
      401,
      "bad-signature",
    );
  });

  it("keeps 404 for unknown paths and methods", async () => {
    const base = await start();
    expect((await fetch(`${base}/internal/rooms`)).status).toBe(404);
    expect((await fetch(`${base}/internal/nope`, { method: "POST" })).status).toBe(404);
  });
});

describe("internal route logs (C4)", () => {
  it("never print the secret, the signature or the body", async () => {
    const lines: string[] = [];
    for (const level of ["log", "info", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation(
        (...args: unknown[]) => void lines.push(args.map(String).join(" ")),
      );
    }
    const base = await start();
    await post(base);
    await post(base, { signature: "0".repeat(64) });
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line).not.toContain(V.secret);
      expect(line).not.toContain(V.signature);
      expect(line).not.toContain("usr_test");
    }
  });
});

/** A race server's own request id (#1008): 16 random bytes, lowercase hex. */
const FRESH = expect.stringMatching(/^[0-9a-f]{32}$/);

describe("request ids on internal calls (#1008 C4, C6)", () => {
  function captureInternal() {
    const lines: Record<string, unknown>[] = [];
    for (const level of ["log", "debug", "info", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
        lines.push(JSON.parse(args.map(String).join(" ")) as Record<string, unknown>);
      });
    }
    return () => lines.filter((l) => l.msg === "internal");
  }

  it("C6: one room creation by the web: the internal line repeats the web's id", async () => {
    const base = await start();
    const internal = captureInternal();
    // What the web's client sends (`src/server/internal-api/client.ts`): a fresh 32-hex id.
    const webId = randomBytes(16).toString("hex");
    const res = await post(base, { requestId: webId });
    expect(res.status).toBe(200);
    expect(openRoomResponseSchema.parse(await res.json()).created).toBe(true);
    expect(internal()).toEqual([
      logLine("info", "internal", {
        path: "/internal/rooms",
        status: 200,
        outcome: "ok",
        requestId: webId,
      }),
    ]);
  });

  it.each([
    ["missing", undefined],
    ["too short", "abc"],
    ["too long", "a".repeat(65)],
    ["a log-line injection", 'abcdefgh","level":"error'],
    ["a dot", "abcd.efgh"],
  ])(
    "C4: a %s header serves the call as before; the line has a fresh id, never the value",
    async (_, id) => {
      const base = await start();
      const internal = captureInternal();
      const res = await post(base, { requestId: id });
      expect(res.status).toBe(200);
      expect(internal()).toEqual([
        logLine("info", "internal", {
          path: "/internal/rooms",
          status: 200,
          outcome: "ok",
          requestId: FRESH,
        }),
      ]);
      if (id) expect(internal()[0]!.requestId).not.toBe(id);
    },
  );

  it("C4: a call refused by the signature, nonce or version checks logs a fresh id, never the received one", async () => {
    const base = await start();
    const internal = captureInternal();
    const id = "refused_call-0001";
    await expectError(
      await post(base, { signature: "0".repeat(64), requestId: id }),
      401,
      "bad-signature",
    );
    await expectError(await post(base, { timestamp: "1", requestId: id }), 401, "stale-timestamp");
    expect((await post(base, { requestId: id })).status).toBe(200);
    await expectError(await post(base, { requestId: id }), 401, "replay");
    await expectError(
      await postSigned(base, JSON.stringify({ v: PROTOCOL_VERSION - 1 }), undefined, id),
      426,
      "version",
    );
    const lines = internal();
    expect(lines.map((l) => l.outcome)).toEqual([
      "bad-signature",
      "stale-timestamp",
      "ok",
      "replay",
      "version",
    ]);
    expect(lines.map((l) => l.requestId)).toEqual([FRESH, FRESH, id, FRESH, FRESH]);
  });

  it("C4: a verified call refused by its route's schema keeps the received id", async () => {
    const base = await start();
    const internal = captureInternal();
    await expectError(
      await postSigned(
        base,
        JSON.stringify({ v: PROTOCOL_VERSION }),
        undefined,
        "schema-refused-01",
      ),
      400,
      "bad-body",
    );
    expect(internal()).toEqual([
      logLine("warn", "internal", {
        path: "/internal/rooms",
        status: 400,
        outcome: "bad-body",
        requestId: "schema-refused-01",
      }),
    ]);
  });

  it("C4: the id is not signed: the vector's signature verifies with or without it", async () => {
    const base = await start();
    captureInternal();
    expect((await post(base, { requestId: "any-id-at-all" })).status).toBe(200);
    await resetVectorKeys();
    expect((await post(base)).status).toBe(200);
  });
});

describe("POST /internal/rooms/status (#806 C2)", () => {
  const STATUS = "/internal/rooms/status";
  // Ids unique per run: the shared test db holds other files' rooms.
  const run = randomBytes(4).toString("hex");
  const ids = { waiting: `lob_s_${run}_w`, running: `lob_s_${run}_r`, gone: `lob_s_${run}_g` };
  const statusBody = (lobbyIds: string[]) => JSON.stringify({ v: PROTOCOL_VERSION, lobbyIds });

  afterEach(async () => {
    const redis = await connectRedis(process.env.REDIS_URL);
    await redis.del(
      ...Object.values(ids).flatMap((id) => [roomKey(id), membersKey(id), desksKey(id)]),
    );
    await redis.srem("rooms", ...Object.values(ids));
    redis.disconnect();
  });

  async function seed() {
    const registry = server!.registry;
    const open = (lobbyId: string, bots: number) =>
      registry.open({
        lobbyId,
        code: "KGB-4821",
        hostUserId: "usr_host",
        settings: {
          ...DEFAULT_RACE_SETTINGS,
          bots: Array.from({ length: bots }, () => ({ level: "clerk" as const })),
        },
      });
    await open(ids.waiting, 2);
    await registry.join(ids.waiting, { userId: "usr_host", name: "Ada" });
    await registry.join(ids.waiting, { userId: "usr_b", name: "Grace" });
    await registry.join(ids.waiting, { userId: "usr_c", name: "Linus" });
    await open(ids.running, 0);
    await registry.join(ids.running, { userId: "usr_d", name: "Ken" });
    await registry.withRoom(ids.running, () => registry.setPhase(ids.running, "running"));
  }

  it("answers phase, human and bot desks and ROOM_SEATS per room found; an id without a room is left out", async () => {
    const base = await start();
    await seed();
    const res = await postSigned(base, statusBody([ids.waiting, ids.gone, ids.running]), STATUS);
    expect(res.status).toBe(200);
    const json = roomStatusResponseSchema.parse(await res.clone().json());
    expect(json).toEqual({
      v: PROTOCOL_VERSION,
      rooms: [
        { lobbyId: ids.waiting, phase: "waiting", typists: 3, bots: 2, seats: ROOM_SEATS },
        { lobbyId: ids.running, phase: "running", typists: 1, bots: 0, seats: ROOM_SEATS },
      ],
    });
    // Exactly these fields on the wire: no names, user ids or settings.
    const raw = JSON.stringify(await res.json());
    for (const leak of ["Ada", "Grace", "usr_", "settings", "KGB-4821", "clerk"])
      expect(raw).not.toContain(leak);
  });

  it("a lookup reads only: it opens no room and joins no one", async () => {
    const base = await start();
    const res = await postSigned(base, statusBody([ids.gone]), STATUS);
    expect(roomStatusResponseSchema.parse(await res.json()).rooms).toEqual([]);
    expect(await server!.registry.room(ids.gone)).toBeNull();
  });

  it("sits behind the same signature, nonce, timestamp and version checks", async () => {
    const base = await start();
    await seed();
    const body = statusBody([ids.waiting]);
    const nonce = freshNonce();
    // Unsigned or wrongly signed: 401, nothing listed.
    await expectError(
      await post(base, { path: STATUS, body, nonce, signature: "0".repeat(64) }),
      401,
      "bad-signature",
    );
    await expectError(
      await post(base, { path: STATUS, body, nonce: null, signature: sign(body, nonce) }),
      401,
      "bad-signature",
    );
    // A body changed after signing.
    await expectError(
      await post(base, {
        path: STATUS,
        body: statusBody([ids.running]),
        nonce,
        signature: sign(body, nonce),
      }),
      401,
      "bad-signature",
    );
    // Stale timestamp.
    const old = String(Number(V.timestamp) - INTERNAL_MAX_SKEW_S - 1);
    const n2 = freshNonce();
    await expectError(
      await post(base, {
        path: STATUS,
        body,
        nonce: n2,
        timestamp: old,
        signature: sign(body, n2, old),
      }),
      401,
      "stale-timestamp",
    );
    // Replay.
    const n3 = freshNonce();
    const signed = { path: STATUS, body, nonce: n3, signature: sign(body, n3) };
    expect((await post(base, signed)).status).toBe(200);
    await expectError(await post(base, signed), 401, "replay");
    // Version and schema.
    await expectError(
      await postSigned(base, JSON.stringify({ v: 1, lobbyIds: [ids.waiting] }), STATUS),
      426,
      "version",
    );
    for (const lobbyIds of [[], Array.from({ length: 51 }, (_, i) => `lob_${i}`), [""]])
      await expectError(await postSigned(base, statusBody(lobbyIds), STATUS), 400, "bad-body");
    // GET is not routed.
    expect((await fetch(`${base}${STATUS}`)).status).toBe(404);
  });
});

describe("POST /internal/rooms/type (#815 C2)", () => {
  const TYPE = "/internal/rooms/type";
  const run = randomBytes(4).toString("hex");
  const ids = { waiting: `lob_t_${run}_w`, running: `lob_t_${run}_r`, gone: `lob_t_${run}_g` };
  const typeBody = (lobbyId: string, lobbyType: string) =>
    JSON.stringify({ v: PROTOCOL_VERSION, lobbyId, lobbyType });
  const opened = { ...DEFAULT_RACE_SETTINGS, timerS: 120, bots: [{ level: "clerk" as const }] };

  afterEach(async () => {
    const redis = await connectRedis(process.env.REDIS_URL);
    await redis.del(
      ...Object.values(ids).flatMap((id) => [roomKey(id), membersKey(id), desksKey(id)]),
    );
    await redis.srem("rooms", ...Object.values(ids));
    redis.disconnect();
  });

  async function seed() {
    const registry = server!.registry;
    for (const lobbyId of [ids.waiting, ids.running]) {
      await registry.open({ lobbyId, code: "KGB-4821", hostUserId: "usr_host", settings: opened });
      await registry.join(lobbyId, { userId: "usr_host", name: "Ada" });
    }
    await registry.withRoom(ids.running, () => registry.setPhase(ids.running, "running"));
  }

  async function answer(res: Response) {
    expect(res.status).toBe(200);
    return roomTypeResponseSchema.parse(await res.json()).result;
  }

  it("a waiting room takes the type and answers ok; every other setting and seat stays", async () => {
    const base = await start();
    await seed();
    const seats = await server!.registry.members(ids.waiting);
    const res = await postSigned(base, typeBody(ids.waiting, "public"), TYPE);
    const raw = await res.clone().text();
    expect(await answer(res)).toBe("ok");
    expect(await server!.registry.settings(ids.waiting)).toEqual({
      ...opened,
      lobbyType: "public",
    });
    expect(await server!.registry.members(ids.waiting)).toEqual(seats);
    // A result only: never a name, a user id or the settings.
    expect(JSON.parse(raw)).toEqual({ v: PROTOCOL_VERSION, result: "ok" });
    for (const leak of ["Ada", "usr_", "settings", "KGB-4821"]) expect(raw).not.toContain(leak);
    // Filed back: ok again.
    expect(await answer(await postSigned(base, typeBody(ids.waiting, "private"), TYPE))).toBe("ok");
    expect(await server!.registry.settings(ids.waiting)).toEqual(opened);
  });

  it("a running room answers not-waiting, an unknown one no-room; neither changes anything", async () => {
    const base = await start();
    await seed();
    expect(await answer(await postSigned(base, typeBody(ids.running, "public"), TYPE))).toBe(
      "not-waiting",
    );
    expect(await server!.registry.settings(ids.running)).toEqual(opened);
    expect(await answer(await postSigned(base, typeBody(ids.gone, "public"), TYPE))).toBe(
      "no-room",
    );
    expect(await server!.registry.room(ids.gone)).toBeNull();
  });

  it("sits behind the same signature, nonce, timestamp and version checks", async () => {
    const base = await start();
    await seed();
    const body = typeBody(ids.waiting, "public");
    const nonce = freshNonce();
    await expectError(
      await post(base, { path: TYPE, body, nonce, signature: "0".repeat(64) }),
      401,
      "bad-signature",
    );
    await expectError(
      await post(base, { path: TYPE, body, nonce: null, signature: sign(body, nonce) }),
      401,
      "bad-signature",
    );
    await expectError(
      await post(base, {
        path: TYPE,
        body: typeBody(ids.waiting, "private"),
        nonce,
        signature: sign(body, nonce),
      }),
      401,
      "bad-signature",
    );
    const old = String(Number(V.timestamp) - INTERNAL_MAX_SKEW_S - 1);
    const n2 = freshNonce();
    await expectError(
      await post(base, {
        path: TYPE,
        body,
        nonce: n2,
        timestamp: old,
        signature: sign(body, n2, old),
      }),
      401,
      "stale-timestamp",
    );
    // Nothing above was filed.
    expect((await server!.registry.settings(ids.waiting))?.lobbyType).toBe("private");
    const n3 = freshNonce();
    const signed = { path: TYPE, body, nonce: n3, signature: sign(body, n3) };
    expect(await answer(await post(base, signed))).toBe("ok");
    await expectError(await post(base, signed), 401, "replay");
    await expectError(
      await postSigned(
        base,
        JSON.stringify({ v: 1, lobbyId: ids.waiting, lobbyType: "public" }),
        TYPE,
      ),
      426,
      "version",
    );
    for (const bad of [
      typeBody(ids.waiting, "secret"),
      typeBody("", "public"),
      JSON.stringify({ v: PROTOCOL_VERSION, lobbyId: ids.waiting }),
    ])
      await expectError(await postSigned(base, bad, TYPE), 400, "bad-body");
    expect((await fetch(`${base}${TYPE}`)).status).toBe(404);
  });
});

describe("POST /internal/rooms/shared (#65 C2, C4)", () => {
  const SHARED = "/internal/rooms/shared";
  const run = randomBytes(4).toString("hex");
  const ids = { first: `lob_sh_${run}_1`, second: `lob_sh_${run}_2` };
  // User ids unique per run: the shared test db holds other files' members.
  const u = { a: `usr_sh_${run}_a`, b: `usr_sh_${run}_b`, c: `usr_sh_${run}_c` };
  const sharedBody = (userIds: unknown) => JSON.stringify({ v: PROTOCOL_VERSION, userIds });

  afterEach(async () => {
    const redis = await connectRedis(process.env.REDIS_URL);
    await redis.del(
      ...Object.values(ids).flatMap((id) => [roomKey(id), membersKey(id), desksKey(id)]),
    );
    await redis.srem("rooms", ...Object.values(ids));
    redis.disconnect();
  });

  /** `first` holds a and b (a host) with a bot, `second` holds c. */
  async function seed() {
    const registry = server!.registry;
    await registry.open({
      lobbyId: ids.first,
      code: "KGB-4821",
      hostUserId: u.a,
      settings: { ...DEFAULT_RACE_SETTINGS, bots: [{ level: "clerk" as const }] },
    });
    await registry.join(ids.first, { userId: u.a, name: "Ada" });
    await registry.join(ids.first, { userId: u.b, name: "Grace" });
    await registry.open({
      lobbyId: ids.second,
      code: "KGB-4822",
      hostUserId: u.c,
      settings: DEFAULT_RACE_SETTINGS,
    });
    await registry.join(ids.second, { userId: u.c, name: "Linus" });
  }

  async function answer(res: Response) {
    expect(res.status).toBe(200);
    const raw = await res.text();
    // The boolean alone: exactly `v` and `shared` on the wire.
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(["shared", "v"]);
    for (const leak of [...Object.values(ids), ...Object.values(u), "KGB-", "Ada", "Grace"])
      expect(raw).not.toContain(leak);
    return sharedRoomResponseSchema.parse(JSON.parse(raw)).shared;
  }

  it("answers shared: true for two members of one room, false otherwise; never a lobby id or a name", async () => {
    const base = await start();
    await seed();
    expect(await answer(await postSigned(base, sharedBody([u.a, u.b]), SHARED))).toBe(true);
    expect(await answer(await postSigned(base, sharedBody([u.b, u.a]), SHARED))).toBe(true);
    // Two rooms, one each.
    expect(await answer(await postSigned(base, sharedBody([u.a, u.c]), SHARED))).toBe(false);
    // An unknown user, and two unknown users (no room at all).
    const nobody = `usr_sh_${run}_x`;
    expect(await answer(await postSigned(base, sharedBody([u.a, nobody]), SHARED))).toBe(false);
    expect(await answer(await postSigned(base, sharedBody([nobody, `${nobody}y`]), SHARED))).toBe(
      false,
    );
    // A seated bot is never a member.
    expect(await answer(await postSigned(base, sharedBody(["bot:3", u.a]), SHARED))).toBe(false);
    // A member who left no longer counts.
    await server!.registry.leave(ids.first, u.b);
    expect(await answer(await postSigned(base, sharedBody([u.a, u.b]), SHARED))).toBe(false);
  });

  it("is read only: past the nonce claim it sends only SMEMBERS and HEXISTS", async () => {
    const sent: string[][] = [];
    const base = await start(0, (redis) => {
      const original = redis.sendCommand.bind(redis);
      vi.spyOn(redis, "sendCommand").mockImplementation((command, ...rest) => {
        sent.push([command.name.toLowerCase(), ...command.args.map(String)]);
        return original(command, ...(rest as []));
      });
      return redis;
    });
    await seed();
    sent.length = 0;
    expect(await answer(await postSigned(base, sharedBody([u.a, u.b]), SHARED))).toBe(true);
    const [claim, ...rest] = sent;
    expect(claim?.[0]).toBe("set");
    expect(claim?.[1]).toMatch(/^internal:nonce:[0-9a-f]{32}$/);
    expect(rest.length).toBeGreaterThan(0);
    for (const [name] of rest) expect(["smembers", "hexists"]).toContain(name);
    expect(await server!.registry.members(ids.first)).toHaveLength(3);
  });

  it("answers while draining and broadcasts nothing", async () => {
    await start();
    await seed();
    const onLobbyType = vi.fn();
    const route = internalRoutes({
      registry: server!.registry,
      draining: () => true,
      onLobbyType,
    }).find((r) => r.path === SHARED);
    expect(route?.method).toBe("POST");
    expect(await route!.handle({ v: PROTOCOL_VERSION, userIds: [u.a, u.b] })).toEqual({
      status: 200,
      body: { v: PROTOCOL_VERSION, shared: true },
    });
    expect(onLobbyType).not.toHaveBeenCalled();
  });

  it("logs path, status and outcome only: no user id, lobby id or code", async () => {
    const base = await start();
    await seed();
    const lines: string[] = [];
    for (const level of ["log", "info", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation(
        (...args: unknown[]) => void lines.push(args.map(String).join(" ")),
      );
    }
    await answer(await postSigned(base, sharedBody([u.a, u.b]), SHARED));
    await postSigned(base, sharedBody([u.a, u.a]), SHARED);
    // A refused call (4xx) is a warn (#1007 C3): an invalid payload.
    expect(lines.map((line) => JSON.parse(line))).toEqual([
      logLine("info", "internal", { path: SHARED, status: 200, outcome: "ok", requestId: FRESH }),
      logLine("warn", "internal", {
        path: SHARED,
        status: 400,
        outcome: "bad-body",
        requestId: FRESH,
      }),
    ]);
  });

  it("sits behind the same signature, nonce, timestamp and version checks", async () => {
    const base = await start();
    await seed();
    const body = sharedBody([u.a, u.b]);
    const nonce = freshNonce();
    await expectError(
      await post(base, { path: SHARED, body, nonce, signature: "0".repeat(64) }),
      401,
      "bad-signature",
    );
    await expectError(
      await post(base, { path: SHARED, body, nonce: null, signature: sign(body, nonce) }),
      401,
      "bad-signature",
    );
    await expectError(
      await post(base, {
        path: SHARED,
        body: sharedBody([u.a, u.c]),
        nonce,
        signature: sign(body, nonce),
      }),
      401,
      "bad-signature",
    );
    const old = String(Number(V.timestamp) - INTERNAL_MAX_SKEW_S - 1);
    const n2 = freshNonce();
    await expectError(
      await post(base, {
        path: SHARED,
        body,
        nonce: n2,
        timestamp: old,
        signature: sign(body, n2, old),
      }),
      401,
      "stale-timestamp",
    );
    const n3 = freshNonce();
    const signed = { path: SHARED, body, nonce: n3, signature: sign(body, n3) };
    expect(await answer(await post(base, signed))).toBe(true);
    await expectError(await post(base, signed), 401, "replay");
    await expectError(
      await postSigned(base, JSON.stringify({ v: 1, userIds: [u.a, u.b] }), SHARED),
      426,
      "version",
    );
    for (const bad of [
      sharedBody([u.a]),
      sharedBody([u.a, u.b, u.c]),
      sharedBody([u.a, u.a]),
      sharedBody([u.a, ""]),
      JSON.stringify({ v: PROTOCOL_VERSION }),
    ])
      await expectError(await postSigned(base, bad, SHARED), 400, "bad-body");
    expect((await fetch(`${base}${SHARED}`)).status).toBe(404);
  });
});
