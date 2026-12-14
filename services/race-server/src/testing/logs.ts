import { expect, vi } from "vitest";

/**
 * Test helper (#1007): every line the race server's logger writes to the console, parsed, with the
 * console method that wrote it. `logger.ts` is the only console writer (ADR 0028), so this sees all.
 */
export type LogLine = Record<string, unknown> & { level: string; msg: string };

export function captureLogs() {
  const lines: (LogLine & { method: string })[] = [];
  for (const method of ["log", "debug", "info", "warn", "error"] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      try {
        lines.push({ ...(JSON.parse(args.map(String).join(" ")) as LogLine), method });
      } catch {
        // Not a log line (e.g. a library's own warning).
      }
    });
  }
  return {
    lines,
    /** The lines with this `msg`, without the `method` key. */
    byMsg: (msg: string): LogLine[] =>
      lines
        .filter((l) => l.msg === msg)
        .map(
          (l) => Object.fromEntries(Object.entries(l).filter(([k]) => k !== "method")) as LogLine,
        ),
  };
}

/** The full expected line: the given level, msg and fields plus the required `time`, `service` and `release`. */
export const logLine = (level: string, msg: string, fields: Record<string, unknown> = {}) => ({
  level,
  time: expect.any(String),
  msg,
  service: "race-server",
  release: null,
  ...fields,
});
