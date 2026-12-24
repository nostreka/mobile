import type { StandaloneIssueTrackerDescriptor } from "@t3tools/contracts";
import { msg } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";

type Tracker = Pick<StandaloneIssueTrackerDescriptor, "displayName" | "scopeNoun">;

// The server names a tracker's scope in English and in the singular, which other languages cannot
// put into a sentence. The two it sends today have whole messages; a new one gets the general text.

export function trackerScopesFooter(tracker: Tracker, m: MessageResolver) {
  if (tracker.scopeNoun === "team") {
    return m(
      msg`Pick one or more ${{ tracker: tracker.displayName }} teams for each project. Their issues list beside the repository's own, and agents file new issues in the first one unless asked for another.`,
    );
  }
  if (tracker.scopeNoun === "project") {
    return m(
      msg`Pick one or more ${{ tracker: tracker.displayName }} projects for each project. Their issues list beside the repository's own, and agents file new issues in the first one unless asked for another.`,
    );
  }
  return m(
    msg`Pick one or more ${{ tracker: tracker.displayName }} ${{ scope: tracker.scopeNoun }}s for each project. Their issues list beside the repository's own, and agents file new issues in the first one unless asked for another.`,
  );
}

export function trackerScopeMenuTitle(tracker: Tracker, project: string, m: MessageResolver) {
  if (tracker.scopeNoun === "team") {
    return m(msg`${{ tracker: tracker.displayName }} team for ${{ project }}`);
  }
  if (tracker.scopeNoun === "project") {
    return m(msg`${{ tracker: tracker.displayName }} project for ${{ project }}`);
  }
  return m(
    msg`${{ tracker: tracker.displayName }} ${{ scope: tracker.scopeNoun }} for ${{ project }}`,
  );
}
