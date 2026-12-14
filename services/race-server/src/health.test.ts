import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "@fifth-copy/protocol";
import { createHealthHandler, healthBody } from "./health";
import { createFakeClock, createFakeScheduler } from "./clock";
import { createMetrics, SLOW_LATE_TICKS, type Load } from "./metrics";

describe("race-server health", () => {
  it("reports ok while not draining and carries engine and protocol versions", () => {
    const body = healthBody({ rooms: 2, draining: false });
    expect(body.ok).toBe(true);
    expect(body.rooms).toBe(2);
    expect(body.engine).toMatch(/^\d+\.\d+\.\d+$/);
    expect(body.protocol).toBeGreaterThan(0);
  });
  it("names the commit it runs (#718 C2): Railway's commit when given, null otherwise", () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    expect(healthBody({ rooms: 0, draining: false, commit: sha }).commit).toBe(sha);
    expect(healthBody({ rooms: 0, draining: false, commit: null }).commit).toBeNull();
    expect(healthBody({ rooms: 0, draining: false }).commit).toBeNull();
  });
  it("reports not ok while draining so the load balancer stops sending new rooms", () => {
    expect(healthBody({ rooms: 0, draining: true }).ok).toBe(false);
  });
});

describe("race-server health handler (C7)", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  async function boot(source: {
    rooms: () => number;
    draining: () => boolean;
    commit?: string | null;
    load?: () => Load;
  }) {
    server = createServer(createHealthHandler(source));
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it("reports rooms from the live source on every request", async () => {
    let rooms = 30;
    const base = await boot({ rooms: () => rooms, draining: () => false });
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, rooms: 30, draining: false });
    rooms = 29;
    expect(await (await fetch(`${base}/health`)).json()).toMatchObject({ rooms: 29 });
  });

  it("answers 503 while draining and 404 elsewhere", async () => {
    const base = await boot({ rooms: () => 1, draining: () => true });
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, rooms: 1, draining: true });
    expect((await fetch(`${base}/nope`)).status).toBe(404);
  });

  it("#718 C2 adds commit beside protocol, engine, rooms and draining; status codes unchanged", async () => {
    const sha = "0123456789abcdef0123456789abcdef01234567";
    const base = await boot({ rooms: () => 0, draining: () => false, commit: sha });
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(
      ["commit", "draining", "engine", "load", "ok", "protocol", "rooms", "service"].sort(),
    );
    expect(body).toMatchObject({ commit: sha, protocol: PROTOCOL_VERSION, ok: true });
  });
});

describe("race-server health load (#422)", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((done) => (server ? server.close(() => done()) : done())));

  function slowMetrics() {
    const clock = createFakeClock(1_000_000);
    const metrics = createMetrics({ clock, scheduler: createFakeScheduler(clock) });
    metrics.sockets(() => ({ rooms: 3, sockets: 12, spectators: 2 }));
    for (let i = 0; i < SLOW_LATE_TICKS; i++) {
      metrics.tick(`lobby-${i}`, { intervalMs: 200, workMs: 1 });
      clock.advance(200);
    }
    metrics.invalid();
    metrics.redisWrite(4);
    return metrics;
  }

  async function boot(draining: boolean) {
    const metrics = slowMetrics();
    server = createServer(
      createHealthHandler({ rooms: () => 3, draining: () => draining, load: metrics.load }),
    );
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", done));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  it("C2: adds load (sockets, spectators, tick, redis, invalid, slow); a slow server still answers 200", async () => {
    const base = await boot(false);
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ ok: true, service: "race-server", rooms: 3, draining: false });
    expect(body.load).toEqual({
      sockets: 12,
      spectators: 2,
      tick: { p95Ms: 200, maxMs: 200, late: SLOW_LATE_TICKS },
      redis: { p95Ms: 4, maxMs: 4 },
      invalid: 1,
      slow: true,
    });
  });

  it("C2: the status code follows draining only, never load", async () => {
    const base = await boot(true);
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(503);
    expect(((await res.json()) as { load: Load }).load.slow).toBe(true);
  });

  it("C3: load holds numbers and one boolean only, under this exact key set", async () => {
    const base = await boot(false);
    const { load } = (await (await fetch(`${base}/health`)).json()) as { load: Load };
    const leaves: [string, unknown][] = [];
    const walk = (prefix: string, value: unknown) => {
      if (value && typeof value === "object") {
        for (const [k, v] of Object.entries(value)) walk(prefix ? `${prefix}.${k}` : k, v);
      } else leaves.push([prefix, value]);
    };
    walk("", load);
    expect(leaves.map(([k]) => k).sort()).toEqual(
      [
        "invalid",
        "redis.maxMs",
        "redis.p95Ms",
        "slow",
        "sockets",
        "spectators",
        "tick.late",
        "tick.maxMs",
        "tick.p95Ms",
      ].sort(),
    );
    for (const [key, value] of leaves) {
      expect(typeof value, key).toBe(key === "slow" ? "boolean" : "number");
    }
    // The lobby ids the ticks were recorded under never reach the body.
    expect(JSON.stringify(load)).not.toContain("lobby");
  });

  it("healthBody without a load source reports an empty, not-slow load", () => {
    expect(healthBody({ rooms: 0, draining: false }).load).toEqual({
      sockets: 0,
      spectators: 0,
      tick: { p95Ms: 0, maxMs: 0, late: 0 },
      redis: { p95Ms: 0, maxMs: 0 },
      invalid: 0,
      slow: false,
    });
  });
});
