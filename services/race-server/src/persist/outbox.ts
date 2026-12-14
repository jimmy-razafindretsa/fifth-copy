import type { Redis } from "ioredis";
import type { Clock, Scheduler, TimerHandle } from "../clock";
import { OUTBOX_TTL_S, OUTBOXES_KEY, outboxKey } from "../rooms/keys";
import { logger } from "../logger";
import { newRequestId } from "../request-id";

/** First retry delay; doubled per failure up to `OUTBOX_MAX_DELAY_MS`. */
export const OUTBOX_FIRST_DELAY_MS = 1_000;
export const OUTBOX_MAX_DELAY_MS = 60_000;

/** Delay before retry `attempt` (0-based): 1 s, 2 s, 4 s ... capped at 60 s. */
export const retryDelayMs = (attempt: number) =>
  Math.min(OUTBOX_FIRST_DELAY_MS * 2 ** Math.min(attempt, 30), OUTBOX_MAX_DELAY_MS);

export type Outbox = {
  /**
   * Stores the entries of `id` (`RPUSH outbox:<id>`, `SADD outboxes <id>`, both with
   * `OUTBOX_TTL_S`, one MULTI), then sends them. Rejects only when Redis refuses the write.
   */
  enqueue(id: string, entries: readonly unknown[]): Promise<void>;
  /** Re-sends every entry of every id listed in `outboxes` (boot, after a restart). */
  drain(): Promise<void>;
  /**
   * Sends the entries of `id` now (#897: a start delivers the room's host transfer first): waits for
   * a write or send of `id` in flight, skips its backoff wait, then resolves `true` once nothing of
   * `id` is left, `false` if a send failed (the id keeps its retries, as after any failure). Rejects
   * only when Redis does.
   */
  flush(id: string): Promise<boolean>;
  /** Cancels every pending retry; an in-flight send finishes but schedules nothing. */
  close(): void;
};

type Pending = {
  attempt: number;
  since: number;
  running: boolean;
  timer?: TimerHandle;
  /** The run in flight while `running` (`flush` waits for it). */
  job?: Promise<void>;
  /**
   * The request id of the entry at the head of the list (#1008): every retry of that delivery sends
   * it; the next entry gets a fresh one. Process memory only: a delivery resumed after a restart gets
   * a new id (the entries' stored form is unchanged).
   */
  head?: { raw: string; requestId: string };
};

/** What `send` receives beside the entry: the delivery's request id, the same on every retry. */
export type SendContext = { requestId: string };

/**
 * The durable send queue of ADR 0008 ("Write path at race end"): generic over its entries, which
 * `send` receives parsed from JSON, with the delivery's request id (#1008), and acknowledges with `true` (any other outcome, a rejection
 * included, is a failure). One id's entries go out one at a time, oldest first; an acknowledged
 * entry leaves the list (`LREM`), a failure retries the id after `retryDelayMs` on the injected
 * scheduler, for up to `OUTBOX_TTL_S` on the clock (then the id is dropped, logged). The keys
 * outlive a restart: `drain` resumes them. Logs ids and attempts only, never an entry.
 */
export function createOutbox({
  redis,
  clock,
  scheduler,
  send,
}: {
  redis: Redis;
  clock: Clock;
  scheduler: Scheduler;
  send: (entry: unknown, context: SendContext) => Promise<boolean>;
}): Outbox {
  const pending = new Map<string, Pending>();
  /** Each id's last `enqueue` write, settled either way (`flush` waits for it). */
  const writes = new Map<string, Promise<unknown>>();
  let closed = false;

  async function forget(id: string) {
    pending.delete(id);
    await redis.multi().del(outboxKey(id)).srem(OUTBOXES_KEY, id).exec();
  }

  function retry(id: string, p: Pending) {
    if (closed) return;
    if (clock.now() - p.since >= OUTBOX_TTL_S * 1000) {
      logger.error("outbox gave up", { id, attempts: p.attempt + 1 });
      void forget(id).catch(() => undefined);
      return;
    }
    const delay = retryDelayMs(p.attempt);
    p.attempt += 1;
    logger.warn("outbox retry", { id, attempt: p.attempt, delayMs: delay });
    p.timer = scheduler.setTimeout(() => {
      p.timer = undefined;
      void pump(id);
    }, delay);
  }

  /** Sends the id's entries until the list is empty (true) or one fails (false). */
  async function run(id: string, p: Pending): Promise<boolean> {
    const key = outboxKey(id);
    for (;;) {
      if (closed) return true;
      const raw = await redis.lindex(key, 0);
      if (raw === null) {
        await redis.srem(OUTBOXES_KEY, id);
        pending.delete(id);
        return true;
      }
      let entry: unknown;
      try {
        entry = JSON.parse(raw);
      } catch {
        // Never written by this queue: it can never be sent.
        logger.warn("outbox dropped unreadable entry", { id });
        await redis.lrem(key, 1, raw);
        continue;
      }
      if (p.head?.raw !== raw) p.head = { raw, requestId: newRequestId() };
      const ok = await send(entry, { requestId: p.head.requestId }).catch(() => false);
      if (!ok) return false;
      await redis.lrem(key, 1, raw);
      p.head = undefined;
      p.attempt = 0;
    }
  }

  async function pump(id: string): Promise<void> {
    if (closed) return;
    let p = pending.get(id);
    if (!p) {
      p = { attempt: 0, since: clock.now(), running: false };
      pending.set(id, p);
    }
    // Already sending, or waiting for its backoff: that run owns the id.
    if (p.running || p.timer) return;
    p.running = true;
    p.job = (async () => {
      let done = false;
      try {
        done = await run(id, p);
      } catch (err) {
        if (!closed) logger.error("outbox redis failed", { id, err });
      } finally {
        p.running = false;
      }
      if (!done) retry(id, p);
    })();
    await p.job;
  }

  return {
    async enqueue(id, entries) {
      if (entries.length === 0) return;
      const key = outboxKey(id);
      const write = redis
        .multi()
        .rpush(key, ...entries.map((e) => JSON.stringify(e)))
        .expire(key, OUTBOX_TTL_S)
        .sadd(OUTBOXES_KEY, id)
        .expire(OUTBOXES_KEY, OUTBOX_TTL_S)
        .exec();
      const settled = write.catch(() => undefined);
      writes.set(id, settled);
      void settled.then(() => {
        if (writes.get(id) === settled) writes.delete(id);
      });
      const results = await write;
      if (!results) throw new Error(`outbox ${id}: transaction aborted`);
      for (const [err] of results) if (err) throw err;
      void pump(id);
    },

    async drain() {
      const ids = await redis.smembers(OUTBOXES_KEY);
      if (ids.length) logger.info("outbox drain", { ids: ids.length });
      await Promise.all(ids.map((id) => pump(id)));
    },

    async flush(id) {
      await writes.get(id);
      for (let p = pending.get(id); p?.running; p = pending.get(id)) await p.job;
      if (closed) return false;
      const p = pending.get(id);
      if (p?.timer) {
        scheduler.clear(p.timer);
        p.timer = undefined;
      }
      await pump(id);
      return !closed && (await redis.exists(outboxKey(id))) === 0;
    },

    close() {
      closed = true;
      for (const p of pending.values()) if (p.timer) scheduler.clear(p.timer);
      pending.clear();
    },
  };
}
