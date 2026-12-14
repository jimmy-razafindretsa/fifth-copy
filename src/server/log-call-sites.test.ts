import { afterEach, describe, expect, it, vi } from "vitest";
import { createGuardedRedis } from "./guarded-redis";
import { createWebNonceStore } from "./internal-api/nonces";
import { createWebLimit } from "./limiter/core";

// #1006 C5: the server modules that wrote `console.warn` JSON by hand now write through the logger
// (ADR 0028) when no `warn` is injected: same `msg` and fields, level `warn`, plus service and release.
vi.mock("@/env", () => ({ env: { NODE_ENV: "test" } }));

/** Every console line, with the method that wrote it. */
function consoleLines() {
  const out: { method: string; line: Record<string, unknown> }[] = [];
  for (const method of ["log", "debug", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      out.push({ method, line: JSON.parse(args.map(String).join(" ")) as Record<string, unknown> });
    });
  }
  return out;
}

const warnLine = (msg: string, fields: Record<string, unknown>) => ({
  method: "warn",
  line: {
    level: "warn",
    time: expect.any(String),
    msg,
    service: "web",
    release: null,
    ...fields,
  },
});

afterEach(() => vi.restoreAllMocks());

describe("default warnings go through the logger", () => {
  it("the internal nonce store", async () => {
    const out = consoleLines();
    const store = createWebNonceStore({ url: undefined, nodeEnv: "production" });
    expect(await store.claim("a".repeat(32))).toBe("unavailable");
    expect(out).toEqual([
      warnLine("internal nonce store disabled", { cause: "REDIS_URL not set" }),
    ]);
  });

  it("the rate limiter", async () => {
    const out = consoleLines();
    const limit = createWebLimit({ url: undefined, nodeEnv: "production" });
    expect((await limit("sign-in", "s")).ok).toBe(true);
    expect(out).toEqual([warnLine("rate limiter disabled", { cause: "REDIS_URL not set" })]);
  });

  it("the guarded Redis client", async () => {
    const out = consoleLines();
    const redis = createGuardedRedis({ url: undefined, label: "probe store", timeoutMs: 10 });
    expect(await redis.run(async () => "never")).toBe("unavailable");
    expect(out).toEqual([
      warnLine("probe store unavailable, refusing", { cause: "REDIS_URL not set" }),
    ]);
  });
});
