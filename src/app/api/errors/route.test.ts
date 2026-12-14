import "dotenv/config";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GUEST_COOKIE, signGuestCookie } from "@/server/auth/guest-cookie";
import { createWebLimit } from "@/server/limiter/core";

// #1009 C1-C3: POST /api/errors over the real logger, the real limiter core on the test Redis (with
// a long timeout so a loaded machine cannot turn a refusal into a fail-open allow, ADR 0020 #741),
// and the real request subject. Only next/headers and env are faked.

// eslint-disable-next-line no-restricted-properties
const redisUrl = process.env.REDIS_URL;
const SECRET = "e".repeat(32);
const RELEASE = "0123456789abcdef0123456789abcdef01234567";
const APP = "http://localhost:3000";

type Limit = ReturnType<typeof createWebLimit>;
const state = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  headers: new Headers(),
  limit: undefined as unknown as Limit,
  calls: [] as [string, string][],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (state.jar.has(name) ? { name, value: state.jar.get(name) } : undefined),
  }),
  headers: async () => state.headers,
}));
vi.mock("@/env", () => ({
  env: {
    NODE_ENV: "test",
    AUTH_SECRET: "e".repeat(32),
    NEXT_PUBLIC_APP_URL: "http://localhost:3000",
    RAILWAY_GIT_COMMIT_SHA: "0123456789abcdef0123456789abcdef01234567",
  },
}));
vi.mock("@/server/limiter", async (importActual) => {
  const actual = await importActual<typeof import("@/server/limiter")>();
  return {
    ...actual,
    limit: (action: string, subject: string) => {
      state.calls.push([action, subject]);
      return state.limit(action as never, subject);
    },
  };
});

const { POST } = await import("./route");

type Line = Record<string, unknown>;
let lines: { method: string; raw: string; line: Line }[] = [];
const reports = () => lines.filter((l) => l.line.msg === "error.report");

const run = randomUUID().slice(0, 8);
let n = 0;
/** A fresh client IP per test, so tests never share a budget on the shared Redis db. */
const freshIp = () => `10.${(n >> 8) & 255}.${n++ & 255}.${Number.parseInt(run.slice(0, 2), 16)}`;
let ip = "";

const VALID = {
  kind: "error",
  name: "TypeError",
  message: "x is not a function",
  stack: "TypeError: x is not a function\n    at f (app.js:1:2)",
  screen: "/lobby",
};

function post(
  body: unknown,
  opts: { headers?: Record<string, string>; raw?: boolean; query?: string } = {},
): Promise<Response> {
  const headers = new Headers({
    "content-type": "application/json",
    origin: APP,
    host: "localhost:3000",
    "x-forwarded-for": ip,
    ...opts.headers,
  });
  for (const [k, v] of Object.entries(opts.headers ?? {})) if (v === "") headers.delete(k);
  state.headers = headers;
  return POST(
    new Request(`${APP}/api/errors${opts.query ?? ""}`, {
      method: "POST",
      headers,
      body: opts.raw ? (body as string) : JSON.stringify(body),
    }),
  );
}

