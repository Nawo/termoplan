/**
 * Access to the local development Home Assistant (`make dev`) for end-to-end tests: tokens from
 * dev/.auth.json and a small WebSocket client for setup and assertions.
 */
import { readFileSync } from "node:fs";

interface Auth {
  url: string;
  client_id: string;
  refresh_token: string;
}

export const AUTH: Auth = JSON.parse(
  readFileSync(new URL("../../dev/.auth.json", import.meta.url), "utf8"),
) as Auth;
export const HA_URL = process.env["HA_URL"] ?? AUTH.url;
export const DASHBOARD = "termoplan-e2e";

export interface Tokens {
  access_token: string;
  expires_in: number;
}

export async function accessToken(): Promise<Tokens> {
  const response = await fetch(`${HA_URL}/auth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: AUTH.refresh_token,
      client_id: AUTH.client_id,
    }),
  });
  if (!response.ok) {
    throw new Error(`token refresh failed: ${String(response.status)}`);
  }
  return (await response.json()) as Tokens;
}

/** A minimal authenticated WebSocket client. */
export class HaSocket {
  #socket: WebSocket;
  #id = 0;
  #pending = new Map<number, (message: Record<string, unknown>) => void>();

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data)) as Record<string, unknown>;
      const resolve = this.#pending.get(message["id"] as number);
      if (message["type"] === "result" && resolve !== undefined) {
        this.#pending.delete(message["id"] as number);
        resolve(message);
      }
    });
  }

  static async open(): Promise<HaSocket> {
    const { access_token } = await accessToken();
    const socket = new WebSocket(`${HA_URL.replace(/^http/, "ws")}/api/websocket`);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("message", (event) => {
        const type = (JSON.parse(String(event.data)) as { type: string }).type;
        if (type === "auth_required") {
          socket.send(JSON.stringify({ type: "auth", access_token }));
        } else if (type === "auth_ok") {
          resolve();
        } else if (type === "auth_invalid") {
          reject(new Error("auth_invalid"));
        }
      });
    });
    return new HaSocket(socket);
  }

  async call<T = unknown>(message: Record<string, unknown>): Promise<T> {
    const id = ++this.#id;
    const reply = new Promise<Record<string, unknown>>((resolve) => this.#pending.set(id, resolve));
    this.#socket.send(JSON.stringify({ id, ...message }));
    const result = await reply;
    if (result["success"] !== true) {
      throw new Error(`${String(message["type"])} failed: ${JSON.stringify(result["error"])}`);
    }
    return result["result"] as T;
  }

  /** The first event of a subscription (for `termoplan/subscribe`: the full state). */
  async firstEvent<T = unknown>(message: Record<string, unknown>): Promise<T> {
    const id = ++this.#id;
    const event = new Promise<T>((resolve) => {
      const listener = (raw: MessageEvent) => {
        const data = JSON.parse(String(raw.data)) as Record<string, unknown>;
        if (data["id"] === id && data["type"] === "event") {
          this.#socket.removeEventListener("message", listener);
          resolve(data["event"] as T);
        }
      };
      this.#socket.addEventListener("message", listener);
    });
    this.#socket.send(JSON.stringify({ id, ...message }));
    const result = await event;
    await this.call({ type: "unsubscribe_events", subscription: id }).catch(() => undefined);
    return result;
  }

  close(): void {
    this.#socket.close();
  }
}

export interface RoomSchedule {
  rev: number;
  week: Record<string, { minute: number; tenths: number }[]>;
}

/** The current schedule of a room, from the integration. */
export async function roomSchedule(ha: HaSocket, room: string): Promise<RoomSchedule | null> {
  const state = await ha.firstEvent<{ rooms: Record<string, { schedule: RoomSchedule | null }> }>({
    type: "termoplan/subscribe",
  });
  return state.rooms[room]?.schedule ?? null;
}

/** Give a room the same plan every day, whatever it had before. */
export async function resetRoom(
  ha: HaSocket,
  room: string,
  points: [number, number][],
): Promise<void> {
  const day = points.map(([minute, tenths]) => ({ minute, tenths }));
  const week = Object.fromEntries(
    ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, day]),
  );
  const current = await roomSchedule(ha, room);
  await ha.call({ type: "termoplan/schedule/set", room, week, base_rev: current?.rev ?? 0 });
}

/**
 * Wait until the recorder has a measurement of the room (a fresh instance commits its first
 * states some seconds after start-up, longer on slow CI runners).
 */
export async function waitForMeasurement(
  ha: HaSocket,
  room: string,
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const end = Date.now();
    const history = await ha.call<{ rooms: Record<string, { measured: unknown[] }> }>({
      type: "termoplan/history",
      start: new Date(end - 24 * 3_600_000).toISOString(),
      end: new Date(end).toISOString(),
      rooms: [room],
      measured_points: 10,
    });
    if ((history.rooms[room]?.measured.length ?? 0) > 0) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`no measurement of ${room} recorded within ${String(timeoutMs)} ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}
