import "dotenv/config";
import { randomUUID } from "node:crypto";
import { connect, createServer, type Server, type Socket } from "node:net";
import { Redis } from "ioredis";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { signGuestCookie } from "../auth/guest-cookie";
import { createWebLimit, LIMITS, subjectKey, WEB_LIMITER_PREFIX } from "./core";
import { TRUSTED_PROXY_HOPS, UNKNOWN_IP_SUBJECT } from "./subject";

// #207 C3: the web adapter over real Redis (the worktree's REDIS_URL), and its fail-open policy.
// Subjects are fresh per run; their keys are deleted at the end (shared db index).

// eslint-disable-next-line no-restricted-properties
const redisUrl = process.env.REDIS_URL;
const run = randomUUID();
const subject = (name: string) => `test:${run}:${name}`;

const state = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  headers: new Headers(),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      state.cookie && name === "fc_guest" ? { name, value: state.cookie } : undefined,
  }),
  headers: async () => state.headers,
}));
vi.mock("@/env", () => ({ env: { NODE_ENV: "test", AUTH_SECRET: "a".repeat(32) } }));

let redis: Redis;
beforeAll(async () => {
  if (!redisUrl) throw new Error("REDIS_URL is not set: load the worktree .env (set -a; . ./.env)");
  redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
  await redis.connect();
});
afterAll(async () => {
  const keys = await redis.keys(`${WEB_LIMITER_PREFIX}:rl:*:test:${run}:*`);
  if (keys.length) await redis.del(...keys);
  redis.disconnect();
});

/** A TCP port that accepts nothing: bound, then closed. */
async function closedPort(): Promise<number> {
  const server: Server = createServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  await new Promise<void>((r) => server.close(() => r()));
  return port;
}

/**
 * A TCP proxy to the test Redis that holds every reply until `release()` (#830): a client behind
 * it is late for certain, whatever the machine load. A `timeoutMs: 0` limiter is not: its 1 ms
 * timer can lose to a fast local Redis, and a call that wins ends the outage (a second warning).
 */
