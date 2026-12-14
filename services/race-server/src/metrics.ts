/**
 * The race server's own health numbers (#422, ARCHITECTURE 7.9, 10): one in-memory registry that
 * the tick, the socket edge and the desks mirror report into, read by `GET /health` (`load`) and by
 * one `metrics` log line a minute while a room runs. No metrics backend and no dependency (ADR
 * 0028): Railway monitors cannot alert on a log query, so the `slow` flag in `/health` is what an
 * external check reads (#1010).
 *
 * Pure apart from the injected clock, scheduler and logger. Memory is bounded: the sliding window is
 * a ring of `WINDOW_SLOTS` one-minute slots, each holding fixed-bin histograms (p95 is the upper edge
 * of the bin it falls in, exact to 1 ms below 256 ms), and the only per-room state is the late-tick
 * warning throttle, dropped by `forget` when the room's loop stops.
 *
 * Extension point: a recorder is a named function (`tick`, `invalid`, `redisWrite`, `sockets`); a
 * new measure is one recorder plus one field of `MetricsSnapshot`.
 */
import type { Clock, Scheduler, TimerHandle } from "./clock";
import { logger, type Logger } from "./logger";
import { TICK_LATE_MS, type TickMetrics } from "./rooms/tick";

/** The sliding window every count and percentile covers. */
export const METRICS_WINDOW_MS = 20 * 60_000;
const SLOT_MS = 60_000;
const WINDOW_SLOTS = METRICS_WINDOW_MS / SLOT_MS;
/** Late ticks within the window that make the server `slow` (#1010 alerts on it). */
export const SLOW_LATE_TICKS = 10;
/** Period of the `metrics` log line while at least one room runs. */
export const METRICS_LOG_MS = 60_000;
/** At most one `tick.late` warning per room in this period. */
export const LATE_WARN_MS = 10_000;

/** The `load` block of `GET /health`: numbers and one boolean, never an id, code or name (C3). */
export type Load = {
  /** Typist sockets open on this process. */
  sockets: number;
  /** Spectator sockets open on this process. */
  spectators: number;
  /** Interval between two ticks of the same room, and how many exceeded `TICK_LATE_MS`. */
  tick: { p95Ms: number; maxMs: number; late: number };
  /** Duration of the desks flush to Redis. */
  redis: { p95Ms: number; maxMs: number };
  /** Inbound payloads rejected (schema failures and rate-limit refusals). */
  invalid: number;
  /** At least `SLOW_LATE_TICKS` late ticks within the window. */
  slow: boolean;
};

/** The load of a server with nothing recorded (and `/health` without a registry). */
export const EMPTY_LOAD: Load = {
  sockets: 0,
  spectators: 0,
  tick: { p95Ms: 0, maxMs: 0, late: 0 },
  redis: { p95Ms: 0, maxMs: 0 },
  invalid: 0,
  slow: false,
};

/** Everything the registry knows; `load()` is its public subset. */
export type MetricsSnapshot = Load & {
  /** Live rooms (the registry's count). */
  rooms: number;
  /** Rooms whose tick loop runs on this process. */
  running: number;
  /** Work time of one tick (steps, flush scheduling, snapshot, events). */
  work: { p95Ms: number; maxMs: number };
};

export type Gauges = { rooms: number; sockets: number; spectators: number };

export type Metrics = TickMetrics & {
  /** One scheduled tick of `lobbyId`: time since its previous tick and the tick's own work time. */
  tick(lobbyId: string, sample: { intervalMs: number; workMs: number }): void;
  /** The room's loop stopped: its per-room state goes. */
  forget(lobbyId: string): void;
  /** One rejected inbound payload. */
  invalid(): void;
  /** One desks flush to Redis took `ms`. */
  redisWrite(ms: number): void;
  /** Installs the reader of rooms and sockets, called at read time. */
  sockets(read: () => Gauges): void;
  load(): Load;
  snapshot(): MetricsSnapshot;
  /** Rooms with per-room state (tests: no growth per room). */
  rooms(): number;
  /** Stops the periodic line (shutdown). */
  close(): void;
};

// Histogram bins: 1 ms wide below 256 ms, 16 ms wide up to ~4.3 s, the last bin open-ended.
const FINE = 256;
const COARSE = 16;
const BINS = 512;
const binOf = (ms: number) =>
  ms <= 0
    ? 0
    : ms < FINE
      ? Math.ceil(ms)
      : Math.min(BINS - 1, FINE + Math.ceil((ms - FINE) / COARSE));
const upperOf = (bin: number) => (bin < FINE ? bin : FINE + (bin - FINE) * COARSE);

type Histogram = { bins: Uint32Array; n: number; max: number };
const histogram = (): Histogram => ({ bins: new Uint32Array(BINS), n: 0, max: 0 });
const record = (h: Histogram, ms: number) => {
  h.bins[binOf(ms)]! += 1;
  h.n += 1;
  if (ms > h.max) h.max = ms;
};

