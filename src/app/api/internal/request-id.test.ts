import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_RACE_SETTINGS,
  INTERNAL_REQUEST_ID_HEADER,
  PROTOCOL_VERSION,
  type InternalRaceResult,
} from "@fifth-copy/protocol";
import { internalHeaders } from "@/server/internal-api/sign";

// #1008 C4: each race server -> web internal route logs its `internal` line with the received
// request id when it matches `^[A-Za-z0-9_-]{8,64}$`; a missing or malformed header changes nothing
// in how the call is served, and the line then carries a fresh id of the web's own, never the value.
// The features behind the routes are stubbed: this file is about the log line, not the writes.
const SECRET = "internal-request-id-test-secret-0123456789";
vi.mock("@/env", () => ({ env: { NODE_ENV: "test", RACE_TOKEN_SECRET: SECRET } }));
vi.mock("@/server/internal-api/nonces", () => ({
  webNonceStore: () => ({ claim: async () => "claimed" }),
}));
vi.mock("@/features/results", () => ({
  MAX_RESULTS_BODY_BYTES: 4 * 1024 * 1024,
  startRace: async (request: { raceId: string }) => ({
    ok: true,
    response: { v: 22, raceId: request.raceId },
  }),
  persistRaceResults: async (request: { raceId: string }) => ({
    ok: true,
    response: { v: 22, raceId: request.raceId, persisted: [1] },
  }),
}));
vi.mock("@/features/stats/server", () => ({
  awardAchievements: async () => undefined,
  recordPersonalBests: async () => undefined,
}));
const lobby = vi.hoisted(() => ({ fail: false }));
vi.mock("@/features/lobby/server", () => ({
  closeLobby: async () => {
    if (lobby.fail) throw new Error("db down");
    return { ok: true, changed: true };
  },
  setLobbyHost: async () => ({ ok: true, changed: true }),
}));

const races = await import("./races/route");
const results = await import("./races/[id]/results/route");
const close = await import("./lobbies/[id]/close/route");
const host = await import("./lobbies/[id]/host/route");

const RACE_ID = randomUUID();
const result: InternalRaceResult = {
  desk: 1,
  userId: "usr_1",
  name: "Ada",
  isBot: false,
  place: 1,
  status: "finished",
  wpm: 40,
  rawWpm: 42,
  cleanWpm: 40,
  adjustedWpm: 40,
  accuracy: 1,
  progress: 1,
  correct: 10,
  errors: 0,
  total: 10,
  durationMs: 10_000,
  finishedAtMs: 10_000,
  bonusesSent: 0,
  bonusesReceived: 0,
  bonusLog: [],
  overlay: null,
  flags: [],
  engineVersion: "1",
  trace: { encoding: "gzip+base64", data: Buffer.from("[]").toString("base64"), count: 0 },
};

type Route = {
  name: string;
  path: string;
  call: (request: Request) => Promise<Response>;
  url: string;
  body: unknown;
};
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const routes: Route[] = [
  {
    name: "races",
    path: "/api/internal/races",
    url: "/api/internal/races",
    call: (r) => races.POST(r),
    body: {
      v: PROTOCOL_VERSION,
      raceId: RACE_ID,
      lobbyId: "lob_1",
      hostUserId: "usr_1",
      settings: DEFAULT_RACE_SETTINGS,
      desks: [{ desk: 1, userId: "usr_1", name: "Ada", isBot: false }],
    },
  },
  {
    name: "results",
    path: "/api/internal/races/:id/results",
    url: `/api/internal/races/${RACE_ID}/results`,
    call: (r) => results.POST(r, params(RACE_ID)),
    body: {
      v: PROTOCOL_VERSION,
      raceId: RACE_ID,
      endedAt: 1_767_225_600_000,
      reason: "all-finished",
      lobbySize: 1,
      results: [result],
    },
  },
  {
    name: "close",
    path: "/api/internal/lobbies/:id/close",
    url: "/api/internal/lobbies/lob_1/close",
    call: (r) => close.POST(r, params("lob_1")),
    body: { v: PROTOCOL_VERSION, lobbyId: "lob_1", closedAt: 1_767_225_600_000 },
  },
  {
    name: "host",
    path: "/api/internal/lobbies/:id/host",
    url: "/api/internal/lobbies/lob_1/host",
    call: (r) => host.POST(r, params("lob_1")),
    body: { v: PROTOCOL_VERSION, lobbyId: "lob_1", hostUserId: "usr_2" },
  },
];

let lines: Record<string, unknown>[];
// Refusal lines are throttled per outcome per second; each test starts in a later second.
let clock = Date.parse("2027-01-01T00:00:00Z");
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  clock += 10_000;
  vi.setSystemTime(clock);
  lobby.fail = false;
  lines = [];
  for (const method of ["log", "debug", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(JSON.parse(args.map(String).join(" ")) as Record<string, unknown>);
    });
  }
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function signedRequest(route: Route, requestId?: string, body: unknown = route.body) {
  const rawBody = JSON.stringify(body);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...internalHeaders({ rawBody, secret: SECRET, now: Math.floor(Date.now() / 1000) }),
  };
  if (requestId !== undefined) headers[INTERNAL_REQUEST_ID_HEADER] = requestId;
  return new Request(`http://web.test${route.url}`, { method: "POST", headers, body: rawBody });
}

