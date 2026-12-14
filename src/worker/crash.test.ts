import "dotenv/config";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPrismaClient } from "@/server/db-client";
import { logger, setLogService } from "@/server/logger";
import { createCrashHandler } from "./crash";
import type { Job } from "./job";
import { createPgAdvisoryLocks } from "./locks";
import { runWorker } from "./main";
import { createScheduler, type Scheduler } from "./scheduler";

// #421 C4, C5: the worker's crash handlers over the real logger, a fake process and, for the job
// half, the real scheduler on the test database (ADR 0003).
vi.mock("@/env", () => ({
  env: {
    NODE_ENV: "test",
    DATABASE_URL: "postgresql://unused/db",
    RAILWAY_GIT_COMMIT_SHA: "fedcba9876543210fedcba9876543210fedcba98",
  },
}));
vi.mock("@/server/db", () => ({ db: {} }));

// eslint-disable-next-line no-restricted-properties
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
const RELEASE = "fedcba9876543210fedcba9876543210fedcba98";

class FakeProcess extends EventEmitter {
  exits: number[] = [];
  exit = (code: number) => void this.exits.push(code);
}

const idle: Scheduler = {
  tick: async () => undefined,
  start: () => undefined,
  stop: async () => undefined,
};
const workerLog = { info: logger.info, error: logger.error };

let lines: string[];
let spies: ReturnType<typeof vi.spyOn>[];
beforeEach(() => {
  setLogService("worker");
  lines = [];
  spies = (["debug", "info", "warn", "error"] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation((line: unknown) => void lines.push(String(line))),
  );
});
afterEach(() => {
  spies.forEach((s) => s.mockRestore());
  setLogService("web");
});

const reports = () =>
  lines
    .map((l) => JSON.parse(l) as Record<string, unknown>)
    .filter((l) => l.msg === "error.report");

describe("C4 worker crash handlers", () => {
  it.each(["uncaughtException", "unhandledRejection"] as const)(
    "%s writes one error.report line, then exits 1",
    (event) => {
      const proc = new FakeProcess();
      runWorker({ scheduler: idle, proc, close: async () => undefined, log: workerLog });
      const err = new RangeError("pool exhausted at postgresql://user:pw@db.internal:5432/app?x=1");
      proc.emit(event, err);

      expect(reports()).toHaveLength(1);
      const [line] = reports();
      expect(line).toMatchObject({
        level: "error",
        service: "worker",
        source: "worker",
        release: RELEASE,
        name: "RangeError",
      });
      expect(line!.message).toBe("pool exhausted at postgresql://db.internal:5432/app");
      expect(typeof line!.stack).toBe("string");
      expect(proc.exits).toEqual([1]);
    },
  );

  it("C5 a non-Error is NonError with a message cut to 300; the handler never throws", () => {
    const exits: number[] = [];
    const crash = createCrashHandler({
      log: workerLog,
      exit: (c) => exits.push(c),
      source: "worker",
    });
    crash("z".repeat(900));
    crash(null);
    crash({ a: 1 });
    const throwing = createCrashHandler({
      log: {
        error: () => {
          throw new Error("stderr closed");
        },
      },
      exit: (c) => exits.push(c),
      source: "worker",
    });
    expect(() => throwing(new Error("x"))).not.toThrow();
    const r = reports();
    expect(r.map((l) => l.name)).toEqual(["NonError", "NonError", "NonError"]);
    expect((r[0]!.message as string).length).toBe(300);
    expect(r.map((l) => l.message).slice(1)).toEqual(["null", "[object Object]"]);
    expect(exits).toEqual([1, 1, 1, 1]);
  });
});

describe.skipIf(!testDatabaseUrl)(
  "C4 a failing job is not a crash (needs TEST_DATABASE_URL)",
  () => {
    it("records FAILED in JobRun, writes no error.report and does not exit", async () => {
      const db = createPrismaClient(testDatabaseUrl!);
      const locks = createPgAdvisoryLocks(testDatabaseUrl!);
      const name = `t${randomUUID().slice(0, 8)}-crash`;
      try {
        const bad: Job = {
          name,
          every: { minutes: 1 },
          run: async () => {
            throw new Error("boom");
          },
        };
        const scheduler = createScheduler({ db, locks, jobs: [bad], log: workerLog });
        const proc = new FakeProcess();
        runWorker({
          scheduler: { ...scheduler, start: () => undefined },
          proc,
          close: async () => undefined,
          log: workerLog,
        });
        await scheduler.tick();

        const rows = await db.jobRun.findMany({ where: { name } });
        expect(rows.map((r) => [r.status, r.error])).toEqual([["FAILED", "boom"]]);
        expect(reports()).toEqual([]);
        expect(proc.exits).toEqual([]);
      } finally {
        await db.jobRun.deleteMany({ where: { name } });
        await locks.close();
        await db.$disconnect();
      }
    });
  },
);
