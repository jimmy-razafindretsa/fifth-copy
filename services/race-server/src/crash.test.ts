import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createCrashHandler, errorReportFields, installCrashHandlers } from "./crash";
import { createLogger, type LogLevel } from "./logger";

// #421 C3, C5: the race server's crash handlers write one `error.report` line, then exit 1.
type Line = Record<string, unknown>;
const RELEASE = "0123456789abcdef0123456789abcdef01234567";
const ROOT = path.resolve(__dirname, "..");

function captured() {
  const lines: { level: LogLevel; line: Line }[] = [];
  const log = createLogger({
    release: () => RELEASE,
    nodeEnv: () => "production",
    now: () => Date.UTC(2026, 11, 14),
    sink: (level, line) => lines.push({ level, line: JSON.parse(line) as Line }),
  });
  return { log, lines };
}

class FakeProcess extends EventEmitter {
  exits: number[] = [];
  exit = (code: number) => void this.exits.push(code);
}

describe("C3 race-server crash handlers", () => {
  it.each(["uncaughtException", "unhandledRejection"] as const)(
    "%s writes one error.report line, then exits 1",
    (event) => {
      const { log, lines } = captured();
      const proc = new FakeProcess();
      installCrashHandlers(proc, log);
      proc.emit(event, new TypeError("bad snapshot for http://x.test/lobby/ABCD?code=ABCD"));

      expect(lines).toHaveLength(1);
      const [{ level, line }] = lines as [{ level: LogLevel; line: Line }];
      expect(level).toBe("error");
      expect(line).toMatchObject({
        level: "error",
        msg: "error.report",
        service: "race-server",
        source: "race-server",
        release: RELEASE,
        name: "TypeError",
        message: "bad snapshot for http://x.test/lobby/[path]",
      });
      expect(typeof line.stack).toBe("string");
      expect(JSON.stringify(line)).not.toContain("ABCD");
      expect(proc.exits).toEqual([1]);
    },
  );

  it("cuts the message to 300 and the stack to 2000 characters", () => {
    const err = new Error("m".repeat(5000));
    err.stack = `Error: ${"s".repeat(9000)}`;
    const f = errorReportFields(err);
    expect(f.message).toHaveLength(300);
    expect(f.stack).toHaveLength(2000);
  });

  it("the real process exits non-zero after the line, as Node does without a handler", () => {
    const script = [
      'import { installCrashHandlers } from "./src/crash.ts";',
      'import { configureLogger, logger } from "./src/logger.ts";',
      'configureLogger({ release: "rel-1", nodeEnv: "production" });',
      "installCrashHandlers(process, logger);",
      'setTimeout(() => { throw new Error("tick failed"); }, 0);',
    ].join("\n");
    const run = spawnSync(path.resolve(ROOT, "../../node_modules/.bin/tsx"), ["--eval", script], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 30_000,
    });
    expect(run.status).toBe(1);
    const reports = run.stderr
      .split("\n")
      .filter((l) => l.startsWith("{"))
      .map((l) => JSON.parse(l) as Line);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({
      msg: "error.report",
      source: "race-server",
      release: "rel-1",
      name: "Error",
      message: "tick failed",
    });
    expect(run.stdout).toBe("");
  });
});

describe("ADR 0028: errors whose message may hold input are logged by name only", () => {
  it("a ZodError keeps its name and stack frames, not its message", () => {
    const err = new Error('[{ "input": "typed-by-a-student" }]');
    err.name = "ZodError";
    err.stack = `ZodError: ${err.message}\n    at parse (/app/dist/main.js:9:1)`;
    const fields = errorReportFields(err);
    expect(JSON.stringify(fields)).not.toContain("typed-by-a-student");
    expect(fields).toEqual({
      source: "race-server",
      name: "ZodError",
      message: "[omitted: may hold input]",
      stack: "    at parse (/app/dist/main.js:9:1)",
    });
  });
});

describe("C5 non-Error values; the handler never throws", () => {
  it.each([
    ["a string", "z".repeat(900), "z".repeat(300)],
    ["null", null, "null"],
    ["an object", { roomCode: "ABCD" }, "[object Object]"],
    ["a number", 42, "42"],
  ])("%s is NonError with a message cut to 300", (_label, thrown, message) => {
    const { log, lines } = captured();
    const exits: number[] = [];
    createCrashHandler({ log, exit: (c) => exits.push(c) })(thrown);
    expect(lines[0]!.line).toMatchObject({ msg: "error.report", name: "NonError", message });
    expect(lines[0]!.line).not.toHaveProperty("stack");
    expect(exits).toEqual([1]);
  });

  it("hostile values and a throwing logger do not escape", () => {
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
    }) as unknown;
    expect(errorReportFields(hostile)).toEqual({
      source: "race-server",
      name: "NonError",
      message: "",
    });
    expect(errorReportFields(getters)).toMatchObject({ name: "Error" });
    const exits: number[] = [];
    const crash = createCrashHandler({
      log: {
        error: () => {
          throw new Error("stderr closed");
        },
      },
      exit: (c) => exits.push(c),
    });
    expect(() => crash(new Error("x"))).not.toThrow();
    expect(exits).toEqual([1]);
  });
});
