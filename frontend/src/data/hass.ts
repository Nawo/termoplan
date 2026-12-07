/**
 * The parts of Home Assistant's frontend objects the cards use. Declared here instead of importing
 * the frontend's own types, which are not published as a package.
 */

export interface HassEntity {
  readonly entity_id: string;
  readonly state: string;
  readonly attributes: Readonly<Record<string, unknown>>;
}

export interface HassConnection {
  subscribeMessage(
    callback: (message: unknown) => void,
    message: Record<string, unknown>,
    options?: { resubscribe?: boolean },
  ): Promise<() => Promise<void>>;
  sendMessagePromise<T>(message: Record<string, unknown>): Promise<T>;
}

export interface FrontendLocale {
  readonly language: string;
  readonly time_format?: "language" | "system" | "24" | "12";
}

export interface HomeAssistant {
  readonly connection: HassConnection;
  readonly states: Readonly<Record<string, HassEntity | undefined>>;
  readonly locale: FrontendLocale;
  readonly language: string;
}

/** Whether times should use a 12-hour clock under the user's settings. */
export function uses12HourClock(locale: FrontendLocale): boolean {
  if (locale.time_format === "12" || locale.time_format === "24") {
    return locale.time_format === "12";
  }
  const language = locale.time_format === "system" ? undefined : locale.language;
  return new Intl.DateTimeFormat(language, { hour: "numeric" }).resolvedOptions().hour12 === true;
}
