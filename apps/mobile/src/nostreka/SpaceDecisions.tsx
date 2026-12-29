import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback } from "react";
import { View } from "react-native";
import { useScopeLabel } from "./DocumentDecisions";
import { DECISIONS_FILE, decisionSections, readSpaceDecisions } from "./spaceDecisions";
import { Muted, noteItem, PageRow, SectionHeading, type PageItem } from "./SpaceLists";
import { Action } from "./TetControls";
import { LoadFailed, useTetRead } from "./TetPage";

/** The Decisions view of Topics. It reads nothing until `active`. */
export function useDecisionItems({
  spaceId,
  active,
  projectFilter,
  query,
  onClearFilters,
}: {
  spaceId: string;
  active: boolean;
  projectFilter: string;
  query: string;
  onClearFilters: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const scopeLabel = useScopeLabel();
  const load = useCallback(
    async (signal: AbortSignal) => (active ? readSpaceDecisions(spaceId, signal) : null),
    [spaceId, active],
  );
  const read = useTetRead(load, true);
  const refreshing = active && read.data === undefined && !read.error;
  const result = { refreshing, reload: read.reload };
  const data = read.last;
  if (!data)
    return {
      ...result,
      items: [
        read.lastError === undefined
          ? noteItem("decisions/loading", read.status ?? <Muted>{gt`Loading…`}</Muted>)
          : noteItem("decisions/error", <LoadFailed onRetry={read.reload} />),
      ],
    };

  const open = (scopeId: string, anchor?: string) =>
    navigation.navigate("TetDocument", {
      spaceId: scopeId,
      name: DECISIONS_FILE,
      ...(anchor ? { anchor } : {}),
      fromTopics: true,
    });
  const items: PageItem[] = [];
  if (data.partial)
    items.push(
      noteItem(
        "decisions/partial",
        <View>
          <Muted>{gt`Couldn’t read some decisions. Try again.`}</Muted>
          <View style={{ alignItems: "flex-start", marginLeft: -8 }}>
            <Action label={gt`Try again`} onPress={read.reload} />
          </View>
        </View>,
      ),
    );
  const sections = decisionSections(data, projectFilter, query);
  for (const { scope, decisions } of sections) {
    items.push({
      key: `decisions/scope/${scope.spaceId}`,
      kind: "heading",
      render: () => (
        <SectionHeading title={scope.kind === "space" ? scopeLabel(scope) : scope.name} />
      ),
    });
    if (scope.unparsed)
      items.push(
        noteItem(
          `decisions/unparsed/${scope.spaceId}`,
          <Muted>{gt`This file isn’t split into separate decisions.`}</Muted>,
        ),
        {
          key: `decisions/file/${scope.spaceId}`,
          kind: "row",
          render: () => (
            <PageRow title={gt`Open decisions.md`} onPress={() => open(scope.spaceId)} />
          ),
        },
      );
    for (const { slug, title, excerpt } of decisions)
      items.push({
        key: `decision/${scope.spaceId}/${slug}`,
        kind: "row",
        render: () => (
          <PageRow title={title} subtitle={excerpt} onPress={() => open(scope.spaceId, slug)} />
        ),
      });
  }
  const filtered = !!projectFilter || !!query.trim();
  if (sections.length === 0 && (filtered || !data.partial))
    items.push(
      noteItem(
        "decisions/none",
        <View style={{ gap: 10, paddingVertical: 12 }}>
          <Muted>{filtered ? gt`No matching decisions.` : gt`No decisions yet.`}</Muted>
          {filtered ? <Action label={gt`Clear filters`} onPress={onClearFilters} /> : null}
        </View>,
      ),
    );
  return { ...result, items };
}
