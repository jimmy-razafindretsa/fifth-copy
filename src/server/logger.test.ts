import { afterEach, describe, expect, it, vi } from "vitest";

// #1006: the web and worker logger follows ADR 0028 (line shape, redaction, bound fields).
const envState = vi.hoisted(() => ({
  env: { NODE_ENV: "test", RAILWAY_GIT_COMMIT_SHA: undefined as string | undefined },
}));
vi.mock("@/env", () => envState);

import {
  createLogger,
  FORBIDDEN_NAMES,
  FORBIDDEN_STEMS,
  isForbiddenField,
  logger,
  MAX_STRING,
  redact,
  setLogService,
  type LogFields,
  type LogLevel,
} from "./logger";
import { encode } from "next-auth/jwt";
import { PROTOCOL_VERSION, type RaceTokenClaims } from "@fifth-copy/protocol";
import { signRaceToken } from "./race-token";

type Line = Record<string, unknown>;

/** A logger writing into an array, with the level each line was written at. */
function captured(opts: { service?: "web" | "worker"; release?: string | null } = {}) {
  const lines: { level: LogLevel; line: Line }[] = [];
  const log = createLogger({
    service: () => opts.service ?? "web",
    release: () => opts.release ?? null,
    nodeEnv: () => "development",
    sink: (level, line) => lines.push({ level, line: JSON.parse(line) as Line }),
  });
  return { log, lines };
}

