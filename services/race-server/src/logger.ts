/**
 * The race server's structured logger (ADR 0028, ARCHITECTURE 10), the only writer of race-server
 * log lines: one JSON object per line with `level`, `time`, `msg`, `service: "race-server"` and
 * `release`, plus flat scalar fields. It repeats the web logger's rule (`src/server/logger.ts`)
 * because the race server never imports `src/` (ADR 0005, 0006); `scripts/log-contract.test.ts`
 * runs one case table against both `redact` functions so the two copies cannot drift.
 */
export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogScalar = string | number | boolean | null | undefined;
/**
 * Field values are flat scalars (ADR 0028). An `Error` (or anything a `catch` hands over) may be
 * passed as is: it is written as `Name: message`, cut to 300 characters, never as the object; any
 * other object, array or bigint is written as "[redacted]".
 */
export type LogFields = Record<string, unknown>;

/** The seam (ADR 0028), the same shape as the web's: a sink can change without touching call sites. */
export type Logger = {
  debug: (msg: string, fields?: LogFields) => void;
  info: (msg: string, fields?: LogFields) => void;
  warn: (msg: string, fields?: LogFields) => void;
  error: (msg: string, fields?: LogFields) => void;
  /** A logger whose lines carry `fields` too (e.g. `lobby`, `requestId`); this one is unchanged. */
  with: (fields: LogFields) => Logger;
};

// ADR 0028 "Forbidden fields", the same lists as src/server/logger.ts (pinned by scripts/log-contract.test.ts).
// Stems match anywhere in a field name (`passwordHash`, `raceToken`).
export const FORBIDDEN_STEMS = [
  "pass",
  "secret",
  "token",
  "cookie",
  "authorization",
  "hash",
  "credential",
  "email",
  "signature",
  "nonce",
] as const;
// Generic words match only as the whole trailing word run (`clientIp`, `typedText`), never inside a
// word (`zip`, `context`) nor as a qualifier of another noun (`textId`, `keystrokeCount`).
export const FORBIDDEN_TRAILING_NAMES = [
  "ip",
  "body",
  "query",
  "text",
  "keystroke",
  "keystrokes",
] as const;
// Specific names match as a whole word run anywhere in the name (`usernameNormalized`, `roomCodeInput`).
export const FORBIDDEN_WORD_NAMES = [
  "username",
  "typistName",
  "recoveryCode",
  "resetCode",
  "roomCode",
  "fileKey",
  "ipAddress",
  "ipAddr",
  "ipv4",
  "ipv6",
  "forwardedFor",
  "remoteAddr",
  "remoteAddress",
  "userAgent",
  "providerAccountId",
  "avatarBytes",
] as const;
export const FORBIDDEN_NAMES = [...FORBIDDEN_WORD_NAMES, ...FORBIDDEN_TRAILING_NAMES] as const;

const STEM_RE = new RegExp(FORBIDDEN_STEMS.join("|"), "i");
const lower = (names: readonly string[]) => new Set(names.map((n) => n.toLowerCase()));
const TRAILING = lower(FORBIDDEN_TRAILING_NAMES);
const ANYWHERE = lower(FORBIDDEN_WORD_NAMES);

/** Strings are cut to this length (ADR 0028: a stack at most 2000 characters). */
export const MAX_STRING = 2000;
/** An error message is cut to this length (ADR 0028). */
export const MAX_ERROR = 300;
/** A JWT anywhere in a string: three base64url segments, the first two at least 16 characters. */
const JWT_RE = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]+/;
const REDACTED = "[redacted]";
const REQUIRED = new Set(["level", "time", "msg", "service", "release"]);

function words(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

/** True when ADR 0028 forbids a field of this name. */
export function isForbiddenField(name: string): boolean {
  if (STEM_RE.test(name)) return true;
  const w = words(name);
  for (let i = 0; i < w.length; i++) {
    for (let j = i + 1; j <= w.length; j++) {
      const run = w.slice(i, j).join("");
      if (ANYWHERE.has(run) || (j === w.length && TRAILING.has(run))) return true;
    }
  }
  return false;
}

/**
 * DEL and C1 controls, the line and paragraph separators, the bidi controls and marks, the zero-width
 * space and the BOM: JSON.stringify keeps them raw,
 * and they break or reorder a line when the log is read. Written as `\\uXXXX` text instead.
 */
const UNSAFE_CHARS =
  /[\u007f-\u009f\u061c\u200b\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g;
const escapeChar = (c: string) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`;

/** Flat scalars only (ADR 0028): an object, array, `Error` or bigint that reaches here is redacted whole. */
function cleanValue(value: unknown): LogScalar {
  if (value === null || value === undefined) return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value !== "string") return REDACTED;
  if (JWT_RE.test(value)) return REDACTED;
  const text = value.replace(UNSAFE_CHARS, escapeChar);
  return text.length > MAX_STRING ? text.slice(0, MAX_STRING) : text;
}

/** Forbidden field names, JWT-shaped strings and non-scalar values become "[redacted]"; long strings are cut. */
export function redact(fields: LogFields): Record<string, LogScalar> {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      isForbiddenField(key) ? REDACTED : cleanValue(value),
    ]),
  );
}

/** An `Error` field as `Name: message` (at most 300 characters), never the object or its stack. */
function errorsAsText(fields: LogFields): LogFields {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [
      key,
      value instanceof Error ? `${value.name}: ${value.message}`.slice(0, MAX_ERROR) : value,
    ]),
  );
}

export type LoggerConfig = {
  release: () => string | null;
  nodeEnv: () => string;
  /** The current time in ms since the epoch (injected so tests pin `time`). */
  now: () => number;
  sink: (level: LogLevel, line: string) => void;
};

/** Builds a logger; `release` and `nodeEnv` are read per line so `configureLogger` applies at once. */
export function createLogger(config: LoggerConfig, bound: LogFields = {}): Logger {
  const write = (level: LogLevel, msg: string, fields: LogFields = {}) => {
    // debug lines are for local development only.
    if (level === "debug" && config.nodeEnv() !== "development") return;
    const extra = Object.entries(redact(errorsAsText({ ...bound, ...fields }))).filter(
      ([k]) => !REQUIRED.has(k),
    );
    const line = {
      level,
      time: new Date(config.now()).toISOString(),
      msg,
      service: "race-server",
      release: config.release(),
      ...Object.fromEntries(extra),
    };
    config.sink(level, JSON.stringify(line));
  };
  return {
    debug: (msg, fields) => write("debug", msg, fields),
    info: (msg, fields) => write("info", msg, fields),
    warn: (msg, fields) => write("warn", msg, fields),
    error: (msg, fields) => write("error", msg, fields),
    with: (fields) => createLogger(config, { ...bound, ...fields }),
  };
}

const settings = { release: null as string | null, nodeEnv: "production" };

/** The entry point (`main.ts`) calls this once after `parseEnv()`: `RAILWAY_GIT_COMMIT_SHA` and `NODE_ENV`. */
export function configureLogger(next: { release: string | null; nodeEnv: string }): void {
  settings.release = next.release;
  settings.nodeEnv = next.nodeEnv;
}

// stdout for debug and info, stderr for warn and error (ADR 0028).
const CONSOLE_SINK: Record<LogLevel, (line: string) => void> = {
  debug: (line) => console.debug(line),
  info: (line) => console.info(line),
  warn: (line) => console.warn(line),
  error: (line) => console.error(line),
};

export const logger: Logger = createLogger({
  release: () => settings.release,
  nodeEnv: () => settings.nodeEnv,
  now: () => Date.now(),
  sink: (level, line) => CONSOLE_SINK[level](line),
});
