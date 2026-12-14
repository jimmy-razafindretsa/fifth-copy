import type { Logger } from "./logger";
import { cut, scrubText } from "./scrub";

/**
 * The race server's crash handler (ADR 0028, #421): an uncaught exception or an unhandled
 * rejection writes one `error.report` line, then the process exits with code 1, as Node does
 * without a handler; Railway restarts it (ADR 0019) and the restart voids its running rooms
 * (ADR 0008). The same rule as `src/server/error-report.ts` and `src/worker/crash.ts`, copied
 * because the race server never imports `src/`; `scripts/log-contract.test.ts` pins the parity.
 */
export const ERROR_LIMITS = { name: 100, message: 300, stack: 2000 } as const;

export type ErrorReportFields = {
  source: "race-server";
  name: string;
  message: string;
  stack?: string;
};

function read<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/** Name, message and stack of an `Error` from any realm (duck typed); anything else is `NonError`. */
function errorParts(thrown: unknown): { name: string; message: string; stack?: string } {
  if (typeof thrown === "object" && thrown !== null) {
    const e = thrown as { name?: unknown; message?: unknown; stack?: unknown };
    const isError = read(() => thrown instanceof Error, false);
    const name = read(() => e.name, undefined);
    const message = read(() => e.message, undefined);
    if (isError || (typeof name === "string" && typeof message === "string")) {
      const stack = read(() => e.stack, undefined);
      return {
        name: typeof name === "string" && name ? name : "Error",
        message: typeof message === "string" ? message : "",
        stack: typeof stack === "string" ? stack : undefined,
      };
    }
  }
  return { name: "NonError", message: read(() => String(thrown), "") };
}

/** The `error.report` fields of `thrown`: cut to 100/300/2000 characters and scrubbed. Never throws. */
export function errorReportFields(thrown: unknown): ErrorReportFields {
  try {
    const clean = (s: string, max: number) => cut(scrubText(cut(s, 2 * max)), max);
    const parts = errorParts(thrown);
    const out: ErrorReportFields = {
      source: "race-server",
      name: clean(parts.name, ERROR_LIMITS.name),
      message: clean(parts.message, ERROR_LIMITS.message),
    };
    if (parts.stack) out.stack = clean(parts.stack, ERROR_LIMITS.stack);
    return out;
  } catch {
    return { source: "race-server", name: "NonError", message: "" };
  }
}

/** The handler, with the logger and `exit` injected: report, then exit 1. Never throws. */
export function createCrashHandler(deps: {
  log: Pick<Logger, "error">;
  exit: (code: number) => void;
}): (thrown: unknown) => void {
  return (thrown) => {
    try {
      deps.log.error("error.report", { ...errorReportFields(thrown) });
    } catch {
      // stderr closed or a broken logger: still exit, as Node would
    }
    deps.exit(1);
  };
}

export type CrashProcess = {
  on: (
    event: "uncaughtException" | "unhandledRejection",
    listener: (e: unknown) => void,
  ) => unknown;
  exit: (code: number) => void;
};

/** Installs the handler for both events on `proc` (the entry point passes `process`). */
export function installCrashHandlers(proc: CrashProcess, log: Pick<Logger, "error">): void {
  const crash = createCrashHandler({ log, exit: (code) => proc.exit(code) });
  proc.on("uncaughtException", crash);
  proc.on("unhandledRejection", crash);
}
