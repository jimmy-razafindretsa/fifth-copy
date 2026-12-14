import type { RaceEvent, Snapshot } from "@fifth-copy/protocol";
import { PROTOCOL_VERSION } from "@fifth-copy/protocol";
import type { Clock, Scheduler, TimerHandle } from "../clock";
import type { DesksState, RoomRuntime } from "./desks-state";
import { collectSnapshot, diffRanks, raceElapsed } from "./live-rank";
import { logger } from "../logger";

/** Snapshot period (ADR 0006 point 4: 10 Hz). */
export const TICK_MS = 100;
/** A tick is late when it fires more than this after the room's previous one (#422 metrics). */
export const TICK_LATE_MS = 150;
/** With nothing to flush, how often a running room's hash is checked for a Redis loss (#204). */
export const LOST_PROBE_MS = 1_000;

export type TickEmit = {
  /** To everyone in the room. */
  room(lobbyId: string, event: "snapshot", payload: Snapshot): void;
  room(lobbyId: string, event: "event", payload: RaceEvent): void;
  /** To the sockets of one desk (a user's tabs share it). */
  desk(lobbyId: string, desk: number, payload: RaceEvent): void;
};

/** What the ticker reports to the health registry (#422, `metrics.ts` implements it). */
export type TickMetrics = {
  tick(lobbyId: string, sample: { intervalMs: number; workMs: number }): void;
  redisWrite(ms: number): void;
  forget(lobbyId: string): void;
};

/**
 * One extra step of a running room's tick, run before the mirror flush and the snapshot so what it
 * changes (through `desksState.set`) is in that very tick's snapshot and terminal check. Never run
 * on the final tick of `finish`: the ranking is already decided. Synchronous, Redis-free.
 */
export type TickStep = (runtime: RoomRuntime, now: number) => void;

export type Ticker = {
  /** Starts the room's 10 Hz loop at GO; the runtime must be open. */
  start(lobbyId: string): void;
  /** One last tick (snapshot and events, no end check), then stop: called as the race ends. */
  finish(lobbyId: string): void;
  /** Stops the loop without a tick (room closed). */
  stop(lobbyId: string): void;
  /** Stops every loop (shutdown). */
  close(): void;
};

/**
 * The room's tick (ARCHITECTURE 7.3, 7.9): every `TICK_MS` on the injected scheduler it mirrors the
 * dirty desks to Redis (one MULTI), emits the full `snapshot`, then the events of the rank diff:
 * `overtake`/`passed` to the two desks, `new-leader` and `finished { place }` to the room. A desk
 * that turned terminal triggers `onTerminal` (the lifecycle ends the race when all are). Extension
 * point: `steps` (idle #183; bonuses #190) run first in every tick but the final one.
 * A flush that finds the room hash gone (#204: Redis loss) stops the loop and calls `onLost` once.
 */
