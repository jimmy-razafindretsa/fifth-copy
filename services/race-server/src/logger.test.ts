import { afterEach, describe, expect, it, vi } from "vitest";
import { configureLogger, createLogger, logger, MAX_ERROR, type LogLevel } from "./logger";

// #1007: the race server's logger follows ADR 0028 (line shape, levels, errors, redaction).
type Line = Record<string, unknown>;
const NOW = Date.UTC(2026, 11, 14, 3, 4, 5, 678);

function captured(opts: { release?: string | null; nodeEnv?: string } = {}) {
  const lines: { level: LogLevel; line: Line }[] = [];
  const log = createLogger({
    release: () => opts.release ?? null,
    nodeEnv: () => opts.nodeEnv ?? "production",
    now: () => NOW,
    sink: (level, line) => lines.push({ level, line: JSON.parse(line) as Line }),
  });
  return { log, lines };
}

/** Lines the default `logger` writes to the console, per console method. */
function consoleLines() {
  const out: { method: string; line: Line }[] = [];
  for (const method of ["log", "debug", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      out.push({ method, line: JSON.parse(args.map(String).join(" ")) as Line });
    });
  }
  return out;
}

afterEach(() => {
  vi.restoreAllMocks();
  configureLogger({ release: null, nodeEnv: "production" });
});

describe("C2 line shape", () => {
  it("every line has level, time, msg, service race-server and release", () => {
    const { log, lines } = captured({ release: "abc123" });
    log.info("joined", { lobby: "lob_1", desk: 2 });
    expect(lines).toEqual([
      {
        level: "info",
        line: {
          level: "info",
          time: "2026-12-14T03:04:05.678Z",
          msg: "joined",
          service: "race-server",
          release: "abc123",
          lobby: "lob_1",
          desk: 2,
        },
      },
    ]);
  });

  it("release is null when RAILWAY_GIT_COMMIT_SHA is unset", () => {
    const { log, lines } = captured();
    log.info("m");
    expect(lines[0]!.line.release).toBeNull();
  });

  it("the default logger takes release from configureLogger (main.ts passes RAILWAY_GIT_COMMIT_SHA)", () => {
    const out = consoleLines();
    logger.info("race-server listening", { port: 4000 });
    configureLogger({ release: "deadbeef", nodeEnv: "production" });
    logger.info("race-server listening", { port: 4000 });
    expect(out.map((o) => o.line.release)).toEqual([null, "deadbeef"]);
    expect(out[1]!.line).toMatchObject({
      level: "info",
      time: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
      msg: "race-server listening",
      service: "race-server",
      port: 4000,
    });
  });

  it("a room-scoped logger binds lobby to every line, and the base logger is unchanged", () => {
    const { log, lines } = captured();
    const room = log.with({ lobby: "lob_9" });
    room.warn("outbox retry", { attempt: 1 });
    room.with({ desk: 3 }).info("resumed");
    log.info("plain");
    expect(lines.map((l) => l.line.lobby)).toEqual(["lob_9", "lob_9", undefined]);
    expect(lines[1]!.line.desk).toBe(3);
  });

  it("a field cannot override the required fields", () => {
    const { log, lines } = captured({ release: "r" });
    log.info("m", { level: "error", time: "t", msg: "x", service: "web", release: "y", k: 1 });
    expect(lines[0]!.line).toMatchObject({
      level: "info",
      msg: "m",
      service: "race-server",
      release: "r",
      k: 1,
    });
    expect(lines[0]!.line.time).toBe("2026-12-14T03:04:05.678Z");
  });
});

describe("C3 levels and sinks", () => {
  it("one line of each level: info and debug to stdout, warn and error to stderr", () => {
    const out = consoleLines();
    configureLogger({ release: null, nodeEnv: "development" });
    logger.debug("d");
    logger.info("joined");
    logger.warn("outbox retry");
    logger.error("tick failed");
    expect(out.map((o) => [o.method, o.line.level, o.line.msg])).toEqual([
      ["debug", "debug", "d"],
      ["info", "info", "joined"],
      ["warn", "warn", "outbox retry"],
      ["error", "error", "tick failed"],
    ]);
  });

  it("debug is written only in development", () => {
    const { log, lines } = captured({ nodeEnv: "production" });
    log.debug("d");
    expect(lines).toEqual([]);
    const dev = captured({ nodeEnv: "development" });
    dev.log.debug("d");
    expect(dev.lines).toHaveLength(1);
  });
});

describe("C5 errors as fields", () => {
  it("an Error is written as its name and message, never the object or its stack", () => {
    const { log, lines } = captured();
    const err = Object.assign(new TypeError("bad thing"), { password: "p", url: "redis://x" });
    log.error("tick failed", { lobby: "l", err });
    expect(lines[0]!.line.err).toBe("TypeError: bad thing");
    expect(JSON.stringify(lines[0]!.line)).not.toContain("redis://x");
    expect(JSON.stringify(lines[0]!.line)).not.toContain(" at ");
  });

  it("the message is cut to 300 characters", () => {
    const { log, lines } = captured();
    log.error("m", { cause: new Error("x".repeat(1000)) });
    const text = lines[0]!.line.cause as string;
    expect(MAX_ERROR).toBe(300);
    expect(text).toHaveLength(300);
    expect(text.startsWith("Error: xxx")).toBe(true);
  });

  it("an error under a forbidden name, or holding a JWT, is still redacted", () => {
    const { log, lines } = captured();
    const jwt =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEiLCJleHAiOjE3MDAwMDAwMDB9.Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0";
    log.error("m", { tokenError: new Error("x"), err: new Error(`bad ${jwt}`) });
    expect(lines[0]!.line).toMatchObject({ tokenError: "[redacted]", err: "[redacted]" });
  });

  it("a thrown string stays a string; any other object is redacted whole", () => {
    const { log, lines } = captured();
    log.warn("m", { err: "plain", obj: { a: 1 }, arr: [1], big: BigInt(1) });
    expect(lines[0]!.line).toMatchObject({
      err: "plain",
      obj: "[redacted]",
      arr: "[redacted]",
      big: "[redacted]",
    });
  });
});
