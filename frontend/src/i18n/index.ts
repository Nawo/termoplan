/** Picking the language and filling placeholders. */

import { en, type Strings } from "./en";
import { pl } from "./pl";

const LANGUAGES: Readonly<Record<string, Strings>> = { en, pl };

/** Texts for a Home Assistant language code ("pl", "en-GB", …), English as the fallback. */
export function stringsFor(language: string): Strings {
  return LANGUAGES[language.toLowerCase().replace(/-.*$/, "")] ?? en;
}

/** Replace `{name}` placeholders; unknown names stay visible so mistakes are noticed. */
export function fill(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : String(value);
  });
}

/** Like `fill`, but values may be templates (for emphasis); returns parts to render in order. */
export function fillParts<T>(
  template: string,
  values: Readonly<Record<string, T>>,
): (string | T)[] {
  return template.split(/(\{\w+\})/).map((part) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    const value = name === undefined ? undefined : values[name];
    return value === undefined ? part : value;
  });
}

export type { Strings };
