import { errorReportFields, type ServerErrorSource } from "@/server/error-report";

/**
 * The crash handler of a server process (ADR 0028, #421): an uncaught exception or an unhandled
 * rejection writes one `error.report` line, then the process exits with code 1, as Node does
 * without a handler, so Railway restarts it (ADR 0019). The logger and `exit` are injected.
 * A failing job is not a crash: the scheduler catches it and records it in `JobRun`.
 */
export type CrashLogger = {
  error: (msg: string, fields?: Record<string, string | number | boolean | null>) => void;
};

export function createCrashHandler(deps: {
  log: CrashLogger;
  exit: (code: number) => void;
  source: ServerErrorSource;
}): (thrown: unknown) => void {
  return (thrown) => {
    try {
      deps.log.error("error.report", { ...errorReportFields(thrown, deps.source) });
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

/** Installs the handler for both events on `proc`. */
export function installCrashHandlers(proc: CrashProcess, log: CrashLogger): void {
  const crash = createCrashHandler({ log, exit: (code) => proc.exit(code), source: "worker" });
  proc.on("uncaughtException", crash);
  proc.on("unhandledRejection", crash);
}