/** Lines the default `logger` writes to the console, per console method. */
function consoleLines() {
  const out: { method: string; line: Line }[] = [];
  for (const method of ["debug", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((arg: unknown) => {
      out.push({ method, line: JSON.parse(String(arg)) as Line });
    });
  }
  return out;
}

afterEach(() => {
  vi.restoreAllMocks();
  setLogService("web");
  envState.env.RAILWAY_GIT_COMMIT_SHA = undefined;
});

describe("C1 line shape", () => {
  it("every line has level, time, msg, service and release", () => {
    const { log, lines } = captured({ release: "abc123" });
    log.debug("a.debug");
    log.info("a.info", { n: 1 });
    log.warn("a.warn");
    log.error("a.error");
    expect(lines.map((l) => l.level)).toEqual(["debug", "info", "warn", "error"]);
    for (const { level, line } of lines) {
      expect(line).toMatchObject({ level, service: "web", release: "abc123" });
      expect(typeof line.msg).toBe("string");
      expect(new Date(line.time as string).toISOString()).toBe(line.time);
    }
    expect(lines[1]!.line.n).toBe(1);
  });

  it("the default logger writes service web and release from RAILWAY_GIT_COMMIT_SHA, else null", () => {
    const out = consoleLines();
    logger.info("x.one");
    envState.env.RAILWAY_GIT_COMMIT_SHA = "f00dfeed";
    logger.warn("x.two");
    expect(out).toEqual([
      {
        method: "info",
        line: expect.objectContaining({
          level: "info",
          msg: "x.one",
          service: "web",
          release: null,
        }),
      },
      {
        method: "warn",
        line: expect.objectContaining({
          level: "warn",
          msg: "x.two",
          service: "web",
          release: "f00dfeed",
        }),
      },
    ]);
  });

  it("setLogService('worker') makes every line of the process say worker", () => {
    const out = consoleLines();
    setLogService("worker");
    logger.error("y.err");
    logger.with({ requestId: "r" }).info("y.info");
    expect(out.map((o) => o.line.service)).toEqual(["worker", "worker"]);
  });

  it("debug is written only in development; warn and error go to stderr methods", () => {
    const out = consoleLines();
    logger.debug("z.debug"); // NODE_ENV test
    logger.error("z.error");
    expect(out).toEqual([{ method: "error", line: expect.objectContaining({ msg: "z.error" }) }]);
  });

  it("a field cannot override the required fields", () => {
    const { log, lines } = captured();
    log.info("m", { level: "error", msg: "other", service: "x", release: "y", time: "t" });
    expect(lines[0]!.line).toMatchObject({
      level: "info",
      msg: "m",
      service: "web",
      release: null,
    });
    expect(lines[0]!.line.time).not.toBe("t");
  });
});

describe("C2 redaction table", () => {
  // Every forbidden name of ADR 0028, as the ADR spells it.
  const ADR_STEMS = [
    "pass",
    "secret",
    "token",
    "cookie",
    "authorization",
    "hash",
    "credential",
    "email",
  ];
  const ADR_NAMES = [
    "username",
    "typistName",
    "recoveryCode",
    "resetCode",
    "roomCode",
    "fileKey",
    "ip",
    "userAgent",
    "body",
    "query",
    "text",
    "keystrokes",
    "signature",
    "nonce",
  ];

  it("the table holds every forbidden name of the ADR", () => {
    expect([...FORBIDDEN_STEMS, ...FORBIDDEN_NAMES]).toEqual(
      expect.arrayContaining([...ADR_STEMS, ...ADR_NAMES]),
    );
  });

  it.each([...ADR_STEMS, ...ADR_NAMES])("a field named %s is written as [redacted]", (name) => {
    const { log, lines } = captured();
    log.info("m", { [name]: "v", kept: "k" });
    expect(lines[0]!.line[name]).toBe("[redacted]");
    expect(lines[0]!.line.kept).toBe("k");
  });

  it.each([
    "password",
    "passwordHash",
    "sessionToken",
    "raceToken",
    "spectatorToken",
    "oauthAccessToken",
    "sessionCookie",
    "AUTHORIZATION",
    "hmacSecret",
    "userName",
    "user_name",
    "clientIp",
    "clientIP",
    "ip_address",
    "ipAddress",
    "user-agent",
    "requestBody",
    "rawQuery",
    "typedText",
    "providerAccountId",
    "avatarBytes",
    "invite.roomCode",
    "usernameNormalized",
    "roomCodeInput",
    "ipAddr",
    "ipv6",
    "x-forwarded-for",
    "remoteAddress",
  ])("a field named %s matches", (name) => {
    expect(isForbiddenField(name)).toBe(true);
  });

  it.each([
    "zip",
    "tip",
    "context",
    "textId",
    "textLength",
    "bodyBytes",
    "queryCount",
    "keystrokeCount",
    "skip",
    "nobody",
    "userId",
    "requestId",
    "lobby",
    "raceId",
    "desk",
    "name",
    "message",
    "stack",
    "path",
    "cause",
    "code",
    "type",
    "durationMs",
  ])("a field named %s is kept", (name) => {
    expect(isForbiddenField(name)).toBe(false);
  });

  it("a string longer than 2000 characters is cut to 2000", () => {
    const { log, lines } = captured();
    log.error("m", { stack: "s".repeat(5000), short: "ok" });
    expect(MAX_STRING).toBe(2000);
    expect(lines[0]!.line.stack).toBe("s".repeat(2000));
    expect(lines[0]!.line.short).toBe("ok");
  });

  const JWT =
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEiLCJleHAiOjE3MDAwMDAwMDB9.Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0";

  it("a JWT-shaped value is redacted under any field name, alone or inside a string", () => {
    const { log, lines } = captured();
    log.warn("m", { cause: JWT, message: `bad token ${JWT} here`, other: "x" });
    expect(lines[0]!.line).toMatchObject({
      cause: "[redacted]",
      message: "[redacted]",
      other: "x",
    });
  });

  it("C1 controls, line and paragraph separators and bidi controls are written escaped", () => {
    const raw = "a\u0085b\u009fc\u2028d\u2029e\u202af\u202eg\u2066h\u2069i";
    const cleaned = redact({ message: raw }).message;
    expect(cleaned).toBe("a\\u0085b\\u009fc\\u2028d\\u2029e\\u202af\\u202eg\\u2066h\\u2069i");
    const { log, lines } = captured();
    log.error("error.report", { message: raw });
    const serialised = JSON.stringify(lines[0]!.line);
    expect(serialised).not.toMatch(/[\u0080-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/);
    // ordinary text, including other non-ASCII letters, is untouched
    expect(redact({ message: "caf\u00e9 \u00e0 l'\u00e9cole" }).message).toBe(
      "caf\u00e9 \u00e0 l'\u00e9cole",
    );
  });

  it("zero-width, direction marks, the BOM and DEL are written escaped too", () => {
    const raw = "a\u200bb\u200ec\u200fd\u061ce\ufefff\u007fg";
    expect(redact({ message: raw }).message).toBe(
      "a\\u200bb\\u200ec\\u200fd\\u061ce\\ufefff\\u007fg",
    );
  });

  it("an escaped string is still cut to 2000 characters", () => {
    expect(redact({ stack: "\u2028".repeat(3000) }).stack).toHaveLength(2000);
  });

  it("dotted names and versions are not mistaken for a JWT", () => {
    const { log, lines } = captured();
    log.info("auth.signin.failed", { event: "race.persist.retry", version: "1.20.3" });
    expect(lines[0]!.line).toMatchObject({
      msg: "auth.signin.failed",
      event: "race.persist.retry",
      version: "1.20.3",
    });
  });

  it("real race and session tokens are redacted under any field name", async () => {
    const secret = "s".repeat(32);
    const claims: RaceTokenClaims = {
      v: PROTOCOL_VERSION,
      sub: "u1",
      name: "Typist",
      lobby: "l1",
      role: "player",
      avatar: null,
    };
    const race = await signRaceToken(claims, { secret });
    // Auth.js session cookie: a JWE (`dir`), whose second segment is empty.
    const session = await encode({ token: { sub: "u1" }, secret, salt: "authjs.session-token" });
    const { log, lines } = captured();
    log.info("m", { a: race, b: session });
    expect(lines[0]!.line).toMatchObject({ a: "[redacted]", b: "[redacted]" });
  });

  it("an object, array or Error that slips past the type is redacted whole", () => {
    const { log, lines } = captured();
    const error = Object.assign(new Error("boom"), { password: "p" });
    log.warn("m", {
      obj: { password: "p", roomCode: "ABC-1234" },
      arr: [{ ip: "1.2.3.4" }],
      error,
      big: BigInt(1),
      kept: "k",
    } as unknown as LogFields);
    expect(lines[0]!.line).toMatchObject({
      obj: "[redacted]",
      arr: "[redacted]",
      error: "[redacted]",
      big: "[redacted]",
      kept: "k",
    });
  });

  it("redact() keeps numbers, booleans and null, and drops undefined on serialisation", () => {
    expect(redact({ n: 1, b: true, z: null, token: 3 })).toEqual({
      n: 1,
      b: true,
      z: null,
      token: "[redacted]",
    });
  });
});

describe("C3 with(fields)", () => {
  it("binds fields to every line and leaves the base logger unchanged", () => {
    const { log, lines } = captured();
    const child = log.with({ requestId: "r1" });
    child.info("x", { a: 1 });
    log.info("y");
    expect(lines[0]!.line).toMatchObject({ msg: "x", requestId: "r1", a: 1 });
    expect(lines[1]!.line).not.toHaveProperty("requestId");
  });

  it("bound fields are redacted like any other, and nest", () => {
    const { log, lines } = captured();
    log.with({ roomCode: "ABCD", lobby: "l1" }).with({ requestId: "r2" }).warn("x");
    expect(lines[0]!.line).toMatchObject({ roomCode: "[redacted]", lobby: "l1", requestId: "r2" });
  });

  it("the default logger's with() writes through the same sink", () => {
    const out = consoleLines();
    logger.with({ requestId: "r1" }).info("x", { a: 1 });
    logger.info("y");
    expect(out[0]!.line).toMatchObject({ requestId: "r1", a: 1, service: "web" });
    expect(out[1]!.line).not.toHaveProperty("requestId");
  });
});
