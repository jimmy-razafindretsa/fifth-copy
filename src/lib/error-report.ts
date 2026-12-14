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
export function cut(s: string, max: number): string {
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

// Text rules shared by the client builder and the route (no lookbehind: older Safari cannot parse it).
/** An absolute URL of any scheme: its userinfo, query and fragment go; `:line:column` stays. */
const ABSOLUTE_URL =
  /\b([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/?#@()]*@)?([^\s?#()"'`]*)(?:[?#][^\s()"'`]*?((?::\d+)*))?(?=[\s()"'`,\]]|$)/gi;
/** A relative URL (`/api/x?code=...`): its query and fragment go. */
const RELATIVE_URL =
  /(^|[\s("'`=,[])(\/[^\s?#()"'`]*)[?#][^\s()"'`]*?((?::\d+)*)(?=[\s()"'`,\]]|$)/g;
/** The dynamic routes (`src/app/<prefix>/[param]`): what follows the prefix is a code or a token. */
const DYNAMIC = "(?:lobby|race|watch|invite|results)";
const PATH_REST = "[^\\s?#()\"'`,\\]]+?((?::\\d+)*)(?=[\\s?#()\"'`,\\]]|$)";
/** A dynamic route right after a URL's origin (any scheme): the rest of the path goes. */
const ABSOLUTE_DYNAMIC = new RegExp(
  `(\\b[a-z][a-z0-9+.-]*:\\/\\/[^\\s/?#()"'\`]*\\/${DYNAMIC}\\/)${PATH_REST}`,
  "gi",
);
/** A relative URL that starts with a dynamic route; `/_next/` script paths never match. */
const RELATIVE_DYNAMIC = new RegExp(`(^|[\\s("'\`=,[])(\\/${DYNAMIC}\\/)${PATH_REST}`, "gi");
const EMAIL = /[a-z0-9._%+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}/gi;
const OCTET = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const IPV4 = new RegExp(`\\b${OCTET}(?:\\.${OCTET}){3}\\b`, "g");
/** A run of hex digits and colons, checked by `isIpv6` (no lookbehind, so the start is captured). */
const IPV6_CANDIDATE = /(^|[^\w:.])([0-9a-f]{0,4}(?::[0-9a-f]{0,4}){2,7})(?![\w:.])/gi;

function isIpv6(s: string): boolean {
  const groups = s.split(":");
  const double = s.split("::").length - 1;
  if (double > 1) return false;
  const filled = groups.filter((g) => g !== "");
  if (filled.some((g) => !/^[0-9a-f]{1,4}$/i.test(g))) return false;
  return double === 1 ? filled.length >= 1 && filled.length <= 7 : groups.length === 8;
}

/**
 * `s` without what a URL or a message can carry about a person: URL userinfo, queries and
 * fragments (any scheme, and relative URLs), the code or token after a dynamic route prefix
 * (`/lobby/[path]`), email addresses and IP addresses.
 */
export function scrubText(s: string): string {
  return s
    .replace(ABSOLUTE_URL, "$1$2$3")
    .replace(RELATIVE_URL, "$1$2$3")
    .replace(ABSOLUTE_DYNAMIC, "$1[path]$2")
    .replace(RELATIVE_DYNAMIC, "$1$2[path]$3")
    .replace(EMAIL, "[email]")
    .replace(IPV4, "[ip]")
    .replace(IPV6_CANDIDATE, (match, head: string, ip: string) =>
      isIpv6(ip) ? `${head}[ip]` : match,
    );
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Adds `segment` and its percent-decoded form to `secrets` (segments under 2 characters are skipped). */
export function addPathSecret(secrets: Set<string>, segment: string): void {
  if (segment.length < 2) return;
  secrets.add(segment);
  try {
    secrets.add(decodeURIComponent(segment));
  } catch {
    // not percent-encoded text: the raw segment is enough
  }
}

/** `s` with every one of `secrets` (path values) replaced by `[path]` whatever its case, then `scrubText`. */
export function scrubSecrets(s: string, secrets: Iterable<string>): string {
  let out = s;
  for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(escapeRegExp(secret), "gi"), "[path]");
  }
  return scrubText(out);
}

/**
 * `s` without what the page's own path could leak: every path segment after the first (a room
 * code, a spectator or invite token) becomes `[path]` whatever its case, then `scrubText`.
 */
function scrub(s: string, pathname: string): string {
  const path = pathname.split(/[?#]/, 1)[0] ?? "";
  const secrets = new Set<string>();
  for (const segment of path.split("/").slice(2)) addPathSecret(secrets, segment);
  return scrubSecrets(s, secrets);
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