beforeAll(() => {
  if (!redisUrl) throw new Error("REDIS_URL is not set: load the worktree .env (set -a; . ./.env)");
  state.limit = createWebLimit({ url: redisUrl, nodeEnv: "test", timeoutMs: 10_000 });
});
afterAll(async () => {
  // the budgets this run spent (shared db index)
  const subjects = new Set(state.calls.map(([, subject]) => subject).concat(spent));
  for (const subject of subjects) await state.limit.clear("error-report", subject);
  state.limit.close();
});
const spent: string[] = [];
beforeEach(() => {
  ip = freshIp();
  state.jar.clear();
  spent.push(...state.calls.map(([, subject]) => subject));
  state.calls = [];
  lines = [];
  for (const method of ["debug", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((arg: unknown) => {
      const raw = String(arg);
      lines.push({ method, raw, line: JSON.parse(raw) as Line });
    });
  }
});
afterEach(() => vi.restoreAllMocks());

describe("C1 POST /api/errors", () => {
  it("answers 204 with no body and writes one error.report line", async () => {
    const res = await post(VALID);
    expect(res.status).toBe(204);
    expect(await res.text()).toBe("");
    expect(reports()).toHaveLength(1);
    const { method, line } = reports()[0]!;
    expect(method).toBe("error");
    expect(line).toEqual({
      level: "error",
      time: expect.any(String),
      msg: "error.report",
      service: "web",
      release: RELEASE,
      source: "browser",
      ...VALID,
    });
  });

  it("accepts an unhandledrejection without a stack, and a charset on the content type", async () => {
    const body = { kind: "unhandledrejection", name: "NonError", message: "x", screen: "/" };
    const res = await post(body, {
      headers: { "content-type": "application/json; charset=utf-8" },
    });
    expect(res.status).toBe(204);
    expect(reports()[0]!.line).toMatchObject(body);
    expect(reports()[0]!.line).not.toHaveProperty("stack");
  });

  it("drops unknown keys", async () => {
    const res = await post({ ...VALID, release: "forged", userId: "u1", source: "web" });
    expect(res.status).toBe(204);
    const line = reports()[0]!.line;
    expect(line.release).toBe(RELEASE);
    expect(line.source).toBe("browser");
    expect(line).not.toHaveProperty("userId");
  });

  const bad: [string, unknown][] = [
    ["another kind", { ...VALID, kind: "warning" }],
    ["a name over 100", { ...VALID, name: "N".repeat(101) }],
    ["a message over 300", { ...VALID, message: "m".repeat(301) }],
    ["a stack over 2000", { ...VALID, stack: "s".repeat(2001) }],
    ["a missing screen", { ...VALID, screen: undefined }],
    ["a screen with upper case", { ...VALID, screen: "/Lobby" }],
    ["a screen over 32", { ...VALID, screen: `/${"a".repeat(33)}` }],
    ["a number for message", { ...VALID, message: 3 }],
    ["an array", [VALID]],
    ["null", null],
  ];
  it.each(bad)("answers 400 to %s and writes no report", async (_label, body) => {
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(reports()).toEqual([]);
  });

  it("answers 400 to a body that is not JSON", async () => {
    expect((await post("{not json", { raw: true })).status).toBe(400);
    expect(reports()).toEqual([]);
  });

  it("answers 400 to another content type", async () => {
    for (const type of ["text/plain", "application/x-www-form-urlencoded", ""]) {
      const res = await post(VALID, { headers: { "content-type": type } });
      expect(res.status, type).toBe(400);
    }
    expect(reports()).toEqual([]);
  });

  it("answers 400 to a body over 4096 bytes, whatever its declared length", async () => {
    const big = { ...VALID, pad: "p".repeat(4096) };
    expect((await post(big)).status).toBe(400);
    // multi-byte characters: under 4096 characters, over 4096 bytes
    const wide = JSON.stringify({ ...VALID, pad: "é".repeat(2100) });
    expect(wide.length).toBeLessThan(4096);
    expect((await post(wide, { raw: true })).status).toBe(400);
    expect((await post(big, { headers: { "content-length": "10" } })).status).toBe(400);
    expect(reports()).toEqual([]);
  });

  it("accepts a body of exactly 4096 bytes", async () => {
    const base = JSON.stringify({ ...VALID, pad: "" });
    const exact = JSON.stringify({ ...VALID, pad: "p".repeat(4096 - base.length) });
    expect(Buffer.byteLength(exact)).toBe(4096);
    expect((await post(exact, { raw: true })).status).toBe(204);
  });
});

describe("C2 nothing that names a pupil or a room", () => {
  const GUEST = "guest-id-7f3a91";
  const IP = "203.0.113.77";
  const UA = "Mozilla/5.0 (X11; Linux x86_64) FifthCopyTestAgent/1.0";
  const secretsIn = () =>
    lines.flatMap((l) =>
      [GUEST, IP, UA, "ABCD", "secret-query", state.jar.get(GUEST_COOKIE)!].filter((v) =>
        l.raw.includes(v),
      ),
    );

  beforeEach(() => {
    state.jar.set(GUEST_COOKIE, signGuestCookie(GUEST, SECRET));
  });

  it("refuses a screen with more than the first path segment", async () => {
    const res = await post(
      { ...VALID, screen: "/lobby/ABCD" },
      {
        headers: { "x-forwarded-for": IP, "user-agent": UA, cookie: `fc_guest=x` },
        query: "?code=secret-query",
      },
    );
    expect(res.status).toBe(400);
    expect(reports()).toEqual([]);
    expect(secretsIn()).toEqual([]);
  });

  it("writes no cookie, header, IP, user agent, user id or query string", async () => {
    const res = await post(VALID, {
      headers: {
        "x-forwarded-for": IP,
        "user-agent": UA,
        cookie: `${GUEST_COOKIE}=${state.jar.get(GUEST_COOKIE)}`,
      },
      query: "?code=secret-query",
    });
    expect(res.status).toBe(204);
    expect(reports()).toHaveLength(1);
    expect(Object.keys(reports()[0]!.line).sort()).toEqual(
      [
        "level",
        "time",
        "msg",
        "service",
        "release",
        "source",
        "kind",
        "name",
        "message",
        "stack",
        "screen",
      ].sort(),
    );
    expect(secretsIn()).toEqual([]);
  });
});

describe("C2 the route scrubs what the browser sent", () => {
  it("strips URL tails, userinfo, emails and addresses from name, message and stack", async () => {
    const res = await post({
      ...VALID,
      name: "Error for kid@school.example",
      message:
        "GET /api/x?code=QWER via wss://u:pw@h.test/io?sid=9 from 203.0.113.9 and 2001:db8::7",
      stack:
        "Error\n    at chrome-extension://abc/c.js?id=7#top:10:2\n    at ws://h.test/s?t=1:3:4",
    });
    expect(res.status).toBe(204);
    const line = reports()[0]!.line;
    expect(line.name).toBe("Error for [email]");
    expect(line.message).toBe("GET /api/x via wss://h.test/io from [ip] and [ip]");
    expect(line.stack).toBe(
      "Error\n    at chrome-extension://abc/c.js:10:2\n    at ws://h.test/s:3:4",
    );
  });
});

describe("C2 dynamic route paths", () => {
  it("logs no code or token that follows a dynamic route prefix", async () => {
    const res = await post({
      ...VALID,
      message: "https://x.test/lobby/WXYZ?token=s /watch/tok_abc",
      stack: "Error\n    at f (https://x.test/_next/static/chunks/app/race/page-1.js:2:9)",
    });
    expect(res.status).toBe(204);
    const line = reports()[0]!.line;
    expect(line.message).toBe("https://x.test/lobby/[path] /watch/[path]");
    expect(line.stack).toBe(
      "Error\n    at f (https://x.test/_next/static/chunks/app/race/page-1.js:2:9)",
    );
  });
});

describe("C3 origin and rate limit", () => {
  it("answers 403 to another origin, a missing origin and an opaque one", async () => {
    for (const origin of ["https://evil.example", "http://localhost:3001", "null", ""]) {
      const res = await post(VALID, { headers: { origin } });
      expect(res.status, origin || "(none)").toBe(403);
    }
    expect(reports()).toEqual([]);
  });

  it("accepts the origin of the forwarded host (Railway's proxy)", async () => {
    const res = await post(VALID, {
      headers: {
        origin: "https://www.example.test",
        host: "internal:8080",
        "x-forwarded-host": "www.example.test",
        "x-forwarded-proto": "https",
      },
    });
    expect(res.status).toBe(204);
  });

  it("counts reports per client through the shared limiter: 10 a minute, then 429", async () => {
    for (let i = 0; i < 10; i++) expect((await post(VALID)).status, `report ${i + 1}`).toBe(204);
    const refused = await post(VALID);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(reports()).toHaveLength(10);
    expect(state.calls.filter(([action]) => action === "error-report")).toEqual(
      Array.from({ length: 11 }, () => ["error-report", `ip:${ip}`]),
    );
    // another client keeps its own budget
    ip = freshIp();
    expect((await post(VALID)).status).toBe(204);
  });

  it("counts a signed-in guest by its guest id, not its address", async () => {
    state.jar.set(GUEST_COOKIE, signGuestCookie(`g-${run}`, SECRET));
    expect((await post(VALID)).status).toBe(204);
    expect(state.calls).toEqual([
      ["error-report", `guest:g-${run}`],
      ["error-report-ip", `ip:${ip}`],
      ["error-report-all", "all"],
    ]);
  });

  it("caps one address whatever guest cookies it shows: 120 a minute, then 429", async () => {
    for (let i = 0; i < 120; i++) {
      state.jar.set(GUEST_COOKIE, signGuestCookie(`g-${run}-${i}`, SECRET));
      expect((await post(VALID)).status, `report ${i + 1}`).toBe(204);
    }
    state.jar.set(GUEST_COOKIE, signGuestCookie(`g-${run}-last`, SECRET));
    const refused = await post(VALID);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(reports()).toHaveLength(120);
    // another address keeps its own budget
    ip = freshIp();
    expect((await post(VALID)).status).toBe(204);
  });

  it("answers 429 once the app-wide ceiling is reached", async () => {
    const working = state.limit;
    const refuseAll = (async (action: string, subject: string) =>
      action === "error-report-all"
        ? { ok: false, retryAfterMs: 1500 }
        : working(action as never, subject)) as unknown as Limit;
    state.limit = refuseAll;
    try {
      const res = await post(VALID);
      expect(res.status).toBe(429);
      expect(res.headers.get("retry-after")).toBe("2");
      expect(reports()).toEqual([]);
    } finally {
      state.limit = working;
    }
  });

  it("fails open when Redis is down (ADR 0020)", async () => {
    const server = createServer();
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };
    await new Promise<void>((r) => server.close(() => r()));
    const working = state.limit;
    // a short timeout: each refused connection may wait for it, three budgets per report
    state.limit = createWebLimit({
      url: `redis://127.0.0.1:${port}`,
      nodeEnv: "test",
      timeoutMs: 50,
    });
    try {
      for (let i = 0; i < 12; i++) expect((await post(VALID)).status).toBe(204);
      expect(reports()).toHaveLength(12);
    } finally {
      state.limit.close();
      state.limit = working;
    }
  });
});
