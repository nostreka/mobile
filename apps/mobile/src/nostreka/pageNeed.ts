import type { PageRequest } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";

/** What a list knows about the page an agent needs a person on. */
export interface PageNeed {
  /** A newer home can name a step this version does not know. */
  readonly step: string;
  readonly site: string;
}

/** The end of a host name says whose site it is, so a long one loses its beginning. */
export function pageSite(origin: string) {
  let host = "";
  try {
    host = new URL(origin).hostname.replace(/^www\./, "");
  } catch {
    // Nothing useful to show.
  }
  return host.length > 40 ? `…${host.slice(-39)}` : host;
}

export const needOf = ({ step, origin }: Pick<PageRequest, "step" | "origin">): PageNeed => ({
  step,
  site: pageSite(origin),
});

/** What an agent needs a person for, in fixed words, so neither the agent nor the page adds any. */
export function pageNeedLabel({ step, site }: PageNeed, m: MessageResolver) {
  switch (step) {
    case "code":
      return m(msg`Enter a code on ${{ site }}`);
    case "password":
      return m(msg`Finish signing in on ${{ site }}`);
    case "card":
      return m(msg`Enter card details on ${{ site }}`);
    case "field":
      return m(msg`Fill in a field on ${{ site }}`);
    default:
      return m(msg`An agent needs you on ${{ site }}`);
  }
}
