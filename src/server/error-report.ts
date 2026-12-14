import { addPathSecret, cut, scrubSecrets } from "@/lib/error-report";

/**
 * Server error reports (ADR 0028, #421): an unhandled error of the web server or the worker becomes
 * one `error` line `msg: "error.report"`. This module only builds the fields, so it is pure and
 * takes no logger: the callers (`src/instrumentation.ts`, `src/worker/crash.ts`) pass the logger in,
 * and a later sink is a change behind the logger, not here. The race server keeps a copy of the
 * same rule (`services/race-server/src/crash.ts`), pinned by `scripts/log-contract.test.ts`.
 */
export type ServerErrorSource = "web" | "worker";

export const SERVER_ERROR_LIMITS = { name: 100, message: 300, stack: 2000 } as const;

export type ErrorReportFields = {
  source: ServerErrorSource;
  name: string;
  message: string;
  stack?: string;
};

/** `fn()`, or `fallback` when reading throws (a hostile getter or proxy). */
function read<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function text(value: unknown): string {
  return read(() => String(value), "");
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
  return { name: "NonError", message: text(thrown) };
}

/**
 * ADR 0028: "a message or stack that may hold input (a zod error, a SQL error) is logged by its
 * name and code only". A zod or Prisma error's message lists the input it rejected (a Prisma
 * validation error prints the query's arguments), so its message is dropped and its stack keeps
 * only the `at` frames (V8 starts a stack with `name: message`).
 */
const INPUT_ERROR = /^(?:\$?ZodError|Prisma\w*Error)$/;
export const INPUT_OMITTED = "[omitted: may hold input]";

function withoutInput(parts: { name: string; message: string; stack?: string }): {
  name: string;
  message: string;
  stack?: string;
} {
  if (!INPUT_ERROR.test(parts.name)) return parts;
  const frames = (parts.stack ?? "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .join("\n");
  return { name: parts.name, message: INPUT_OMITTED, stack: frames || undefined };
}

/**
 * The `error.report` fields of `thrown`: name, message and stack cut to 100, 300 and 2000
 * characters, without URL queries, userinfo, emails, IP addresses, dynamic route values
 * (`scrubText`) or any of `secrets` (the request's path values). Never throws.
 */
export function errorReportFields(
  thrown: unknown,
  source: ServerErrorSource,
  secrets: Iterable<string> = [],
): ErrorReportFields {
  try {
    const list = [...secrets];
    // cut before the scrub too, so a huge message costs a bounded amount of work
    const clean = (s: string, max: number) => cut(scrubSecrets(cut(s, 2 * max), list), max);
    const parts = withoutInput(errorParts(thrown));
    const out: ErrorReportFields = {
      source,
      name: clean(parts.name, SERVER_ERROR_LIMITS.name),
      message: clean(parts.message, SERVER_ERROR_LIMITS.message),
    };
    if (parts.stack) out.stack = clean(parts.stack, SERVER_ERROR_LIMITS.stack);
    return out;
  } catch {
    return { source, name: "NonError", message: "" };
  }
}

/**
 * The values of a request path: its segments that are not a literal segment of the route pattern
 * (`/lobby/ABCD` against `/lobby/[code]/page` gives `ABCD`). They are scrubbed from the report.
 */
export function requestPathSecrets(path: string, routePath: string): Set<string> {
  const literal = new Set(routePath.split("/").filter((s) => s && !s.startsWith("[")));
  const secrets = new Set<string>();
  for (const segment of (path.split(/[?#]/, 1)[0] ?? "").split("/")) {
    if (segment && !literal.has(segment)) addPathSecret(secrets, segment);
  }
  return secrets;
}

/**
 * Next's control flow, not an error: `notFound()`, `forbidden()`, `unauthorized()` and
 * `redirect()` throw values with these digests.
 */
export function isNextControlFlow(thrown: unknown): boolean {
  const digest = read(() => (thrown as { digest?: unknown } | null)?.digest, undefined);
  return (
    typeof digest === "string" &&
    (digest.startsWith("NEXT_REDIRECT;") || digest.startsWith("NEXT_HTTP_ERROR_FALLBACK;"))
  );
}
