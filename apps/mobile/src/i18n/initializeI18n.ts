import { getLocale, initializeGT, setLocale } from "gt-react-native";

import { DEFAULT_LOCALE, SUPPORTED_LOCALES } from "./locales";

// Committed catalogs, so forks and offline installs never reach GT's CDN. English is the source.
// Required on demand: Metro runs every statically imported module at startup, and only one
// locale's catalog is ever used.
const CATALOGS: Readonly<Record<string, () => unknown>> = {
  [DEFAULT_LOCALE]: () => require("./folderNames.en.json"),
  es: () => require("./translations/es.json"),
  zh: () => require("./translations/zh.json"),
  "pt-BR": () => require("./translations/pt-BR.json"),
  fr: () => require("./translations/fr.json"),
  de: () => require("./translations/de.json"),
  ja: () => require("./translations/ja.json"),
  ko: () => require("./translations/ko.json"),
  pl: () => require("./translations/pl.json"),
  ru: () => require("./translations/ru.json"),
  sv: () => require("./translations/sv.json"),
};

// GT never looks up its source language, so the source is `en-US` and `en`, the English people
// choose, is a translation that rewords a few messages. GT sees one dialect and leaves `<T>` alone.
const SOURCE_LOCALE = "en-US";
initializeGT({
  defaultLocale: SOURCE_LOCALE,
  locales: [...SUPPORTED_LOCALES],
  loadTranslations: async (locale: string) => CATALOGS[locale]?.() ?? {},
});

// A US device, or one in a language without a catalog, starts in the source. Leave it now, so text
// read before I18nProvider applies the saved language is reworded too.
if (getLocale() === SOURCE_LOCALE) void setLocale(DEFAULT_LOCALE);
