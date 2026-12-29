import { foldTopicText, SPACE_ONLY_FILTER } from "./spaceTopics";
import { nostrekaTetClient as tet } from "./tetClient";

export interface Decision {
  readonly spaceId: string;
  readonly slug: string;
  readonly title: string;
  readonly excerpt: string;
  readonly text: string;
  readonly conditions?: string;
  readonly exceptions?: string;
  readonly reason?: string;
  readonly status?: string;
  readonly confirmation: ReadonlyArray<{ readonly label: string; readonly href?: string }>;
  readonly documents: ReadonlyArray<{ readonly name: string; readonly anchor?: string }>;
}

export interface DecisionScope {
  readonly spaceId: string;
  readonly name: string;
  readonly kind: "space" | "project";
  readonly count: number;
  readonly revisionId?: string;
  /** The file has text, but no separate decisions. */
  readonly unparsed?: true;
}

export interface SpaceDecisionsResponse {
  readonly scopes: readonly DecisionScope[];
  readonly decisions: readonly Decision[];
  /** Some scopes could not be read, and are missing here. */
  readonly partial: boolean;
}

export interface DocumentDecisionsResponse {
  readonly scopes: readonly DecisionScope[];
  readonly linked: ReadonlyArray<Pick<Decision, "spaceId" | "slug" | "title" | "excerpt">>;
  readonly partial: boolean;
}

export const DECISIONS_FILE = "decisions.md";

export const isDecisionsFile = (name: string) => name.toLowerCase() === DECISIONS_FILE;

export const readSpaceDecisions = (spaceId: string, signal: AbortSignal) =>
  tet.call<SpaceDecisionsResponse>("spaceDecisions", spaceId, {}, signal);

/** The decisions to list by scope, the whole Space first and each file in its own order. */
export function decisionSections(
  { scopes, decisions }: Pick<SpaceDecisionsResponse, "scopes" | "decisions">,
  projectFilter: string,
  rawQuery: string,
) {
  const query = foldTopicText(rawQuery.trim());
  const inFilter = (scope: DecisionScope) =>
    !projectFilter ||
    (projectFilter === SPACE_ONLY_FILTER
      ? scope.kind === "space"
      : scope.spaceId === projectFilter);
  return [
    ...scopes.filter(({ kind }) => kind === "space"),
    ...scopes.filter(({ kind }) => kind === "project").sort((a, b) => a.name.localeCompare(b.name)),
  ]
    .filter(inFilter)
    .map((scope) => ({
      scope,
      decisions: decisions.filter(
        ({ spaceId, title, excerpt, text }) =>
          spaceId === scope.spaceId &&
          (!query || [title, excerpt, text].some((part) => foldTopicText(part).includes(query))),
      ),
    }))
    .filter(({ scope, decisions: shown }) => shown.length > 0 || (scope.unparsed && !query));
}
