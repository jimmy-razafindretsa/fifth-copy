import type { RequestListener } from "node:http";
import { PROTOCOL_VERSION } from "@fifth-copy/protocol";
import { ENGINE_VERSION } from "@fifth-copy/engine";
import { EMPTY_LOAD, type Load } from "./metrics";

export type Health = {
  ok: boolean;
  service: "race-server";
  engine: string;
  protocol: number;
  /** Deployed commit (Railway's RAILWAY_GIT_COMMIT_SHA), null when unset; read by deploy-check (#718). */
  commit: string | null;
  /** Live rooms; the deploy job waits for 0 before replacing the process (ADR 0012). */
  rooms: number;
  draining: boolean;
  /**
   * The process's own health numbers (#422, `metrics.ts`): numbers and the `slow` flag only. Never
   * read for the status code, so Railway's health check never restarts a slow server.
   */
  load: Load;
};

/** Pure so it can be unit-tested; createHealthHandler wires it to GET /health. */
export function healthBody(state: {
  rooms: number;
  draining: boolean;
  commit?: string | null;
  load?: Load;
}): Health {
  return {
    ok: !state.draining,
    service: "race-server",
    engine: ENGINE_VERSION,
    protocol: PROTOCOL_VERSION,
    commit: state.commit ?? null,
    rooms: state.rooms,
    draining: state.draining,
    load: state.load ?? EMPTY_LOAD,
  };
}

/**
 * HTTP handler: GET /health from live sources (rooms = registry.count(), load = metrics), 404 for
 * anything else. The status code depends on draining only (ADR 0019).
 */
export function createHealthHandler(source: {
  rooms: () => number;
  draining: () => boolean;
  /** Fixed for the process: the commit Railway built it from. */
  commit?: string | null;
  /** The metrics registry's `load()`, read per request (#422). */
  load?: () => Load;
}): RequestListener {
  return (req, res) => {
    if (req.method === "GET" && req.url === "/health") {
      const body = healthBody({
        rooms: source.rooms(),
        draining: source.draining(),
        commit: source.commit,
        load: source.load?.(),
      });
      res.writeHead(body.ok ? 200 : 503, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not found" }));
  };
}
