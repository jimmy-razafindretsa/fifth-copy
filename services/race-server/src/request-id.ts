import { randomBytes } from "node:crypto";
import { INTERNAL_REQUEST_ID } from "@fifth-copy/protocol";

// The race server's request ids (#1008, ADR 0028 `requestId`), the mirror of the web's
// `src/server/internal-api/request-id.ts` (services never import src/). A log correlation field only:
// the `x-fc-request-id` header is unsigned, so a received value is kept only when it matches
// `INTERNAL_REQUEST_ID`, else replaced by a fresh id and never written anywhere. It never takes part
// in the signature, the nonce store or a decision to serve a call.

/** A fresh request id: 16 random bytes, lowercase hex. */
export function newRequestId(): string {
  return randomBytes(16).toString("hex");
}

/** The given id when it is well formed, else a fresh one (the given value is dropped). */
export function acceptRequestId(value: string | null | undefined): string {
  return typeof value === "string" && INTERNAL_REQUEST_ID.test(value) ? value : newRequestId();
}