export function createTicker({
  desksState,
  clock,
  scheduler,
  emit,
  onTerminal,
  steps = [],
  onLost = () => {},
  metrics,
}: {
  desksState: DesksState;
  clock: Clock;
  scheduler: Scheduler;
  emit: TickEmit;
  onTerminal: (lobbyId: string) => void;
  steps?: readonly TickStep[];
  /** The room's keys are gone mid-race (#204); the loop is already stopped. */
  onLost?: (lobbyId: string, raceId: string) => void;
  /**
   * Health numbers (#422): each scheduled tick's interval and work time, each flush that reached
   * Redis. Recorded synchronously in memory: no await and no Redis call on the tick path.
   */
  metrics?: TickMetrics;
}): Ticker {
  type Loop = {
    handle: TimerHandle | null;
    ranks: number[];
    announced: Set<number>;
    probedAt: number;
    /** When the previous scheduled tick ran (GO for the first): the interval's origin. */
    tickedAt: number;
  };
  const loops = new Map<string, Loop>();
  const v = PROTOCOL_VERSION;

  function tick(lobbyId: string, loop: Loop, final: boolean) {
    const runtime = desksState.get(lobbyId);
    if (!runtime) return stop(lobbyId);
    const now = clock.now();
    if (!final) for (const step of steps) step(runtime, now);
    const probe = now - loop.probedAt >= LOST_PROBE_MS;
    if (probe) loop.probedAt = now;
    // Only a flush with dirty desks or a probe due talks to Redis; the others are no sample.
    const writes = probe || runtime.dirty.size > 0;
    desksState.flush(lobbyId, { probe }).then(
      ({ lost }) => {
        if (writes) metrics?.redisWrite(clock.now() - now);
        if (!lost || loops.get(lobbyId) !== loop) return;
        stop(lobbyId);
        logger.error("room lost", { lobby: lobbyId });
        onLost(lobbyId, runtime.raceId);
      },
      (err: unknown) => logger.error("desks flush failed", { lobby: lobbyId, err }),
    );

    const { snapshot, ranking } = collectSnapshot(runtime, raceElapsed(runtime, now));
    emit.room(lobbyId, "snapshot", snapshot);

    const { overtakes, newLeader } = diffRanks(loop.ranks, snapshot.ranks);
    loop.ranks = snapshot.ranks;
    for (const { desk, passed } of overtakes) {
      emit.desk(lobbyId, desk, { v, kind: "overtake", desk, passed });
      emit.desk(lobbyId, passed, { v, kind: "passed", desk: passed, by: desk });
    }
    if (newLeader !== null) emit.room(lobbyId, "event", { v, kind: "new-leader", desk: newLeader });

    let terminal = false;
    for (const { desk, status, place } of ranking) {
      if (status === "typing" || status === "line-cut" || loop.announced.has(desk)) continue;
      loop.announced.add(desk);
      terminal = true;
      if (status === "finished") emit.room(lobbyId, "event", { v, kind: "finished", desk, place });
    }
    if (terminal && !final) onTerminal(lobbyId);
  }

  function schedule(lobbyId: string, loop: Loop) {
    loop.handle = scheduler.setTimeout(() => {
      if (loops.get(lobbyId) !== loop) return;
      if (desksState.get(lobbyId)?.phase !== "running") return stop(lobbyId);
      schedule(lobbyId, loop);
      const at = clock.now();
      const intervalMs = at - loop.tickedAt;
      loop.tickedAt = at;
      try {
        tick(lobbyId, loop, false);
      } catch (err) {
        logger.error("tick failed", { lobby: lobbyId, err });
      }
      // A tick that stopped its own loop (runtime gone, room lost) is not recorded.
      if (loops.get(lobbyId) === loop) {
        metrics?.tick(lobbyId, { intervalMs, workMs: clock.now() - at });
      }
    }, TICK_MS);
  }

  function stop(lobbyId: string) {
    const loop = loops.get(lobbyId);
    if (loop?.handle) scheduler.clear(loop.handle);
    loops.delete(lobbyId);
    metrics?.forget(lobbyId);
  }

  return {
    start(lobbyId) {
      stop(lobbyId);
      const runtime = desksState.get(lobbyId);
      if (!runtime) return;
      // Baseline: the order at GO (every desk at zero, by desk), so the first pass is an event.
      const loop: Loop = {
        handle: null,
        ranks: collectSnapshot(runtime, 0).snapshot.ranks,
        announced: new Set(),
        probedAt: clock.now(),
        tickedAt: clock.now(),
      };
      loops.set(lobbyId, loop);
      schedule(lobbyId, loop);
    },

    finish(lobbyId) {
      const loop = loops.get(lobbyId);
      if (!loop) return;
      try {
        tick(lobbyId, loop, true);
      } catch (err) {
        logger.error("tick failed", { lobby: lobbyId, err });
      }
      stop(lobbyId);
    },

    stop,

    close() {
      for (const lobbyId of [...loops.keys()]) stop(lobbyId);
    },
  };
}
