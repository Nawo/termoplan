import type { HassConnection } from "../../src/data/hass";
import { dumpWeek, type Week } from "../../src/core/schedule";
import { API_VERSION, CARDS_VERSION } from "../../src/version";

export const DAY_A = [{ minute: 0, tenths: 180 }] as const;
export const weekOf = (tenths: number): Week => {
  const day = [{ minute: 0, tenths }] as const;
  return [day, day, day, day, day, day, day];
};

export const INFO = {
  api_version: API_VERSION,
  version: CARDS_VERSION,
  observation_only: true,
  edit_permission: "all_users",
  can_edit: true,
  can_control: ["salon"],
  time_zone: "Europe/Warsaw",
  outdoor_temperature: null,
  rooms: [
    {
      key: "salon",
      name: "Salon",
      color: "blue",
      climate: ["climate.salon"],
      temperature: null,
      heating: null,
    },
  ],
};

export function roomMessage(
  key: string,
  rev: number | null,
  week: Week | null = weekOf(200),
): Record<string, unknown> {
  return {
    key,
    schedule: rev === null || week === null ? null : { rev, week: dumpWeek(week) },
    planned: week === null ? null : week[0][0].tenths,
    next: null,
    control: false,
    override: null,
  };
}

/** A connection that records calls and lets tests push subscription messages. */
export class FakeConnection implements HassConnection {
  push: ((message: unknown) => void) | null = null;
  subscribeError: unknown = null;
  sent: Record<string, unknown>[] = [];
  unsubscribed = 0;
  subscriptions = 0;
  reply: (message: Record<string, unknown>) => Promise<unknown> = () => Promise.resolve({ rev: 1 });

  subscribeMessage(
    callback: (message: unknown) => void,
    message: Record<string, unknown>,
  ): Promise<() => Promise<void>> {
    this.subscriptions += 1;
    if (message["type"] !== "termoplan/subscribe") {
      return Promise.reject(new Error("unexpected"));
    }
    if (this.subscribeError !== null) {
      return haError(...errorParts(this.subscribeError));
    }
    this.push = callback;
    return Promise.resolve(() => {
      this.unsubscribed += 1;
      this.push = null;
      return Promise.resolve();
    });
  }

  sendMessagePromise<T>(message: Record<string, unknown>): Promise<T> {
    this.sent.push(message);
    return this.reply(message) as Promise<T>;
  }
}

/** Home Assistant's WebSocket library rejects with plain `{code, message}` objects, not Errors. */
export function haError(code: unknown, message?: unknown): Promise<never> {
  const reason = code === null ? null : { code, message };
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- mirrors Home Assistant
  return Promise.reject(reason);
}

function errorParts(error: unknown): [unknown, unknown] {
  if (typeof error === "object" && error !== null) {
    const { code, message } = error as { code?: unknown; message?: unknown };
    return [code, message];
  }
  return [error, undefined];
}