async function heldRedis(): Promise<{ url: string; release(): void; close(): void }> {
  const upstream = new URL(redisUrl!);
  let held = true;
  const queued: (() => void)[] = [];
  const sockets: Socket[] = [];
  const server = createServer((client) => {
    const redisSide = connect(Number(upstream.port || 6379), upstream.hostname);
    sockets.push(client, redisSide);
    client.on("error", () => {});
    redisSide.on("error", () => {});
    client.pipe(redisSide);
    redisSide.on("data", (chunk) => {
      const write = () => void client.write(chunk);
      if (held) queued.push(write);
      else write();
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const proxied = new URL(redisUrl!);
  proxied.hostname = "127.0.0.1";
  proxied.port = String((server.address() as { port: number }).port);
  return {
    url: proxied.toString(),
    release: () => {
      held = false;
      queued.splice(0).forEach((write) => write());
    },
    close: () => {
      sockets.forEach((s) => s.destroy());
      server.close();
    },
  };
}

describe("createWebLimit (C3, real Redis)", () => {
  const limits: { close(): void }[] = [];
  afterEach(() => limits.splice(0).forEach((l) => l.close()));
  const make = (opts: Parameters<typeof createWebLimit>[0]) => {
    const l = createWebLimit(opts);
    limits.push(l);
    return l;
  };

  it("lobby-codes: 20 per 60 s per subject, the 21st refused; another subject unaffected", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    for (let i = 0; i < LIMITS["lobby-codes"].max; i++) {
      expect((await limit("lobby-codes", subject("a"))).ok).toBe(true);
    }
    const refused = await limit("lobby-codes", subject("a"));
    expect(refused.ok).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(60_000);
    expect((await limit("lobby-codes", subject("b"))).ok).toBe(true);
    // Actions are separate buckets of one subject.
    expect((await limit("mint-race-token", subject("a"))).ok).toBe(true);
    const ttl = await redis.pttl(`${WEB_LIMITER_PREFIX}:rl:lobby-codes:${subject("a")}`);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(60_000);
  });

  it("mint-race-token: the 11th within 60 s is refused", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const verdicts = [];
    for (let i = 0; i < 11; i++) verdicts.push((await limit("mint-race-token", subject("m"))).ok);
    expect(verdicts).toEqual([...Array<boolean>(10).fill(true), false]);
  });

  it("password-reset-issue (#788): the 6th within an hour is refused, with retryAfterMs", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const verdicts = [];
    for (let i = 0; i < 6; i++) verdicts.push(await limit("password-reset-issue", subject("pr")));
    expect(verdicts.map((v) => v.ok)).toEqual([...Array<boolean>(5).fill(true), false]);
    expect(verdicts[5]!.retryAfterMs).toBeGreaterThan(0);
    expect(verdicts[5]!.retryAfterMs).toBeLessThanOrEqual(3_600_000);
  });

  it("password-reset-redeem (#789): 30 per client an hour, the 31st refused with retryAfterMs", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const verdicts = [];
    for (let i = 0; i < 31; i++) verdicts.push(await limit("password-reset-redeem", subject("rr")));
    expect(verdicts.map((v) => v.ok)).toEqual([...Array<boolean>(30).fill(true), false]);
    expect(verdicts[30]!.retryAfterMs).toBeGreaterThan(0);
    expect(verdicts[30]!.retryAfterMs).toBeLessThanOrEqual(3_600_000);
  });

  it("password-reset-redeem-account (#789): 5 an hour, and clear gives the subject a fresh window", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const account = subject("reset:acct");
    const verdicts = [];
    for (let i = 0; i < 6; i++)
      verdicts.push(await limit("password-reset-redeem-account", account));
    expect(verdicts.map((v) => v.ok)).toEqual([...Array<boolean>(5).fill(true), false]);
    const other = subject("reset:other");
    await limit("password-reset-redeem-account", other);
    await limit.clear("password-reset-redeem-account", account);
    expect((await limit("password-reset-redeem-account", account)).ok).toBe(true);
    // only that action and subject are cleared
    const key = `${WEB_LIMITER_PREFIX}:rl:password-reset-redeem-account:${subjectKey(other)}`;
    expect(await redis.zcard(key)).toBe(1);
  });

  it("clear fails open: no URL, or Redis down, never throws", async () => {
    const off = make({ url: undefined, nodeEnv: "test" });
    await expect(off.clear("password-reset-redeem-account", subject("x"))).resolves.toBeUndefined();
    const warn = vi.fn();
    const down = make({ url: `redis://127.0.0.1:${await closedPort()}/0`, nodeEnv: "test", warn });
    await expect(
      down.clear("password-reset-redeem-account", subject("x")),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("defines the lobby rules (#699), the clerk outfit rule (#687), the lobby type rule (#114), the password reset rules (#788, #789), the recovery redeem rules (#46), the quick race rule (#128), the guest creation rule (#840), the delete-my-data rule (#81), the error report rule (#1009) and the rules #90, #120 and #121 will wire", () => {
    expect(Object.keys(LIMITS).sort()).toEqual([
      "avatar-upload",
      "avatar-view",
      "clerk-outfit",
      "delete-my-data",
      "error-report",
      "error-report-all",
      "error-report-ip",
      "guest-create",
      "invite",
      "invite-redeem",
      "join-by-code",
      "lobby-codes",
      "lobby-codes-all",
      "lobby-codes-ip",
      "mint-race-token",
      "mint-race-token-new-guest",
      "password-reset-issue",
      "password-reset-redeem",
      "password-reset-redeem-account",
      "quick-race",
      "recovery",
      "recovery-redeem",
      "recovery-redeem-account",
      "set-lobby-type",
      "sign-in",
      "sign-in-account",
      "sign-up",
      "spectator-link",
      "watch",
    ]);
    expect(LIMITS["spectator-link"]).toEqual({ max: 20, windowMs: 60_000 });
    expect(LIMITS.watch).toEqual({ max: 120, windowMs: 60_000 });
    expect(LIMITS["error-report"]).toEqual({ max: 10, windowMs: 60_000 });
    expect(LIMITS["error-report-ip"]).toEqual({ max: 120, windowMs: 60_000 });
    expect(LIMITS["error-report-all"]).toEqual({ max: 600, windowMs: 60_000 });
    expect(LIMITS["join-by-code"]).toEqual({ max: 120, windowMs: 60_000 });
    expect(LIMITS["mint-race-token"]).toEqual({ max: 10, windowMs: 60_000 });
    expect(LIMITS["mint-race-token-new-guest"]).toEqual({ max: 120, windowMs: 60_000 });
    expect(LIMITS["lobby-codes"]).toEqual({ max: 20, windowMs: 60_000 });
    // #1035 C1: per address and app-wide, above a class behind one address
    expect(LIMITS["lobby-codes-ip"]).toEqual({ max: 60, windowMs: 60_000 });
    expect(LIMITS["lobby-codes-all"]).toEqual({ max: 3000, windowMs: 60_000 });
    expect(LIMITS["lobby-codes-ip"].max).toBeGreaterThan(LIMITS["lobby-codes"].max);
    expect(LIMITS["clerk-outfit"]).toEqual({ max: 30, windowMs: 60_000 });
    expect(LIMITS["set-lobby-type"]).toEqual({ max: 30, windowMs: 60_000 });
    expect(LIMITS["quick-race"]).toEqual({ max: 20, windowMs: 60_000 });
    expect(LIMITS["guest-create"]).toEqual({ max: 120, windowMs: 60_000 });
    expect(LIMITS["delete-my-data"]).toEqual({ max: 5, windowMs: 15 * 60_000 });
    // #880 C6: another typist's avatar, per viewer
    expect(LIMITS["avatar-view"]).toEqual({ max: 240, windowMs: 60_000 });
    expect(LIMITS.invite).toEqual({ max: 20, windowMs: 60_000 });
    expect(LIMITS["invite-redeem"]).toEqual({ max: 20, windowMs: 60_000 });
    expect(LIMITS["password-reset-issue"]).toEqual({ max: 5, windowMs: 3_600_000 });
    expect(LIMITS["password-reset-redeem"]).toEqual({ max: 30, windowMs: 3_600_000 });
    expect(LIMITS["password-reset-redeem-account"]).toEqual({ max: 5, windowMs: 3_600_000 });
    expect(LIMITS["recovery-redeem"]).toEqual({ max: 30, windowMs: 3_600_000 });
    expect(LIMITS["recovery-redeem-account"]).toEqual({ max: 5, windowMs: 3_600_000 });
    // #87 C5
    expect(LIMITS["sign-in"]).toEqual({ max: 30, windowMs: 900_000 });
    expect(LIMITS["sign-in-account"]).toEqual({ max: 10, windowMs: 900_000 });
    expect(LIMITS["sign-up"]).toEqual({ max: 10, windowMs: 3_600_000 });
    expect(LIMITS["avatar-upload"]).toEqual({ max: 5, windowMs: 60_000 });
  });

  it("fails open on a closed port with one warning, never the URL", async () => {
    const warn = vi.fn();
    const port = await closedPort();
    const url = `redis://:secret-pw@127.0.0.1:${port}/0`;
    const limit = make({ url, nodeEnv: "production", warn });
    const verdicts = await Promise.all(
      Array.from({ length: 5 }, () => limit("join-by-code", subject("down"))),
    );
    for (let i = 0; i < 3; i++) verdicts.push(await limit("mint-race-token", subject("down")));
    expect(verdicts.every((v) => v.ok)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe("rate limiter unavailable, allowing");
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/secret-pw|127\.0\.0\.1/);
  });

  it("fails open when Redis answers slower than the timeout", async () => {
    const warn = vi.fn();
    const limit = make({ url: redisUrl, nodeEnv: "test", warn, timeoutMs: 0 });
    const verdict = await limit("join-by-code", subject("slow"));
    expect(verdict.ok).toBe(true);
    expect(warn).toHaveBeenCalledWith("rate limiter unavailable, allowing", { cause: "timeout" });
  });

  it("a timed-out call is allowed, warned once per outage, and still counted when Redis answers late (#741)", async () => {
    const warn = vi.fn();
    const held = await heldRedis();
    limits.push(held);
    const slow = make({ url: held.url, nodeEnv: "test", warn, timeoutMs: 20 });
    const s = subject("late");
    const rule = LIMITS["password-reset-issue"];
    for (let i = 0; i < rule.max; i++) {
      expect(await slow("password-reset-issue", s)).toEqual({ ok: true, retryAfterMs: 0 });
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("rate limiter unavailable, allowing", { cause: "timeout" });
    // The calls that lost the race still reach Redis: fail-open lets them through, it does not
    // forgive them. Once they land, a limiter that waits for Redis refuses the next one.
    held.release();
    const key = `${WEB_LIMITER_PREFIX}:rl:password-reset-issue:${subjectKey(s)}`;
    await vi.waitFor(async () => expect(await redis.zcard(key)).toBe(rule.max));
    const patient = make({ url: redisUrl, nodeEnv: "test", warn: vi.fn(), timeoutMs: 10_000 });
    const verdict = await patient("password-reset-issue", s);
    expect(verdict.ok).toBe(false);
    expect(verdict.retryAfterMs).toBeGreaterThan(0);
  });

  it("without a URL: every call allowed, one warning in production, none elsewhere", async () => {
    const warnProd = vi.fn();
    const prod = make({ url: undefined, nodeEnv: "production", warn: warnProd });
    for (let i = 0; i < 30; i++) expect((await prod("join-by-code", subject("off"))).ok).toBe(true);
    expect(warnProd).toHaveBeenCalledTimes(1);
    const warnDev = vi.fn();
    const dev = make({ url: undefined, nodeEnv: "development", warn: warnDev });
    expect((await dev("join-by-code", subject("off"))).ok).toBe(true);
    expect(warnDev).not.toHaveBeenCalled();
  });
});

describe("requestSubject", () => {
  const load = async () => (await import("./subject")).requestSubject;
  afterEach(() => {
    state.cookie = undefined;
    state.headers = new Headers();
  });

  it("is the guest of a valid guest cookie", async () => {
    state.cookie = signGuestCookie("usr_abc", "a".repeat(32));
    state.headers = new Headers({ "x-forwarded-for": "203.0.113.9" });
    expect(await (await load())()).toBe("guest:usr_abc");
  });

  it("requestIpSubject ignores a valid guest cookie (#87: a fresh guest never resets an IP budget)", async () => {
    state.cookie = signGuestCookie("usr_abc", "a".repeat(32));
    state.headers = new Headers({ "x-forwarded-for": "1.2.3.4, 203.0.113.9" });
    const { requestIpSubject } = await import("./subject");
    expect(await requestIpSubject()).toBe("ip:203.0.113.9");
  });

  it("is the last X-Forwarded-For hop otherwise (the proxy's; earlier hops are client-supplied)", async () => {
    state.cookie = signGuestCookie("usr_abc", "b".repeat(32)); // forged: wrong secret
    state.headers = new Headers({ "x-forwarded-for": "1.2.3.4, 198.51.100.7" });
    expect(await (await load())()).toBe("ip:198.51.100.7");
  });

  it("falls back to x-real-ip, then unknown", async () => {
    state.headers = new Headers({ "x-real-ip": "198.51.100.8" });
    expect(await (await load())()).toBe("ip:198.51.100.8");
    state.headers = new Headers();
    expect(await (await load())()).toBe("ip:unknown");
  });

  it("takes the hop TRUSTED_PROXY_HOPS from the end, IP literals only (v6 on its /64, #1035)", async () => {
    expect(TRUSTED_PROXY_HOPS).toBe(1);
    state.headers = new Headers({ "x-forwarded-for": "203.0.113.1, 2001:DB8::7 " });
    expect(await (await load())()).toBe("ip:2001:db8:0:0::/64");
  });

  it.each([
    ["garbage", "not-an-ip"],
    ["a key-shaped value", "1.2.3.4:rl:join-by-code:x"],
    ["an empty last hop", "198.51.100.7, "],
    ["a host name", "proxy.example"],
    ["an over-long value", "9".repeat(5_000)],
  ])("is ip:unknown for %s in the last hop", async (_label, value) => {
    state.headers = new Headers({ "x-forwarded-for": value });
    expect(await (await load())()).toBe(UNKNOWN_IP_SUBJECT);
  });

  it("is ip:unknown for a non-IP x-real-ip", async () => {
    state.headers = new Headers({ "x-real-ip": "web:rl:*" });
    expect(await (await load())()).toBe(UNKNOWN_IP_SUBJECT);
  });
});

describe("subjectKey", () => {
  it("keeps short subjects of the safe charset", () => {
    expect(subjectKey("guest:usr_abc")).toBe("guest:usr_abc");
    expect(subjectKey("ip:2001:db8::7")).toBe("ip:2001:db8::7");
  });

  it("hashes anything else, so a subject never shapes the key and long ones never collide", () => {
    const long = "guest:" + "a".repeat(100);
    for (const subject of ["", "a b", "x\nweb:rl:*", "ip:{1}", long, `${long}b`]) {
      expect(subjectKey(subject)).toMatch(/^h:[0-9a-f]{64}$/);
    }
    expect(subjectKey(long)).not.toBe(subjectKey(`${long}b`));
  });
});

describe("createWebLimit.code: room-code attempts (#699, #1035, real Redis)", () => {
  const limits: { close(): void }[] = [];
  afterEach(() => limits.splice(0).forEach((l) => l.close()));
  // The app-wide budget is one key for the whole Redis db: each case counts under its own
  // app subject, so parallel files and cases never spend each other's.
  const make = (opts: Parameters<typeof createWebLimit>[0]) => {
    const l = createWebLimit({ appSubject: subject(`app-${randomUUID()}`), ...opts });
    limits.push(l);
    return l;
  };
  /** One client and its own address (`requestSubject()`, `requestIpSubject()`). */
  const who = (s: string, address = `${s}:ip`) => ({ client: s, address });
  const codeBudget = (s: string) => redis.zcard(`${WEB_LIMITER_PREFIX}:rl:lobby-codes:${s}`);
  const otherCode = (i: number) => `ZQX-${String(i).padStart(4, "0")}`;

  it("one (subject, code) pair gets 120 calls per 60 s and charges the code budget once", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const s = subject("class");
    for (let i = 0; i < 120; i++) {
      expect((await limit.code("join-by-code", who(s), "KGB-4821")).ok).toBe(true);
    }
    const refused = await limit.code("join-by-code", who(s), "KGB-4821");
    expect(refused.ok).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect(await codeBudget(s)).toBe(1);
    // The other action keeps its own pair bucket and finds the code already admitted.
    expect((await limit.code("mint-race-token-new-guest", who(s), "KGB-4821")).ok).toBe(true);
    expect(await codeBudget(s)).toBe(1);
    for (const key of await redis.keys(`${WEB_LIMITER_PREFIX}:rl:*:${s}*`)) {
      const ttl = await redis.pttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(60_000);
    }
  });

  it("a subject trying many codes is refused once 20 distinct codes are counted", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const s = subject("cycle");
    for (let i = 0; i < 20; i++) {
      expect((await limit.code("join-by-code", who(s), otherCode(i))).ok).toBe(true);
    }
    expect((await limit.code("join-by-code", who(s), otherCode(20))).ok).toBe(false);
    // A refused code stays refused on retry, by either action.
    expect((await limit.code("join-by-code", who(s), otherCode(20))).ok).toBe(false);
    expect((await limit.code("mint-race-token-new-guest", who(s), otherCode(20))).ok).toBe(false);
    expect((await limit.code("mint-race-token-new-guest", who(s), otherCode(21))).ok).toBe(false);
    // A code admitted earlier in the window still passes.
    expect((await limit.code("join-by-code", who(s), otherCode(3))).ok).toBe(true);
    // Another subject is unaffected.
    expect((await limit.code("join-by-code", who(subject("cycle-2")), otherCode(20))).ok).toBe(
      true,
    );
  });

  it("100 concurrent first calls of one (subject, code) all pass and charge the budget once (#701 C1)", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const s = subject("burst");
    const verdicts = await Promise.all(
      Array.from({ length: 100 }, () => limit.code("join-by-code", who(s), "KGB-4821")),
    );
    expect(verdicts.filter((v) => v.ok)).toHaveLength(100);
    expect(await codeBudget(s)).toBe(1);
  });

  it("concurrent distinct codes admit exactly 20; a refused code stays refused (#701 C2)", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const s = subject("burst-cycle");
    const codes = Array.from({ length: 25 }, (_, i) => otherCode(i));
    const verdicts = await Promise.all(codes.map((c) => limit.code("join-by-code", who(s), c)));
    expect(verdicts.filter((v) => v.ok)).toHaveLength(20);
    expect(await codeBudget(s)).toBe(20);
    const refused = codes.filter((_, i) => !verdicts[i]!.ok);
    const admitted = codes.filter((_, i) => verdicts[i]!.ok);
    for (const c of refused) expect((await limit.code("join-by-code", who(s), c)).ok).toBe(false);
    for (const c of admitted) expect((await limit.code("join-by-code", who(s), c)).ok).toBe(true);
    expect(await codeBudget(s)).toBe(20);
  });

  it("an unparsable code (null) counts against the code budget on every call", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const s = subject("garbage");
    for (let i = 0; i < 20; i++)
      expect((await limit.code("join-by-code", who(s), null)).ok).toBe(true);
    expect((await limit.code("join-by-code", who(s), null)).ok).toBe(false);
    expect((await limit.code("join-by-code", who(s), otherCode(1))).ok).toBe(false);
  });

  it("fails open on a closed port with one warning", async () => {
    const warn = vi.fn();
    const limit = make({ url: `redis://127.0.0.1:${await closedPort()}/0`, nodeEnv: "test", warn });
    for (let i = 0; i < 3; i++) {
      expect((await limit.code("join-by-code", who(subject("down")), otherCode(i))).ok).toBe(true);
      expect((await limit.code("join-by-code", who(subject("down")), null)).ok).toBe(true);
    }
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("without a URL every call is allowed", async () => {
    const limit = make({ url: undefined, nodeEnv: "test" });
    for (let i = 0; i < 30; i++) {
      expect((await limit.code("join-by-code", who(subject("off")), otherCode(i))).ok).toBe(true);
    }
  });

  it("#1035 C8: a class of 100 behind one address opening and reloading one room's page is never refused", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const address = subject("c8-ip");
    // Half the class holds guest cookies (their own client subject), half not (the address).
    const clients = Array.from({ length: 100 }, (_, i) =>
      who(i % 2 ? subject(`c8-${i}`) : address, address),
    );
    for (let reload = 0; reload < 5; reload++) {
      const verdicts = await Promise.all(clients.map((c) => limit.admit(c, "KGB-4821")));
      expect(verdicts.every((v) => v.ok)).toBe(true);
    }
    // The page admission spends the distinct-code budgets only, once for that address and code.
    expect(await ipBudget(address)).toBe(1);
    expect(await codeBudget(address)).toBe(1);
    expect(await redis.exists(`${WEB_LIMITER_PREFIX}:rl:join-by-code:${address}:KGB-4821`)).toBe(0);
  });

  it("#1035 C7: the page admission refuses once the address budget is spent, and a known code still passes", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const address = subject("c7-ip");
    const max = LIMITS["lobby-codes-ip"].max;
    for (let i = 0; i < max; i++) {
      expect((await limit.admit(who(subject(`c7-${i}`), address), otherCode(i))).ok).toBe(true);
    }
    expect((await limit.admit(who(subject("c7-x"), address), otherCode(max))).ok).toBe(false);
    expect((await limit.admit(who(subject("c7-y"), address), otherCode(1))).ok).toBe(true);
    const off = make({ url: undefined, nodeEnv: "test" });
    expect((await off.admit(who(subject("c7-off")), otherCode(1))).ok).toBe(true);
  });

  const ipBudget = (a: string) => redis.zcard(`${WEB_LIMITER_PREFIX}:rl:lobby-codes-ip:${a}`);
  const appBudget = (app: string) => redis.zcard(`${WEB_LIMITER_PREFIX}:rl:lobby-codes-all:${app}`);

  it("#1035 C2: one code spends the client, address and app-wide budgets once each, by any client and action", async () => {
    const app = subject("app-c2");
    const limit = make({ url: redisUrl, nodeEnv: "test", appSubject: app });
    const address = subject("c2-ip");
    for (let c = 0; c < 30; c++) {
      const client = who(subject(`c2-${c}`), address);
      expect((await limit.code("join-by-code", client, "KGB-4821")).ok).toBe(true);
      expect((await limit.code("mint-race-token-new-guest", client, "KGB-4821")).ok).toBe(true);
      expect(await codeBudget(client.client)).toBe(1);
    }
    expect(await ipBudget(address)).toBe(1);
    expect(await appBudget(app)).toBe(1);
    expect((await limit.code("join-by-code", who(subject("c2-x")), "KGB-4821")).ok).toBe(true);
    expect(await appBudget(app)).toBe(1);
    expect((await limit.code("join-by-code", who(subject("c2-x")), otherCode(1))).ok).toBe(true);
    expect(await appBudget(app)).toBe(2);
    for (const key of await redis.keys(`${WEB_LIMITER_PREFIX}:rl:lobby-codes-*:test:${run}:*`)) {
      const ttl = await redis.pttl(key);
      expect(ttl).toBeGreaterThan(0);
      expect(ttl).toBeLessThanOrEqual(60_000);
    }
  });

  it("#1035 C2, C3: many clients from one address are capped by the address budget; another address passes", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const address = subject("c3-ip");
    const max = LIMITS["lobby-codes-ip"].max;
    const perClient = LIMITS["lobby-codes"].max;
    // Each fresh client stays under its own budget; together they reach the address budget.
    let tried = 0;
    for (let c = 0; tried < max; c++) {
      for (let i = 0; i < perClient && tried < max; i++, tried++) {
        const verdict = await limit.code(
          "join-by-code",
          who(subject(`c3-${c}`), address),
          otherCode(tried),
        );
        expect(verdict.ok).toBe(true);
      }
    }
    expect(await ipBudget(address)).toBe(max);
    const fresh = who(subject("c3-fresh"), address);
    const refused = await limit.code("join-by-code", fresh, otherCode(max));
    expect(refused.ok).toBe(false);
    expect(refused.retryAfterMs).toBeGreaterThan(0);
    expect(refused.retryAfterMs).toBeLessThanOrEqual(60_000);
    // Refused by either action, on retry, and for an unparsable code.
    expect((await limit.code("mint-race-token-new-guest", fresh, otherCode(max + 1))).ok).toBe(
      false,
    );
    expect((await limit.code("join-by-code", fresh, otherCode(max))).ok).toBe(false);
    expect((await limit.code("join-by-code", fresh, null)).ok).toBe(false);
    // A code that address already counted still passes, for a new client too.
    expect(
      (await limit.code("join-by-code", who(subject("c3-late"), address), otherCode(3))).ok,
    ).toBe(true);
    // Another address is not throttled.
    expect((await limit.code("join-by-code", who(subject("c3-other")), otherCode(max))).ok).toBe(
      true,
    );
  });

  it("#1035 C2: concurrent distinct codes from one address admit exactly the address budget", async () => {
    const limit = make({ url: redisUrl, nodeEnv: "test" });
    const address = subject("c2-burst-ip");
    const max = LIMITS["lobby-codes-ip"].max;
    const verdicts = await Promise.all(
      Array.from({ length: max + 15 }, (_, i) =>
        limit.code("join-by-code", who(subject(`c2-burst-${i}`), address), otherCode(i)),
      ),
    );
    expect(verdicts.filter((v) => v.ok)).toHaveLength(max);
    expect(await ipBudget(address)).toBe(max);
  });

  it(
    "#1035 C4: the app-wide budget caps distinct codes per minute across addresses",
    { timeout: 30_000 },
    async () => {
      const app = subject("app-c4");
      const limit = make({ url: redisUrl, nodeEnv: "test", appSubject: app, timeoutMs: 10_000 });
      const max = LIMITS["lobby-codes-all"].max;
      const perAddress = LIMITS["lobby-codes"].max; // one client per address, under both budgets
      const attempt = (i: number) =>
        limit.code("join-by-code", who(subject(`c4-${Math.floor(i / perAddress)}`)), otherCode(i));
      for (let start = 0; start < max; start += 250) {
        const batch = Array.from({ length: Math.min(250, max - start) }, (_, k) =>
          attempt(start + k),
        );
        expect((await Promise.all(batch)).every((v) => v.ok)).toBe(true);
      }
      expect(await appBudget(app)).toBe(max);
      // A fresh client on a fresh address, with a new code, is refused by the app-wide budget alone.
      const refused = await limit.code("join-by-code", who(subject("c4-fresh")), "ZQX-9999");
      expect(refused.ok).toBe(false);
      expect(refused.retryAfterMs).toBeGreaterThan(0);
      // A code already counted app-wide still passes for a new client.
      expect((await limit.code("join-by-code", who(subject("c4-late")), otherCode(7))).ok).toBe(
        true,
      );
    },
  );

  it("#1035 C5: Redis down or slow, every budget fails open with one warning", async () => {
    const warn = vi.fn();
    const down = make({ url: `redis://127.0.0.1:${await closedPort()}/0`, nodeEnv: "test", warn });
    const held = await heldRedis();
    limits.push(held);
    const slowWarn = vi.fn();
    const slow = make({ url: held.url, nodeEnv: "test", warn: slowWarn, timeoutMs: 20 });
    for (let i = 0; i < 3; i++) {
      const client = who(subject(`c5-${i}`), subject("c5-ip"));
      expect((await down.code("join-by-code", client, otherCode(i))).ok).toBe(true);
      expect((await down.code("join-by-code", client, null)).ok).toBe(true);
    }
    for (let i = 0; i < 3; i++) {
      expect((await slow.code("join-by-code", who(subject("c5-slow")), otherCode(i))).ok).toBe(
        true,
      );
    }
    expect(warn).toHaveBeenCalledTimes(1);
    expect(slowWarn).toHaveBeenCalledTimes(1);
    held.release();
  });
});
