/**
 * The browser error report (#1009, ADR 0028): what the client reporter sends to `POST /api/errors`.
 * Pure and dependency free, so the root layout's client leaf ships no zod (ADR 0025) and a later
 * error boundary can build the same payload. The route's zod schema reads the limits below.
 *
 * Privacy: the report holds the error and the screen family only. A path can hold a room code
 * (`/lobby/<code>`) or a spectator token (`/watch/<token>`), so only its first segment is kept.
 */

export const ERROR_REPORT_LIMITS = {
  /** Largest accepted request body, in bytes. */
  body: 4096,
  name: 100,
  message: 300,
  stack: 2000,
  /** Longest first path segment kept in `screen`. */
  segment: 32,
  /** Reports one page load sends at most. */
  perPage: 5,
} as const;

/** One path segment: what `screen` may be. */
export const SCREEN_PATTERN = /^\/[a-z0-9-]{0,32}$/;

export type ErrorReportKind = "error" | "unhandledrejection";

export type ErrorReport = {
  kind: ErrorReportKind;
  name: string;
  message: string;
  stack?: string;
  screen: string;
};

/** The parts of a DOM `ErrorEvent` the report reads. */
export type ErrorEventLike = { error?: unknown; message?: string };

/** `s` cut to `max` UTF-16 code units, without a lone high surrogate at the end. */
function cut(s: string, max: number): string {
  if (s.length <= max) return s;
  const head = s.slice(0, max);
  return /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head;
}

/**
 * The screen family of `pathname`: its first segment, lower-cased (`/lobby/ABCD` -> `/lobby`).
 * A segment that is not a plain route name (encoded, too long, other characters) gives `/`.
 */
export function screenOf(pathname: string): string {
  const path = pathname.split(/[?#]/, 1)[0] ?? "";
  const segment = (path.split("/")[1] ?? "").toLowerCase();
  const screen = `/${segment}`;
  return segment.length <= ERROR_REPORT_LIMITS.segment && SCREEN_PATTERN.test(screen)
    ? screen
    : "/";
}

function text(value: unknown): string {
  try {
    return String(value);
  } catch {
    return "";
  }
}

/** Error-like: an `Error` from any realm, read by duck typing. */
function errorParts(value: unknown): { name: string; message: string; stack?: string } | null {
  if (typeof value !== "object" || value === null) return null;
  const e = value as { name?: unknown; message?: unknown; stack?: unknown };
  if (!(value instanceof Error) && (typeof e.name !== "string" || typeof e.message !== "string")) {
    return null;
  }
  return {
    name: typeof e.name === "string" && e.name ? e.name : "Error",
    message: typeof e.message === "string" ? e.message : "",
    stack: typeof e.stack === "string" ? e.stack : undefined,
  };
}

/** A URL's query string or fragment inside a string (a stack frame), keeping its `:line:column`. */
const URL_TAIL = /(\bhttps?:\/\/[^\s?#()]*)[?#][^\s()]*?((?::\d+)*)(?=[\s()]|$)/g;

/**
 * `s` without what the page's own path could leak: every path segment after the first (a room
 * code, a spectator or invite token) becomes `[path]`, and URLs lose their query and fragment.
 */
function scrub(s: string, pathname: string): string {
  const path = pathname.split(/[?#]/, 1)[0] ?? "";
  const secrets = new Set<string>();
  for (const segment of path.split("/").slice(2)) {
    if (segment.length < 2) continue;
    secrets.add(segment);
    try {
      secrets.add(decodeURIComponent(segment));
    } catch {
      // not percent-encoded text: the raw segment is enough
    }
  }
  let out = s.replace(URL_TAIL, "$1$2");
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join("[path]");
  }
  return out;
}

function report(
  kind: ErrorReportKind,
  parts: { name: string; message: string; stack?: string },
  pathname: string,
): ErrorReport {
  // cut before the scrub too, so a huge message costs a bounded amount of work
  const clean = (s: string, max: number) => cut(scrub(cut(s, 2 * max), pathname), max);
  const out: ErrorReport = {
    kind,
    name: clean(parts.name, ERROR_REPORT_LIMITS.name),
    message: clean(parts.message, ERROR_REPORT_LIMITS.message),
    screen: screenOf(pathname),
  };
  if (parts.stack) out.stack = clean(parts.stack, ERROR_REPORT_LIMITS.stack);
  return out;
}

/** The report of a window `error` event on `pathname`. */
export function reportFromErrorEvent(event: ErrorEventLike, pathname: string): ErrorReport {
  const parts = errorParts(event.error) ?? { name: "Error", message: event.message ?? "" };
  return report("error", parts, pathname);
}

/** The report of an `unhandledrejection` with `reason` on `pathname`; a non-`Error` is `NonError`. */
export function reportFromRejection(reason: unknown, pathname: string): ErrorReport {
  const parts = errorParts(reason) ?? { name: "NonError", message: text(reason) };
  return report("unhandledrejection", parts, pathname);
}

/**
 * A per-page-load gate: true for a report to send. An identical name and message pass once, and at
 * most `ERROR_REPORT_LIMITS.perPage` reports pass in all.
 */
export function createReportGate(max: number = ERROR_REPORT_LIMITS.perPage) {
  const seen = new Set<string>();
  return (r: ErrorReport): boolean => {
    const key = `${r.name}\n${r.message}`;
    if (seen.size >= max || seen.has(key)) return false;
    seen.add(key);
    return true;
  };
}
