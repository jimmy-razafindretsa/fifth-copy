import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import type { Keystroke } from "@fifth-copy/engine";
import type { Limiter } from "@fifth-copy/limiter";
import {
  abandonSchema,
  bonusPlaySchema,
  hostKickSchema,
  hostSettingsSchema,
  hostStartSchema,
  keysSchema,
  pingSchema,
  PROTOCOL_VERSION,
  readySchema,
  type ClientToServerEvents,
  type HostKickAck,
  type HostSettingsAck,
  type HostStartAck,
  type Phase,
  type RaceSettings,
  type RaceTokenClaims,
  type RoomCode,
  type ServerToClientEvents,
  type Welcome,
} from "@fifth-copy/protocol";
import type { AbandonResult } from "../players/idle";
import type { LastLeave } from "../players/last-leave";
import { leaveRoom, type LeaveDeps } from "../players/leave";
import type { BonusPlayResult } from "../rooms/bonus-step";
import type { Presence } from "../players/presence";
import type { IngestResult } from "../rooms/ingest";
import type { Lifecycle } from "../rooms/lifecycle";
import { createHandshakeMiddleware, type HandshakeDeps } from "./handshake";
import { createSocketGuard } from "./rate-limit";
import { audience, deskRoom, lobbyRoom } from "./rooms";
import { attachSpectator } from "./spectator";
import { logger } from "../logger";
import type { Metrics } from "../metrics";

/**
 * Per-socket state: `claims` and `resume` (the handshake carried the user's own resume key, #178)
 * set by the handshake middleware from the verified race token, `desk` once the registry seated the
 * socket's user.
 */
export type SocketData = {
  claims: RaceTokenClaims;
  resume?: boolean;
  desk?: number;
  /** The host removed this socket's user (#133): its seat is already freed, its leave is skipped. */
  removed?: boolean;
};

/**
 * The live race behind the `keys`, `abandon` and `bonus:play` edges: `rooms/ingest.ts` over the
 * desks' runtime (#173), `players/idle.ts` for the abandon (#183), `rooms/bonus-step.ts` (#190).
 */
export type RacePort = {
  ingest(lobbyId: string, desk: number, batch: Keystroke[]): IngestResult;
  abandon(lobbyId: string, desk: number): AbandonResult;
  playBonus(lobbyId: string, desk: number): BonusPlayResult;
  /** The desk's text overlay while a race runs (`welcome.overlay`), else null. */
  overlayOf(lobbyId: string, desk: number): Welcome["overlay"];
  /** The desk's card, cooldown end and blur end while a race runs (`welcome.bonus`, #768), else null. */
  bonusOf(lobbyId: string, desk: number): Welcome["bonus"];
  /** The desk's engine state while a race runs (`welcome.state`), else null. */
  stateOf(lobbyId: string, desk: number): Welcome["state"];
};

export type RaceIo = Server<ClientToServerEvents, ServerToClientEvents, object, SocketData>;
type RaceSocket = Socket<ClientToServerEvents, ServerToClientEvents, object, SocketData>;

/**
 * The room's network edge (ADR 0006, ARCHITECTURE 7.1). Room rules stay in the registry: on connect
 * the socket's user joins (`welcome` to it with the user's resume key, `roster` to the room). What the
 * user's last disconnect means is presence's decision (`players/presence.ts`, #178): in `waiting` and
 * `ended` the desk is released (`roster`); during a race it is line-cut and kept for the grace. A
 * handshake with the user's own resume key resumes the desk, and its `welcome` carries the server's
 * state. Client events (`keys`, `abandon`, `bonus:play`, `ready`, `host:*`, `ping`) register on the socket by name; phase transitions
 * belong to the lifecycle (`rooms/lifecycle.ts`, #166). A `spectator` token takes the read-only edge
 * (`spectator.ts`, #187) instead; room-wide broadcasts go to the `audience` (players and spectators).
 */
