"use client";

import { useEffect } from "react";
import {
  createReportGate,
  reportFromErrorEvent,
  reportFromRejection,
  type ErrorReport,
} from "@/lib/error-report";

/** Sends one report; a failure to report is dropped, never reported. */
function send(report: ErrorReport): void {
  try {
    // keepalive: the report survives the page being left; same-origin JSON (sendBeacon cannot send
    // a JSON content type everywhere).
    fetch("/api/errors", {
      method: "POST",
      keepalive: true,
      credentials: "same-origin",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(report),
    }).catch(() => {});
  } catch {
    // no fetch, or a synchronous refusal: nothing to do
  }
}

/**
 * The browser error reporter (#1009, ADR 0028): a renderless leaf of the root layout that sends an
 * unhandled error or rejection to `POST /api/errors`, with the screen family only (the payload is
 * built by `src/lib/error-report.ts`; no zod here, ADR 0025). At most 5 reports per page load, an
 * identical name and message once. Renders nothing.
 */
export function ErrorReporter(): null {
  useEffect(() => {
    const pass = createReportGate();
    const report = (r: ErrorReport) => pass(r) && send(r);
    const onError = (event: ErrorEvent) =>
      report(reportFromErrorEvent(event, window.location.pathname));
    const onRejection = (event: PromiseRejectionEvent) =>
      report(reportFromRejection(event.reason, window.location.pathname));
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return null;
}
