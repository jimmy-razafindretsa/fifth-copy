import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// #421 C1, C2, C5: Next's `onRequestError` hook over the real web logger. Only env is faked.
const RELEASE = "0123456789abcdef0123456789abcdef01234567";
vi.mock("@/env", () => ({
  env: { NODE_ENV: "test", RAILWAY_GIT_COMMIT_SHA: "0123456789abcdef0123456789abcdef01234567" },
}));

import { onRequestError } from "./instrumentation";
import { errorReportFields, requestPathSecrets } from "./server/error-report";

type Ctx = Parameters<typeof onRequestError>[2];

const COOKIE = "authjs.session-token=s3cr3t-cookie-value";
const BEARER = "Bearer abcdefghijklmnopqrstuvwxyz";
const request = (path: string) => ({
  path,
  method: "GET",
  headers: { cookie: COOKIE, authorization: BEARER, "user-agent": "UA/1.0" },
});
const context = (routePath: string, routeType: Ctx["routeType"] = "render"): Ctx => ({
  routerKind: "App Router",
  routePath,
  routeType,
  renderSource: "react-server-components",
  revalidateReason: undefined,
});

let lines: string[];
let spies: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  lines = [];
  spies = (["debug", "info", "warn", "error"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation((line: unknown) => void lines.push(String(line))),
  );
});
afterEach(() => spies.forEach((s) => s.mockRestore()));

const parsed = () => lines.map((l) => JSON.parse(l) as Record<string, unknown>);

describe("C1 onRequestError writes one error.report line", () => {
  it("has the report fields, the route pattern, and nothing from the request", async () => {
    const err = Object.assign(new TypeError("cannot read lobby ABCD of /lobby/ABCD?code=ABCD"), {
      digest: "1234567890",
    });
    await onRequestError(err, request("/lobby/ABCD?code=ABCD"), context("/lobby/[code]/page"));

    expect(lines).toHaveLength(1);
    expect(console.error).toHaveBeenCalledTimes(1);
    const [line] = parsed();
    expect(line).toMatchObject({
      level: "error",
      msg: "error.report",
      service: "web",
      source: "web",
      release: RELEASE,
      routePath: "/lobby/[code]/page",
      routeType: "render",
      digest: "1234567890",
      name: "TypeError",
    });
    expect(typeof line!.message).toBe("string");
    expect(typeof line!.stack).toBe("string");
    for (const leak of [
      "s3cr3t",
      "session-token",
      "abcdefghijklmnop",
      "Bearer",
      "UA/1.0",
      "?code",
      "code=",
      "ABCD",
      "/lobby/ABCD",
    ]) {
      expect(lines[0], leak).not.toContain(leak);
    }
  });

  it("cuts the message to 300 and the stack to 2000 characters", async () => {
    const err = new Error("m".repeat(5000));
    err.stack = `Error: ${"s".repeat(9000)}`;
    await onRequestError(err, request("/api/x"), context("/api/x/route", "route"));
    const [line] = parsed();
    expect((line!.message as string).length).toBe(300);
    expect((line!.stack as string).length).toBe(2000);
    expect(line).toMatchObject({ routeType: "route" });
  });

  it("keeps the static segments of the route and scrubs only the dynamic values", () => {
    expect([...requestPathSecrets("/watch/tok_123?x=1", "/watch/[token]/page")]).toEqual([
      "tok_123",
    ]);
    expect([
      ...requestPathSecrets("/api/auth/callback/google", "/api/auth/[...nextauth]/route"),
    ]).toEqual(["callback", "google"]);
    expect([...requestPathSecrets("/stats", "/stats/page")]).toEqual([]);
  });
});

describe("ADR 0028: errors whose message may hold input are logged by name only", () => {
  it.each(["PrismaClientValidationError", "PrismaClientKnownRequestError", "ZodError"])(
    "%s drops its message and keeps the stack frames",
    async (name) => {
      const err = new Error(
        'Invalid `prisma.user.create()` invocation: { username: "alice-input" }',
      );
      err.name = name;
      err.stack = `${name}: ${err.message}\n    at create (/app/.next/server/chunks/1.js:2:3)`;
      await onRequestError(err, request("/x"), context("/x/page", "action"));
      expect(lines).toHaveLength(1);
      expect(lines[0]).not.toContain("alice-input");
      expect(parsed()[0]).toMatchObject({
        name,
        message: "[omitted: may hold input]",
        stack: "    at create (/app/.next/server/chunks/1.js:2:3)",
      });
    },
  );
});

describe("C2 Next's control flow is not reported", () => {
  it.each([
    ["not found", "NEXT_HTTP_ERROR_FALLBACK;404"],
    ["forbidden", "NEXT_HTTP_ERROR_FALLBACK;403"],
    ["redirect", "NEXT_REDIRECT;replace;/home;307;"],
  ])("%s writes no line", async (_label, digest) => {
    const err = Object.assign(new Error(digest), { digest });
    await onRequestError(err, request("/x"), context("/x/page"));
    expect(lines).toEqual([]);
  });
});

describe("C5 non-Error values and a reporter that never throws", () => {
  it.each([
    ["a string", "plain failure", "plain failure"],
    ["null", null, "null"],
    ["an object", { secret: "x" }, "[object Object]"],
    ["undefined", undefined, "undefined"],
  ])("%s is reported as NonError", async (_label, thrown, message) => {
    await onRequestError(thrown, request("/x"), context("/x/page"));
    const [line] = parsed();
    expect(line).toMatchObject({ msg: "error.report", source: "web", name: "NonError", message });
    expect(line).not.toHaveProperty("stack");
  });

  it("cuts a long non-Error message to 300 characters", async () => {
    await onRequestError("x".repeat(1000), request("/x"), context("/x/page"));
    expect((parsed()[0]!.message as string).length).toBe(300);
  });

  it("survives values whose reading throws", async () => {
    const hostile = {
      toString() {
        throw new Error("no");
      },
    };
    const getters = Object.create(Error.prototype, {
      name: {
        get: () => {
          throw new Error("no");
        },
      },
      message: {
        get: () => {
          throw new Error("no");
        },
      },
    }) as unknown;
    await expect(
      onRequestError(hostile, request("/x"), context("/x/page")),
    ).resolves.toBeUndefined();
    await expect(
      onRequestError(getters, request("/x"), context("/x/page")),
    ).resolves.toBeUndefined();
    await expect(
      onRequestError(new Error("x"), null as never, null as never),
    ).resolves.toBeUndefined();
    expect(parsed().every((l) => l.msg === "error.report")).toBe(true);
    expect(errorReportFields(hostile, "web")).toMatchObject({ name: "NonError", message: "" });
  });

  it("a logger that throws does not escape the hook", async () => {
    spies[3]!.mockImplementation(() => {
      throw new Error("stderr closed");
    });
    await expect(
      onRequestError(new Error("x"), request("/x"), context("/x/page")),
    ).resolves.toBeUndefined();
  });
});