const FRESH = /^[0-9a-f]{32}$/;
const internalLines = () => lines.filter((l) => l.msg === "internal");

describe.each(routes)("POST $path (#1008 C4)", (route) => {
  it("serves the call and logs its line with the received well-formed id", async () => {
    const id = "6f1c2a4e8b9d4c3e9f0a1b2c3d4e5f60";
    const res = await route.call(signedRequest(route, id));
    expect(res.status).toBe(200);
    expect(internalLines()).toEqual([
      {
        level: "info",
        time: expect.any(String),
        msg: "internal",
        service: "web",
        release: null,
        requestId: id,
        path: route.path,
        status: 200,
        outcome: "ok",
      },
    ]);
  });

  it.each([
    ["missing", undefined],
    ["too short", "abc"],
    ["too long", "a".repeat(65)],
    ["a log-line injection", 'abcdefgh","level":"error'],
    ["a space", "abcd efgh"],
  ])(
    "a %s header serves the call as before and logs a fresh id, never the value",
    async (_, id) => {
      const res = await route.call(signedRequest(route, id));
      expect(res.status).toBe(200);
      const [line] = internalLines();
      expect(internalLines()).toHaveLength(1);
      expect(line!.requestId).toMatch(FRESH);
      expect(line!.requestId).not.toBe(id);
      if (id) expect(JSON.stringify(lines)).not.toContain(id);
    },
  );

  it.each([
    ["version", { v: PROTOCOL_VERSION - 1 }, 426],
    ["stale-timestamp", "unsigned", 401],
  ])(
    "a %s refusal is served as before; its warn line has a fresh id, never the received one",
    async (outcome, body, status) => {
      const id = "refused_call-0001";
      const request =
        body === "unsigned"
          ? new Request(`http://web.test${route.url}`, {
              method: "POST",
              headers: { "content-type": "application/json", [INTERNAL_REQUEST_ID_HEADER]: id },
              body: JSON.stringify(route.body),
            })
          : signedRequest(route, id, body);
      const res = await route.call(request);
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ v: PROTOCOL_VERSION, error: outcome });
      expect(internalLines()).toEqual([
        expect.objectContaining({
          level: "warn",
          requestId: expect.stringMatching(FRESH),
          path: route.path,
          status,
          outcome,
        }),
      ]);
      expect(JSON.stringify(lines)).not.toContain(id);
    },
  );

  it("two calls without a header log two different fresh ids", async () => {
    await route.call(signedRequest(route));
    await route.call(signedRequest(route));
    const [a, b] = internalLines().map((l) => l.requestId);
    expect(a).toMatch(FRESH);
    expect(b).toMatch(FRESH);
    expect(a).not.toBe(b);
  });
});

describe("refusal lines are throttled (#1008)", () => {
  const route = routes[2]!; // close: the simplest body
  const unsigned = () =>
    new Request(`http://web.test${route.url}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(route.body),
    });

  it("at most one refusal line per outcome per second, the next one counting the suppressed", async () => {
    for (let i = 0; i < 5; i++) expect((await route.call(unsigned())).status).toBe(401);
    expect(internalLines()).toHaveLength(1);
    expect(internalLines()[0]).not.toHaveProperty("suppressed");
    vi.setSystemTime(clock + 999);
    await route.call(unsigned());
    expect(internalLines()).toHaveLength(1);
    vi.setSystemTime(clock + 1_000);
    await route.call(unsigned());
    expect(internalLines()).toEqual([
      expect.objectContaining({ outcome: "stale-timestamp" }),
      expect.objectContaining({ outcome: "stale-timestamp", suppressed: 5 }),
    ]);
  });

  it("each outcome has its own budget", async () => {
    await route.call(unsigned());
    const nonce = "a".repeat(32);
    const ts = String(Math.floor(Date.now() / 1000));
    await route.call(
      new Request(`http://web.test${route.url}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-fc-timestamp": ts,
          "x-fc-nonce": nonce,
          "x-fc-signature": "0".repeat(64),
        },
        body: JSON.stringify(route.body),
      }),
    );
    expect(internalLines().map((l) => l.outcome)).toEqual(["stale-timestamp", "bad-signature"]);
  });

  it("served calls and 500s are never throttled", async () => {
    for (let i = 0; i < 3; i++) await route.call(signedRequest(route));
    lobby.fail = true;
    for (let i = 0; i < 3; i++) expect((await route.call(signedRequest(route))).status).toBe(500);
    expect(internalLines().map((l) => `${l.level} ${l.status}`)).toEqual([
      "info 200",
      "info 200",
      "info 200",
      "error 500",
      "error 500",
      "error 500",
    ]);
  });
});