type Slot = {
  minute: number;
  interval: Histogram;
  work: Histogram;
  redis: Histogram;
  late: number;
  invalid: number;
};

const round = (ms: number) => Math.round(ms * 10) / 10;

/** p95 and max over several histograms of the same series. */
function summarise(hs: Histogram[]): { p95Ms: number; maxMs: number } {
  const n = hs.reduce((sum, h) => sum + h.n, 0);
  if (n === 0) return { p95Ms: 0, maxMs: 0 };
  const max = Math.max(...hs.map((h) => h.max));
  const rank = Math.ceil(n * 0.95);
  let seen = 0;
  for (let bin = 0; bin < BINS; bin++) {
    for (const h of hs) seen += h.bins[bin]!;
    if (seen >= rank) return { p95Ms: round(Math.min(upperOf(bin), max)), maxMs: round(max) };
  }
  return { p95Ms: round(max), maxMs: round(max) };
}

export function createMetrics({
  clock,
  scheduler,
  log = logger,
}: {
  clock: Clock;
  scheduler: Scheduler;
  log?: Pick<Logger, "info" | "warn">;
}): Metrics {
  const slots: (Slot | undefined)[] = Array.from({ length: WINDOW_SLOTS });
  /** Per running room: when it last warned `tick.late` (null: never). */
  const rooms = new Map<string, { warnedAt: number | null }>();
  let read: () => Gauges = () => ({ rooms: 0, sockets: 0, spectators: 0 });
  let timer: TimerHandle | null = null;

  const minuteNow = () => Math.floor(clock.now() / SLOT_MS);
  /** The current minute's slot, reset when the ring comes round to it. */
  const current = (): Slot => {
    const minute = minuteNow();
    const i = minute % WINDOW_SLOTS;
    let slot = slots[i];
    if (slot?.minute !== minute) {
      slot = {
        minute,
        interval: histogram(),
        work: histogram(),
        redis: histogram(),
        late: 0,
        invalid: 0,
      };
      slots[i] = slot;
    }
    return slot;
  };
  const live = () => {
    const minute = minuteNow();
    return slots.filter((s): s is Slot => !!s && minute - s.minute < WINDOW_SLOTS);
  };

  const snapshot = (): MetricsSnapshot => {
    const window = live();
    const gauges = read();
    const late = window.reduce((sum, s) => sum + s.late, 0);
    return {
      rooms: gauges.rooms,
      running: rooms.size,
      sockets: gauges.sockets,
      spectators: gauges.spectators,
      tick: { ...summarise(window.map((s) => s.interval)), late },
      work: summarise(window.map((s) => s.work)),
      redis: summarise(window.map((s) => s.redis)),
      invalid: window.reduce((sum, s) => sum + s.invalid, 0),
      slow: late >= SLOW_LATE_TICKS,
    };
  };

  // One line a minute while a room runs: flat scalar fields (ADR 0028).
  const every = () => {
    timer = scheduler.setTimeout(() => {
      timer = null;
      if (rooms.size === 0) return;
      const s = snapshot();
      log.info("metrics", {
        rooms: s.rooms,
        running: s.running,
        sockets: s.sockets,
        spectators: s.spectators,
        tickP95Ms: s.tick.p95Ms,
        tickMaxMs: s.tick.maxMs,
        tickLate: s.tick.late,
        workP95Ms: s.work.p95Ms,
        workMaxMs: s.work.maxMs,
        redisP95Ms: s.redis.p95Ms,
        redisMaxMs: s.redis.maxMs,
        invalid: s.invalid,
        slow: s.slow,
      });
      every();
    }, METRICS_LOG_MS);
  };
  const stopTimer = () => {
    if (timer) scheduler.clear(timer);
    timer = null;
  };

  return {
    tick(lobbyId, { intervalMs, workMs }) {
      let room = rooms.get(lobbyId);
      if (!room) {
        rooms.set(lobbyId, (room = { warnedAt: null }));
        if (!timer) every();
      }
      const slot = current();
      record(slot.interval, intervalMs);
      record(slot.work, workMs);
      if (intervalMs <= TICK_LATE_MS) return;
      slot.late += 1;
      const now = clock.now();
      if (room.warnedAt !== null && now - room.warnedAt < LATE_WARN_MS) return;
      room.warnedAt = now;
      log.warn("tick.late", { lobby: lobbyId, intervalMs: round(intervalMs) });
    },
    forget(lobbyId) {
      rooms.delete(lobbyId);
      if (rooms.size === 0) stopTimer();
    },
    invalid() {
      current().invalid += 1;
    },
    redisWrite(ms) {
      record(current().redis, ms);
    },
    sockets(reader) {
      read = reader;
    },
    load() {
      const { sockets, spectators, tick, redis, invalid, slow } = snapshot();
      return { sockets, spectators, tick, redis, invalid, slow };
    },
    snapshot,
    rooms: () => rooms.size,
    close() {
      rooms.clear();
      stopTimer();
    },
  };
}
