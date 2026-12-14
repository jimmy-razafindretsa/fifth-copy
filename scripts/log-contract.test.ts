import { describe, expect, it, vi } from "vitest";

// #1007 C4: the web logger (src/server/logger.ts) and the race server's (services/race-server/src/logger.ts)
// are two copies of one ADR 0028 rule, since the race server never imports src/ (ADR 0005, 0006).
// One case table runs against both `redact` functions and asserts equal output, so they cannot drift.
vi.mock("@/env", () => ({ env: { NODE_ENV: "test" } }));

import * as web from "../src/server/logger";
import * as race from "../services/race-server/src/logger";

// Every forbidden name of ADR 0028, as the ADR spells it ("Forbidden fields").
const ADR_NAMES = [
  "pass",
  "secret",
  "token",
  "cookie",
  "authorization",
  "hash",
  "credential",
  "email",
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
// Spellings that must match too (a stem inside a name, a trailing word, a name with a qualifier).
const MATCHING = [
  "password",
  "passwordHash",
  "raceToken",
  "spectatorToken",
  "sessionCookie",
  "AUTHORIZATION",
  "hmacSecret",
  "userName",
  "user_name",
  "clientIp",
  "clientIP",
  "ip_address",
  "user-agent",
  "requestBody",
  "rawQuery",
  "typedText",
  "keystroke",
  "providerAccountId",
  "avatarBytes",
  "invite.roomCode",
  "usernameNormalized",
  "roomCodeInput",
  "ipv4",
  "x-forwarded-for",
  "remoteAddr",
  "remoteAddress",
  "forwardedFor",
  "ipAddr",
  "ipAddress",
  "ipv6",
  "avatarFileKey",
  "oauthAccessToken",
  "hmacNonce",
];
// Names the race server and the web log today, and look-alikes: kept.
const KEPT = [
  "lobby",
  "desk",
  "raceId",
  "requestId",
  "userId",
  "err",
  "cause",
  "outcome",
  "reason",
  "socket",
  "members",
  "keys",
  "path",
  "status",
  "code",
  "zip",
  "context",
  "textId",
  "bodyBytes",
  "queryCount",
  "keystrokeCount",
  "nobody",
];

const JWT =
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEiLCJleHAiOjE3MDAwMDAwMDB9.Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0";

type Case = [label: string, fields: Record<string, unknown>];
const CASES: Case[] = [
  ...ADR_NAMES.map((name): Case => [`ADR name ${name}`, { [name]: "v", kept: "k" }]),
  ...MATCHING.map((name): Case => [`matching ${name}`, { [name]: "v" }]),
  ...KEPT.map((name): Case => [`kept ${name}`, { [name]: "v" }]),
  ["2000-character cut", { stack: "s".repeat(5000), exact: "e".repeat(2000), short: "ok" }],
  ["JWT alone", { cause: JWT }],
  ["JWT inside a string", { message: `bad token ${JWT} here` }],
  ["line, C1 and bidi controls", { message: "a\u0085b\u2028c\u2029d\u202ee\u2066f\u009fg" }],
  ["zero-width, marks, BOM and DEL", { message: "a\u200bb\u200ec\u200fd\u061ce\ufefff\u007fg" }],
  ["controls past the cut", { stack: "\u2028".repeat(3000) }],
  ["dotted names are not a JWT", { event: "race.persist.retry", version: "1.20.3" }],
  ["scalars", { n: 1, b: true, z: null, u: undefined, neg: -0.5 }],
  ["non-scalars", { obj: { a: 1 }, arr: [1], big: BigInt(1) }],
];

describe("C4 both loggers redact identically", () => {
  it("the table holds every forbidden name of the ADR, and both loggers list the same names", () => {
    for (const lists of [web, race]) {
      expect([...lists.FORBIDDEN_STEMS, ...lists.FORBIDDEN_NAMES]).toEqual(
        expect.arrayContaining(ADR_NAMES),
      );
    }
    expect(race.FORBIDDEN_STEMS).toEqual(web.FORBIDDEN_STEMS);
    expect(race.FORBIDDEN_NAMES).toEqual(web.FORBIDDEN_NAMES);
    expect(race.MAX_STRING).toBe(web.MAX_STRING);
  });

  it("isForbiddenField agrees on every listed name with qualifiers around it", () => {
    const names = [...web.FORBIDDEN_STEMS, ...web.FORBIDDEN_NAMES, ...MATCHING, ...KEPT];
    const shapes = (n: string) => [
      n,
      `x${n}`,
      `${n}x`,
      `the${n.charAt(0).toUpperCase()}${n.slice(1)}`,
      `${n}Id`,
      `${n}_count`,
      n.toUpperCase(),
    ];
    for (const name of names.flatMap(shapes)) {
      expect(race.isForbiddenField(name), name).toBe(web.isForbiddenField(name));
    }
  });

  it.each(CASES)("%s", (_label, fields) => {
    const fromWeb = web.redact(fields as web.LogFields);
    expect(race.redact(fields)).toEqual(fromWeb);
  });

  it("the table's expectations hold (so equal output is not equally wrong)", () => {
    for (const name of [...ADR_NAMES, ...MATCHING]) {
      expect(race.redact({ [name]: "v" })[name], name).toBe("[redacted]");
    }
    for (const name of KEPT) expect(race.redact({ [name]: "v" })[name], name).toBe("v");
    expect(race.redact({ stack: "s".repeat(5000) }).stack).toHaveLength(2000);
    expect(race.redact({ cause: JWT }).cause).toBe("[redacted]");
    expect(race.redact({ m: "a\u2028b\u202e" }).m).toBe("a\\u2028b\\u202e");
    expect(race.redact({ m: "\u200b\u061c\ufeff\u007f" }).m).toBe("\\u200b\\u061c\\ufeff\\u007f");
  });
});
