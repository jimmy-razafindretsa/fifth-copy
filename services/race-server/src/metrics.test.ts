import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeClock, createFakeScheduler } from "./clock";
import {
  createMetrics,
  LATE_WARN_MS,
  METRICS_LOG_MS,
  METRICS_WINDOW_MS,
  SLOW_LATE_TICKS,
} from "./metrics";
import { TICK_LATE_MS, TICK_MS } from "./rooms/tick";
import { captureLogs, logLine } from "./testing/logs";

// #422: the race server's in-memory health registry, on the fake clock and scheduler.

afterEach(() => vi.restoreAllMocks());

function setup() {
  const clock = createFakeClock(1_000_000);
  const scheduler = createFakeScheduler(clock);
  const logs = captureLogs();
  const metrics = createMetrics({ clock, scheduler });
  return { clock, scheduler, logs, metrics };
}

const onTime = { intervalMs: TICK_MS, workMs: 1 };

describe("metrics registry (C1)", () => {
  it("exports the late threshold beside TICK_MS and a 20 minute window", () => {
    expect(TICK_LATE_MS).toBe(150);
    expect(METRICS_WINDOW_MS).toBe(20 * 60_000);
    expect(SLOW_LATE_TICKS).toBe(10);
  });

  it("reports p95 and max of the tick interval and work time, and the late count", () => {
    const { metrics, clock } = setup();
    // 100 ticks: 94 at 100 ms, 5 at 140 ms, 1 at 400 ms -> p95 = 140, max = 400, late = 1.
    for (let i = 0; i < 100; i++) {
      const intervalMs = i < 94 ? 100 : i < 99 ? 140 : 400;
      metrics.tick("lob", { intervalMs, workMs: i < 95 ? 0.4 : 3 });
      clock.advance(intervalMs);
    }
    const s = metrics.snapshot();
    expect(s.tick).toEqual({ p95Ms: 140, maxMs: 400, late: 1 });
    expect(s.work.maxMs).toBe(3);
    expect(s.work.p95Ms).toBeLessThanOrEqual(1);
  });

  it("counts a tick as late only above TICK_LATE_MS", () => {
    const { metrics } = setup();
    metrics.tick("lob", { intervalMs: TICK_LATE_MS, workMs: 0 });
    expect(metrics.snapshot().tick.late).toBe(0);
    metrics.tick("lob", { intervalMs: TICK_LATE_MS + 1, workMs: 0 });
    expect(metrics.snapshot().tick.late).toBe(1);
  });

  it("counts rejected payloads and reports the desks-flush duration to Redis", () => {
    const { metrics } = setup();
    metrics.invalid();
    metrics.invalid();
    for (let i = 0; i < 19; i++) metrics.redisWrite(2);
    metrics.redisWrite(35.5);
    const s = metrics.snapshot();
    expect(s.invalid).toBe(2);
    expect(s.redis).toEqual({ p95Ms: 2, maxMs: 35.5 });
  });

  it("is empty before any sample: zeros, not slow", () => {
    const { metrics } = setup();
    expect(metrics.load()).toEqual({
      sockets: 0,
      spectators: 0,
      tick: { p95Ms: 0, maxMs: 0, late: 0 },
      redis: { p95Ms: 0, maxMs: 0 },
      invalid: 0,
      slow: false,
    });
  });

  it("reads rooms, typist sockets and spectator sockets at call time", () => {
    const { metrics } = setup();
    let gauges = { rooms: 2, sockets: 7, spectators: 1 };
    metrics.sockets(() => gauges);
    expect(metrics.snapshot()).toMatchObject({ rooms: 2, sockets: 7, spectators: 1 });
    gauges = { rooms: 1, sockets: 3, spectators: 0 };
    expect(metrics.load()).toMatchObject({ sockets: 3, spectators: 0 });
    expect(metrics.snapshot().rooms).toBe(1);
  });

  it("forgets samples older than the window", () => {
    const { metrics, clock } = setup();
    metrics.tick("lob", { intervalMs: 900, workMs: 5 });
    metrics.invalid();
    metrics.redisWrite(50);
    clock.advance(METRICS_WINDOW_MS - 60_000);
    expect(metrics.snapshot().tick.maxMs).toBe(900);
    clock.advance(60_000);
    const s = metrics.snapshot();
    expect(s.tick).toEqual({ p95Ms: 0, maxMs: 0, late: 0 });
    expect(s.invalid).toBe(0);
    expect(s.redis.maxMs).toBe(0);
  });
});

