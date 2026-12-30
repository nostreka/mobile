import type { Decision } from "./spaceDecisions";

/** An entry of a document in the version that an answer used. */
export interface Citation {
  readonly space: string;
  readonly itemId: string;
  readonly revisionId: string;
  readonly line?: number;
}

export interface CitedSource {
  /** Where the document is now. */
  readonly spaceId: string;
  readonly space: string;
  readonly project: boolean;
  readonly itemId: string;
  readonly name: string;
  readonly revisionId?: string;
  readonly isCurrent?: boolean;
  /** That version is no longer kept, so this is the current one. */
  readonly gone?: true;
  readonly decision?: Decision;
  readonly anchor?: string;
  readonly section?: { readonly title: string; readonly text: string };
}

const SOURCE_LINK =
  /^nostreka:\/\/document\/([^/?#\s]+)\/([^/?#\s]+)\/([^/?#\s]+)(?:#L([1-9]\d{0,6}))?$/;

/** Follows `sourceLink` in nostreka/nostreka's client/view/markdown.jsx. */
export function citationOf(href: string): Citation | null {
  const [, space, itemId, revisionId, line] = SOURCE_LINK.exec(href) ?? [];
  if (!space || !itemId || !revisionId) return null;
  return { space, itemId, revisionId, ...(line ? { line: Number(line) } : {}) };
}