export function attachSocketServer(
  httpServer: HttpServer,
  deps: HandshakeDeps & {
    origin: string;
    lifecycle: Lifecycle;
    race: RacePort;
    presence: Presence;
    /** The shared Redis limiter behind the per-identity buckets (#207, `rate-limit.ts`). */
    limiter: Limiter;
    /** Queues the web's lobby close when a leave closes the room (#734, `LeaveDeps.onLobbyClosed`). */
    onLobbyClosed: (lobbyId: string) => void;
    /** A leave passed the host role on (#137, `LeaveDeps.onNewHost`): `new-host` and the web's record. */
    onNewHost: LeaveDeps["onNewHost"];
    /** The grace before the last human's leave closes a waiting room (#734: a reload keeps it). */
    lastLeave: LastLeave;
    /** Health numbers (#422): every payload refused by a schema or by the guard is one `invalid`. */
    metrics?: Pick<Metrics, "invalid">;
  },
): RaceIo {
  const { registry, lifecycle, race, presence } = deps;
  const invalid = () => deps.metrics?.invalid();
  const leaveDeps: LeaveDeps = {
    registry,
    presence,
    onRoomClosed: (lobbyId) => lifecycle.onRoomClosed(lobbyId),
    onLobbyClosed: deps.onLobbyClosed,
    onNewHost: deps.onNewHost,
    announce: (lobbyId, members) =>
      void io.to(audience(lobbyId)).emit("roster", { v: PROTOCOL_VERSION, members }),
    announceSettings: (lobbyId, settings) =>
      void io.to(audience(lobbyId)).emit("settings", { v: PROTOCOL_VERSION, settings }),
  };
  const io: RaceIo = new Server(httpServer, {
    cors: { origin: deps.origin, credentials: false },
    transports: ["websocket", "polling"],
  });
  io.use(createHandshakeMiddleware(deps));

  /**
   * Sends `welcome` to a seat socket at `desk` (`null`: the watching host, #876: no desk, no resume
   * key, no race state): joins its desk's room, has presence issue the desk's resume key (or resume
   * it), then reads the phase again, which may have moved on while presence waited in the queue.
   */
  async function sendWelcome(
    target: Pick<RaceSocket, "data" | "emit" | "join">,
    desk: number | null,
    members: Welcome["members"],
    joined: { code: string; phase: Phase; settings: RaceSettings; race: Welcome["race"] },
  ) {
    const { lobby, sub, role } = target.data.claims;
    target.data.desk = desk ?? undefined;
    if (desk !== null) void target.join(deskRoom(lobby, desk));
    const resumeKey =
      desk === null
        ? null
        : (await presence.seated(lobby, sub, desk, target.data.resume === true)).resumeKey;
    const now = await registry.room(lobby);
    target.emit("welcome", {
      v: PROTOCOL_VERSION,
      role,
      you: desk,
      // Parsed by openRoomRequestSchema when the room was opened.
      room: { code: joined.code as RoomCode, phase: now?.phase ?? joined.phase },
      members,
      settings: joined.settings,
      race: joined.race,
      // The server's authority after a resume: the client reconciles from it (#215).
      state: desk === null ? null : race.stateOf(lobby, desk),
      overlay: desk === null ? null : race.overlayOf(lobby, desk),
      bonus: desk === null ? null : race.bonusOf(lobby, desk),
      resumeKey,
      serverNow: deps.clock.now(),
      // A reload or a reconnect during a public room's countdown sees it (#814).
      autoStartAt: now?.autoStartAt ?? null,
      // A seat back during the loading sees who the room still waits for (#926).
      pending: now?.phase === "loading" ? lifecycle.pending(lobby) : null,
    });
    return now;
  }
  const guard = createSocketGuard({
    limiter: deps.limiter,
    clock: deps.clock,
    log: logger,
    onRefused: invalid,
  });

  io.on("connection", (socket: RaceSocket) => {
    const { lobby, sub, name, role, avatar } = socket.data.claims;
    const room = lobbyRoom(lobby);
    const everyone = audience(lobby);
    // Rate limits, payload cap and socket cap (#207) run before every handler below, spectators
    // included. A socket past its identity's cap is refused and closed before it joins anything.
    if (!guard.admit(socket, { lobby, sub, role })) return;

    // Clock sync (#172): to the sender only, in any phase and any role. A malformed ping is dropped.
    socket.on("ping", (raw: unknown) => {
      const parsed = pingSchema.safeParse(raw);
      if (!parsed.success) return invalid();
      socket.emit("pong", {
        v: PROTOCOL_VERSION,
        sent: parsed.data.sent,
        serverNow: deps.clock.now(),
      });
    });

    // A spectator (#187) branches off before anything below: it must never reach presence, the
    // registry's join/leave/settings or the race, whatever `sub` it carries (a host's projector tab).
    if (role === "spectator") {
      return attachSpectator(socket, socket.data.claims, {
        registry,
        clock: deps.clock,
        pending: lifecycle.pending,
        invalid,
      });
    }
    // Two tabs of one user share a desk: presence counts the user's sockets on this process.
    presence.socketOpened(lobby, sub);
    void socket.join(room);

    // join, presence and leave go through the registry's per-room queue, so a disconnect that races
    // the join still runs after it. The desk comes from membership, never from the resume key.
    registry
      .join(lobby, { userId: sub, name, avatar })
      .then(async (joined) => {
        if (!joined.ok) return void socket.disconnect(true);
        const now = await sendWelcome(socket, joined.desk, joined.members, joined.room);
        // A room voided by a restart (#204): this socket hears the race is over, never a frozen race.
        if (now?.phase === "ended" && now.endReason === "void" && now.raceId !== null) {
          socket.emit("ended", {
            v: PROTOCOL_VERSION,
            raceId: now.raceId,
            reason: "void",
            ranking: [],
          });
        }
        io.to(everyone).emit("roster", { v: PROTOCOL_VERSION, members: joined.members });
        logger.info("joined", { lobby, desk: joined.desk, members: joined.members.length });
        // A user back during the loading is awaited again (#926): the room hears the new pending.
        if (now?.phase === "loading") void lifecycle.reviewLoading(lobby);
        // Eligibility is the lifecycle's one decision (#814); the edge only asks for a review.
        void lifecycle.reviewAutoStart(lobby);
      })
      .catch(() => {
        logger.error("join failed", { lobby });
        socket.disconnect(true);
      });

    // Registered synchronously with the join: the registry's per-room queue runs it after the join.
    // The host is the token's `sub` matched against the room's `hostUserId` (ADR 0009), never `role`.
    socket.on("host:settings", (raw: unknown, ack: unknown) => {
      const reply = typeof ack === "function" ? (ack as (a: HostSettingsAck) => void) : () => {};
      const parsed = hostSettingsSchema.safeParse(raw);
      if (!parsed.success) {
        invalid();
        logger.warn("settings", { lobby, outcome: "invalid" });
        return reply({ ok: false, error: "invalid" });
      }
      // Keys only, never values: the strict patch schema bounds them to known setting names. One
      // comma-separated string, since a log field is a flat scalar (ADR 0028).
      const keys = Object.keys(parsed.data.patch).join(",");
      registry.updateSettings(lobby, sub, parsed.data.patch, { name, avatar }).then(
        async (result) => {
          logger.info("settings", { lobby, outcome: result.ok ? "ok" : result.reason, keys });
          if (!result.ok) return reply({ ok: false, error: result.reason });
          // The host gave up its desk or took one again (#876): each of its sockets here gets a new
          // `welcome` (its desk or none, its resume key) before the room hears the change.
          if (result.hostDesk !== undefined && result.members) {
            const { members, settings, hostDesk } = result;
            if (hostDesk === null) await presence.left(lobby, sub);
            const code = socket.data.claims.lobby && (await registry.room(lobby))?.code;
            for (const s of await io.in(room).fetchSockets()) {
              if (s.data.claims.sub !== sub) continue;
              if (s.data.desk !== undefined) s.leave(deskRoom(lobby, s.data.desk));
              await sendWelcome(s, hostDesk, members, {
                code: code ?? "",
                phase: "waiting",
                settings,
                race: null,
              });
            }
          }
          io.to(everyone).emit("settings", { v: PROTOCOL_VERSION, settings: result.settings });
          // A `bots` patch, or a language change with bots, re-seated the room (#156, #361).
          if (result.members) {
            io.to(everyone).emit("roster", { v: PROTOCOL_VERSION, members: result.members });
            void lifecycle.reviewAutoStart(lobby);
          }
          reply({ ok: true, settings: result.settings });
        },
        // No wire code for a Redis failure: no ack, no broadcast; the client times out.
        () => logger.error("settings failed", { lobby, keys }),
      );
    });

    // Answered only through the ack (`rejected` is for unsolicited refusals). The lifecycle
    // authorises (token role and `sub` against the room's host), so this edge only parses.
    socket.on("host:start", (raw: unknown, ack: unknown) => {
      const reply = typeof ack === "function" ? (ack as (a: HostStartAck) => void) : () => {};
      if (!hostStartSchema.safeParse(raw).success) {
        invalid();
        // No wire code for a malformed start: no ack, the client times out.
        return logger.warn("start", { lobby, outcome: "invalid" });
      }
      void lifecycle.start(lobby, { sub, role }).then(reply);
    });

    // Host removal (#133, ARCHITECTURE 7.1, 7.2): the registry authorises (`sub` against the room's
    // `hostUserId`, ADR 0009; `waiting`/`ended` only; never a bot or the host's desk) and blocks the
    // user under the room's queue; the seat is freed through `leaveRoom` (roster to the room), then
    // the room hears `kicked` (the removed sockets included) and the user's sockets are closed
    // after it (no close of the transport: the event is flushed first). Malformed: no ack.
    socket.on("host:kick", (raw: unknown, ack: unknown) => {
      const reply = typeof ack === "function" ? (ack as (a: HostKickAck) => void) : () => {};
      const parsed = hostKickSchema.safeParse(raw);
      if (!parsed.success) {
        invalid();
        return logger.warn("kick", { lobby, outcome: "invalid" });
      }
      const { desk } = parsed.data;
      registry
        .kick(lobby, sub, desk)
        .then(async (result) => {
          logger.info("kick", { lobby, desk, outcome: result.ok ? "ok" : result.reason });
          if (!result.ok) {
            return reply({
              ok: false,
              // A room gone meanwhile is no waiting room: nothing to remove.
              error: result.reason === "no-room" ? "not-waiting" : result.reason,
            });
          }
          const removed = (await io.in(room).fetchSockets()).filter(
            (s) => s.data.claims.sub === result.userId,
          );
          for (const s of removed) s.data.removed = true;
          await leaveRoom(leaveDeps, lobby, result.userId);
          io.to(everyone).emit("event", { v: PROTOCOL_VERSION, kind: "kicked", desk });
          for (const s of removed) s.disconnect();
          reply({ ok: true });
          void lifecycle.reviewAutoStart(lobby);
        })
        // No wire code for a Redis failure: no ack; the client times out.
        .catch(() => logger.error("kick failed", { lobby, desk }));
    });

    // Keystrokes (#173, ADR 0006 point 3): parsed here, applied by the runtime only. A malformed
    // batch or a socket not yet seated is dropped silently (spectators are refused by their own
    // edge, #187); a refusal by phase is `rejected` to the sender. Rate limited per identity (#207).
    socket.on("keys", (raw: unknown) => {
      const parsed = keysSchema.safeParse(raw);
      const { desk } = socket.data;
      if (!parsed.success) return invalid();
      if (desk === undefined) return;
      const result = race.ingest(lobby, desk, parsed.data.batch);
      if (result.rejected) {
        socket.emit("rejected", { v: PROTOCOL_VERSION, reason: result.rejected });
      }
      if (result.terminal) {
        lifecycle
          .onDeskTerminal(lobby)
          .catch((err: unknown) => logger.error("desk terminal failed", { lobby, err }));
      }
    });

    // Abandon (#183, ADR 0006): the desk is the socket's seat, never the payload. Dropped like
    // `keys` when malformed or unseated; refused (`not-running`) outside a running race
    // or once the desk stopped typing, so a replay changes nothing. Rate limited per identity (#207).
    socket.on("abandon", (raw: unknown) => {
      const { desk } = socket.data;
      if (!abandonSchema.safeParse(raw).success) return invalid();
      if (desk === undefined) return;
      const result = race.abandon(lobby, desk);
      if (result.rejected) {
        return void socket.emit("rejected", { v: PROTOCOL_VERSION, reason: result.rejected });
      }
      logger.info("abandoned", { lobby, desk });
      lifecycle
        .onDeskTerminal(lobby)
        .catch((err: unknown) => logger.error("desk terminal failed", { lobby, err }));
    });

    // Bonus play (#190, ADR 0006, 0016): the desk is the socket's seat, the card the one the server
    // dealt it, the targets the engine's; the payload carries nothing else. Dropped when malformed
    // or unseated; every refusal (phase, bonuses off, no card, cooldown, nothing to hit) is one
    // `rejected` to the sender and nothing broadcast. Rate limited per identity (#207).
    socket.on("bonus:play", (raw: unknown) => {
      const { desk } = socket.data;
      if (!bonusPlaySchema.safeParse(raw).success) return invalid();
      if (desk === undefined) return;
      const result = race.playBonus(lobby, desk);
      if (result.rejected) {
        return void socket.emit("rejected", { v: PROTOCOL_VERSION, reason: result.rejected });
      }
      if (result.terminal) {
        lifecycle
          .onDeskTerminal(lobby)
          .catch((err: unknown) => logger.error("desk terminal failed", { lobby, err }));
      }
    });

    // Readiness (#926, ADR 0006): the desk is the socket's seat, the race the payload's; the
    // lifecycle owns the barrier. Dropped silently when malformed or unseated (the watching host);
    // another race, another phase or a repeat is dropped by the lifecycle. Rate limited (#207).
    socket.on("ready", (raw: unknown) => {
      const parsed = readySchema.safeParse(raw);
      const { desk } = socket.data;
      if (!parsed.success) return invalid();
      if (desk === undefined) return;
      void lifecycle.ready(lobby, desk, parsed.data.raceId);
    });

    socket.on("disconnect", () => {
      presence
        .socketClosed(lobby, sub)
        .then(async (closed) => {
          // Kept during the loading (#926): the user is no longer awaited and loses its mark.
          if (closed === "kept") lifecycle.away(lobby, sub);
          // A new socket of the user queued its join meanwhile: it keeps the desk. A removed
          // user's seat was freed by the kick (#133): no second leave, no second roster.
          if (closed !== "leave" || presence.sockets(lobby, sub) > 0) return;
          if (socket.data.removed) return;
          const leave = async () => {
            const { members, closed: roomClosed } = await leaveRoom(leaveDeps, lobby, sub);
            logger.info("left", { lobby, members: members.length, closed: roomClosed });
            // A closed room's timers went with `onRoomClosed`; nothing is told to an empty room.
            if (!roomClosed) void lifecycle.reviewAutoStart(lobby);
          };
          // The last human of a waiting room (#734): a reload must not close the room or its
          // lobby, so the leave waits out the grace and is dropped if a socket of the user is back.
          // The host with others in the room (#137, #884): a reload of the lobby page or the Dawn
          // report must not pass the role on, so it passes only if the host is still away after
          // the same grace.
          if (
            (await deps.lastLeave.closes(lobby, sub)) ||
            (await deps.lastLeave.hostWithOthers(lobby, sub))
          )
            return deps.lastLeave.defer(lobby, sub, leave);
          await leave();
        })
        .catch(() => logger.error("leave failed", { lobby }));
    });
  });

  return io;
}
