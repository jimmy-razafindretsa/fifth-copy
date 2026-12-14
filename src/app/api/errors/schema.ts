import { z } from "zod";
import { ERROR_REPORT_LIMITS as L, SCREEN_PATTERN } from "@/lib/error-report";

/**
 * The body of `POST /api/errors` (#1009 C1, ADR 0028). Server only: the client reporter builds the
 * same shape with `src/lib/error-report.ts` and never imports this file (ADR 0025). Unknown keys
 * are dropped (zod's default `strip`), so a body cannot add a field to the log line.
 */
export const errorReportSchema = z.object({
  kind: z.enum(["error", "unhandledrejection"]),
  name: z.string().max(L.name),
  message: z.string().max(L.message),
  stack: z.string().max(L.stack).optional(),
  screen: z.string().regex(SCREEN_PATTERN),
});
