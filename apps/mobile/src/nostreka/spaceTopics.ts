import { nostrekaTetClient as tet } from "./tetClient";

export type TopicCategory = "current" | "ideas" | "plans" | "history";

export const TOPIC_CATEGORIES: readonly TopicCategory[] = ["current", "ideas", "plans", "history"];

export const SPACE_ONLY_FILTER = "__space__";

export interface SpaceTopicProject {
  readonly id: string;
  readonly name: string;
  readonly archived: boolean;
}

export interface SpaceTopicArea {
  readonly id: string;
  readonly category: TopicCategory;
  readonly title: string;
  readonly description: string;
  readonly sortOrder: number;
  readonly origin: "user" | "caretaker";
  readonly manualTitle: boolean;
  readonly manualDescription: boolean;
  readonly manualOrder: boolean;
  readonly updatedAt: string;
}

export interface SpaceTopicEntry {
  readonly id: string;
  readonly areaId: string;
  readonly category: TopicCategory;
  readonly title: string;
  readonly description: string;
  readonly targetSpaceId: string;
  readonly targetProjectName: string | null;
  readonly targetItemId: string | null;
  readonly targetPath: string;
  readonly available: boolean;
  readonly revisionId: string | null;
  readonly sortOrder: number;
  readonly origin: "user" | "caretaker";
  readonly manualTitle: boolean;
  readonly manualDescription: boolean;
  readonly manualPlacement: boolean;
  readonly manualOrder: boolean;
  readonly updatedAt: string;
}

export interface SpaceTopicDocument {
  readonly spaceId: string;
  readonly projectName: string | null;
  readonly path: string;
  readonly name: string;
  readonly itemId: string | null;
  readonly revisionId: string | null;
  readonly updatedAt: string | null;
}

export interface SpaceTopicsResponse {
  readonly spaceId: string;
  readonly revision: number;
  readonly updatedAt: string | null;
  readonly categories: readonly TopicCategory[];
  readonly projects: readonly SpaceTopicProject[];
  readonly areas: readonly SpaceTopicArea[];
  readonly topics: readonly SpaceTopicEntry[];
  readonly documents?: readonly SpaceTopicDocument[];
  readonly documentsPartial?: boolean;
  /** Whether the home can list decisions. An older home does not say. */
  readonly decisions?: boolean;
  readonly areaId?: string;
  readonly topicId?: string;
  readonly removed?: SpaceTopicEntry;
}

export interface FilteredTopicSection {
  readonly area: SpaceTopicArea;
  readonly topics: readonly SpaceTopicEntry[];
}

export function foldTopicText(text: string): string {
  return text.normalize("NFD").toLowerCase().replace(/\p{M}/gu, "").replaceAll("ł", "l");
}

export function matchesTopicProject(
  topic: SpaceTopicEntry,
  spaceId: string,
  projectFilter: string,
): boolean {
  if (!projectFilter) return true;
  if (projectFilter === SPACE_ONLY_FILTER) return topic.targetSpaceId === spaceId;
  return topic.targetSpaceId === projectFilter;
}

export function filterTopicSections(
  data: Pick<SpaceTopicsResponse, "spaceId" | "areas" | "topics">,
  category: TopicCategory,
  projectFilter: string,
  rawQuery: string,
): FilteredTopicSection[] {
  const query = foldTopicText(rawQuery.trim());
  const areas = data.areas.filter((area) => area.category === category);
  const byArea = new Map<string, SpaceTopicEntry[]>();
  for (const topic of data.topics) {
    if (topic.category !== category) continue;
    if (!matchesTopicProject(topic, data.spaceId, projectFilter)) continue;
    const list = byArea.get(topic.areaId) ?? [];
    list.push(topic);
    byArea.set(topic.areaId, list);
  }
  const visible: FilteredTopicSection[] = [];
  for (const area of areas) {
    const inArea = byArea.get(area.id) ?? [];
    if (!query) {
      if (!projectFilter || inArea.length > 0) visible.push({ area, topics: inArea });
      continue;
    }
    const areaHit =
      foldTopicText(area.title).includes(query) || foldTopicText(area.description).includes(query);
    const matched = areaHit
      ? inArea
      : inArea.filter(
          (item) =>
            foldTopicText(item.title).includes(query) ||
            foldTopicText(item.description).includes(query) ||
            foldTopicText(item.targetProjectName ?? "").includes(query),
        );
    if (matched.length > 0 || (areaHit && !projectFilter)) {
      visible.push({ area, topics: matched });
    }
  }
  return visible;
}

export function reorderIds(ids: readonly string[], id: string, delta: -1 | 1): string[] | null {
  const index = ids.indexOf(id);
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= ids.length) return null;
  const copy = [...ids];
  copy.splice(index, 1);
  copy.splice(nextIndex, 0, id);
  return copy;
}

export function readSpaceTopics(
  spaceId: string,
  includeDocuments = false,
  signal?: AbortSignal,
): Promise<SpaceTopicsResponse> {
  return tet.call<SpaceTopicsResponse>("spaceTopics", spaceId, { includeDocuments }, signal);
}

export function editSpaceTopics(
  spaceId: string,
  params: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<SpaceTopicsResponse> {
  return tet.call<SpaceTopicsResponse>("editSpaceTopics", spaceId, params, signal);
}
