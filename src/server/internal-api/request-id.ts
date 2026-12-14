import "server-only";
import { randomBytes } from "node:crypto";
import { INTERNAL_REQUEST_ID } from "@fifth-copy/protocol";

// The web's request ids (#1008, ADR 0028 `requestId`): a log correlation field only. The
// `x-fc-request-id` header carrying one is unsigned, so a received value is untrusted: it is kept
// only when it matches `INTERNAL_REQUEST_ID`, else replaced by a fresh id and never written anywhere.
// It never takes part in the signature, the nonce store or a decision to serve a call.

/** A fresh request id: 16 random bytes, lowercase hex. */
export function newRequestId(): string {
  return randomBytes(16).toString("hex");
}

/** The given id when it is well formed, else a fresh one (the given value is dropped). */
export function acceptRequestId(value: string | null | undefined): string {
  return typeof value === "string" && INTERNAL_REQUEST_ID.test(value) ? value : newRequestId();
}
