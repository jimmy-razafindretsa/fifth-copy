import type { Instrumentation } from "next";
import { errorReportFields, isNextControlFlow, requestPathSecrets } from "@/server/error-report";
import { logger, type Logger } from "@/server/logger";

/**
 * Next's instrumentation file (ADR 0028, #421). `onRequestError` turns an error the Next server
 * caught (a render, a route handler, a server action, the proxy) into one `error.report` line.
 * It logs the route pattern and its type, never the request: no header, cookie, query string or
 * concrete path (the path's dynamic values are scrubbed from the message and the stack).
 */
type RequestInfo = Parameters<Instrumentation.onRequestError>[1];
type RequestContext = Parameters<Instrumentation.onRequestError>[2];

/** The reporter, with the logger injected (a later ADR can add a sink without touching the hook). */
export function reportRequestError(
  log: Pick<Logger, "error">,
  error: unknown,
  request: RequestInfo | null | undefined,
  context: RequestContext | null | undefined,
): void {
  try {
    if (isNextControlFlow(error)) return;
    const routePath = typeof context?.routePath === "string" ? context.routePath : "";
    const path = typeof request?.path === "string" ? request.path : "";
    const digest = (error as { digest?: unknown } | null)?.digest;
    log.error("error.report", {
      ...errorReportFields(error, "web", requestPathSecrets(path, routePath)),
      routePath: routePath || null,
      routeType: typeof context?.routeType === "string" ? context.routeType : null,
      digest: typeof digest === "string" ? digest : null,
    });
  } catch {
    // The report must never add a failure of its own to the request's.
  }
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  reportRequestError(logger, error, request, context);
};
