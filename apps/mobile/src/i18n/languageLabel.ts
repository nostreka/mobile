// The polyfill in intl-polyfills.ts starts with English names only. The rest load when a list of
// languages is first shown, because evaluating them all would slow every cold start.
const localeNames: Record<string, () => unknown> = {
  de: () => require("@formatjs/intl-displaynames/locale-data/de"),
  es: () => require("@formatjs/intl-displaynames/locale-data/es"),
  fr: () => require("@formatjs/intl-displaynames/locale-data/fr"),
  ja: () => require("@formatjs/intl-displaynames/locale-data/ja"),
  ko: () => require("@formatjs/intl-displaynames/locale-data/ko"),
  pl: () => require("@formatjs/intl-displaynames/locale-data/pl"),
  pt: () => require("@formatjs/intl-displaynames/locale-data/pt"),
  ru: () => require("@formatjs/intl-displaynames/locale-data/ru"),
  sv: () => require("@formatjs/intl-displaynames/locale-data/sv"),
  zh: () => require("@formatjs/intl-displaynames/locale-data/zh"),
};

const languageNames = new Map<string, Intl.DisplayNames>();
/** A language's name in the app's language. */
export function languageLabel(code: string, locale: string) {
  if (typeof Intl.DisplayNames !== "function") return code.toUpperCase();
  let names = languageNames.get(locale);
  if (!names) {
    localeNames[locale.split("-")[0]!]?.();
    languageNames.set(locale, (names = new Intl.DisplayNames([locale], { type: "language" })));
  }
  return names.of(code) ?? code.toUpperCase();
}