describe("slow flag (C4)", () => {
  it("ten late ticks set slow; twenty minutes without one clear it", () => {
    const { metrics, clock } = setup();
    for (let i = 0; i < SLOW_LATE_TICKS - 1; i++) {
      metrics.tick("lob", { intervalMs: 200, workMs: 0 });
      clock.advance(200);
    }
    expect(metrics.load().slow).toBe(false);
    metrics.tick("lob", { intervalMs: 200, workMs: 0 });
    expect(metrics.load().slow).toBe(true);
    // On-time ticks for twenty minutes: the late ones age out.
    const end = clock.now() + METRICS_WINDOW_MS;
    while (clock.now() < end) {
      clock.advance(1_000);
      metrics.tick("lob", onTime);
    }
    expect(metrics.load()).toMatchObject({ slow: false, tick: { late: 0 } });
  });

  it("a room that stops leaves no entry behind", () => {
    const { metrics } = setup();
    for (let i = 0; i < 50; i++) metrics.tick(`lob${i}`, { intervalMs: 300, workMs: 0 });
    expect(metrics.rooms()).toBe(50);
    for (let i = 0; i < 50; i++) metrics.forget(`lob${i}`);
    expect(metrics.rooms()).toBe(0);
    // Counts stay (they are per window, not per room).
    expect(metrics.load().tick.late).toBe(50);
  });
});

describe("log lines (C5)", () => {
  it("writes one metrics line every 60 s while a room runs, none once it stopped", () => {
    const { metrics, clock, scheduler, logs } = setup();
    metrics.sockets(() => ({ rooms: 1, sockets: 4, spectators: 1 }));
    clock.advance(5 * METRICS_LOG_MS);
    expect(logs.byMsg("metrics")).toHaveLength(0);

    metrics.tick("lob", onTime);
    metrics.redisWrite(3);
    metrics.invalid();
    clock.advance(METRICS_LOG_MS - 1);
    expect(logs.byMsg("metrics")).toHaveLength(0);
    clock.advance(1);
    expect(logs.byMsg("metrics")).toEqual([
      logLine("info", "metrics", {
        rooms: 1,
        running: 1,
        sockets: 4,
        spectators: 1,
        tickP95Ms: TICK_MS,
        tickMaxMs: TICK_MS,
        tickLate: 0,
        workP95Ms: 1,
        workMaxMs: 1,
        redisP95Ms: 3,
        redisMaxMs: 3,
        invalid: 1,
        slow: false,
      }),
    ]);
    clock.advance(METRICS_LOG_MS);
    expect(logs.byMsg("metrics")).toHaveLength(2);

    metrics.forget("lob");
    clock.advance(3 * METRICS_LOG_MS);
    expect(logs.byMsg("metrics")).toHaveLength(2);
    expect(scheduler.armed()).toBe(0);

    // A new room starts the line again.
    metrics.tick("lob2", onTime);
    clock.advance(METRICS_LOG_MS);
    expect(logs.byMsg("metrics")).toHaveLength(3);
    metrics.close();
    expect(scheduler.armed()).toBe(0);
  });

  it("a late tick warns with lobby and interval, at most once per room per 10 s", () => {
    const { metrics, clock, logs } = setup();
    metrics.tick("lobA", { intervalMs: 220, workMs: 0 });
    expect(logs.byMsg("tick.late")).toEqual([
      logLine("warn", "tick.late", { lobby: "lobA", intervalMs: 220 }),
    ]);
    for (let i = 0; i < 20; i++) {
      clock.advance(200);
      metrics.tick("lobA", { intervalMs: 200, workMs: 0 });
    }
    // 4 s later: still one line for lobA; another room warns on its own.
    metrics.tick("lobB", { intervalMs: 160, workMs: 0 });
    expect(logs.byMsg("tick.late").map((l) => l.lobby)).toEqual(["lobA", "lobB"]);
    clock.advance(LATE_WARN_MS);
    metrics.tick("lobA", { intervalMs: 300, workMs: 0 });
    expect(logs.byMsg("tick.late")).toHaveLength(3);
    // On-time ticks never warn.
    clock.advance(LATE_WARN_MS);
    metrics.tick("lobA", onTime);
    expect(logs.byMsg("tick.late")).toHaveLength(3);
  });
});
