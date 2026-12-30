import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView } from "../components/ui/AppSymbol";
import * as Dialog from "../components/ui/Dialog";
import { Menu } from "../components/ui/Menu";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "../components/ui/menuActionItems";
import { Sheet } from "../components/ui/Sheet";
import { Toast } from "../components/ui/Toast";
import { useHardwareBack } from "../lib/backHandler";
import { useLandscapeColors } from "./Landscape";
import { useDecisionItems } from "./SpaceDecisions";
import { IconMenu } from "./SpaceFileRows";
import { Muted, noteItem, PageList, PageRow, type PageItem } from "./SpaceLists";
import {
  editSpaceTopics,
  filterTopicSections,
  foldTopicText,
  readSpaceTopics,
  reorderIds,
  SPACE_ONLY_FILTER,
  TOPIC_CATEGORIES,
  type SpaceTopicArea,
  type SpaceTopicDocument,
  type SpaceTopicEntry,
  type SpaceTopicsResponse,
  type TopicCategory,
} from "./spaceTopics";
import { Action } from "./TetControls";
import { LoadFailed, useTetRead } from "./TetPage";
import { isTetCallError } from "./tetClient";

type OpenSheet =
  | { readonly kind: "area"; readonly existing?: SpaceTopicArea }
  | { readonly kind: "edit-topic"; readonly topic: SpaceTopicEntry; readonly mode: "edit" | "move" }
  | { readonly kind: "assign"; readonly presetAreaId?: string };

interface Notice {
  readonly text: string;
  readonly undo?: SpaceTopicEntry;
}

export function SpaceTopics({
  spaceId,
  spaceName,
  initialProjectFilter = "",
  initialView,
  onOpenFiles,
}: {
  spaceId: string;
  spaceName: string;
  initialProjectFilter?: string;
  initialView?: "decisions" | undefined;
  onOpenFiles: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();

  const [category, setCategory] = useState<TopicCategory>("current");
  const [decisionsChosen, setDecisionsChosen] = useState(initialView === "decisions");
  const [projectFilter, setProjectFilter] = useState(initialProjectFilter);
  const [query, setQuery] = useState("");
  const [organizing, setOrganizing] = useState(false);
  const [savedFilters, setSavedFilters] = useState<{
    readonly query: string;
    readonly projectFilter: string;
  } | null>(null);
  const [overrideData, setOverrideData] = useState<SpaceTopicsResponse | null>(null);
  const [sheet, setSheet] = useState<OpenSheet | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  const loadTopics = useCallback(
    (signal: AbortSignal) => readSpaceTopics(spaceId, false, signal),
    [spaceId],
  );
  const read = useTetRead(loadTopics, true, spaceId);
  const data =
    overrideData?.spaceId === spaceId && (!read.last || overrideData.revision > read.last.revision)
      ? overrideData
      : read.last;
  // An answer to an edit does not say whether the home lists decisions.
  const hasDecisions = read.last?.decisions === true;
  const showsDecisions = decisionsChosen && hasDecisions;
  const clearFilters = () => {
    setQuery("");
    setProjectFilter("");
  };
  const decisions = useDecisionItems({
    spaceId,
    active: showsDecisions,
    projectFilter,
    query,
    onClearFilters: clearFilters,
  });

  const toggleOrganize = useCallback(
    (next: boolean) => {
      if (next === organizing) return;
      setOrganizing(next);
      if (next) {
        setSavedFilters({ query, projectFilter });
        setQuery("");
        setProjectFilter("");
      } else if (savedFilters) {
        setQuery(savedFilters.query);
        setProjectFilter(savedFilters.projectFilter);
        setSavedFilters(null);
      }
    },
    [organizing, query, projectFilter, savedFilters],
  );

  useHardwareBack(
    sheet !== null || organizing,
    useCallback(() => {
      if (sheet !== null) {
        setSheet(null);
        return true;
      }
      if (organizing) {
        toggleOrganize(false);
        return true;
      }
      return false;
    }, [sheet, organizing, toggleOrganize]),
  );

  const categoryLabel = (cat: TopicCategory) => {
    switch (cat) {
      case "current":
        return gt`How it works`;
      case "ideas":
        return gt`Ideas & research`;
      case "plans":
        return gt`Plans`;
      case "history":
        return gt`History`;
    }
  };

  const applyMutation = async (params: Record<string, unknown>) => {
    const updated = await editSpaceTopics(spaceId, params);
    setOverrideData((prev) => ({
      ...updated,
      documents: updated.documents ?? prev?.documents,
    }));
    return updated;
  };

  const moveArea = async (area: SpaceTopicArea, delta: -1 | 1) => {
    if (!data) return;
    const siblings = data.areas.filter((item) => item.category === area.category);
    const ordered = reorderIds(
      siblings.map((item) => item.id),
      area.id,
      delta,
    );
    if (!ordered) return;
    try {
      await applyMutation({ action: "reorderAreas", category: area.category, areaIds: ordered });
    } catch {
      setNotice({ text: gt`Couldn’t save changes.` });
    }
  };

  const moveTopic = async (topic: SpaceTopicEntry, delta: -1 | 1) => {
    if (!data) return;
    const siblings = data.topics.filter((item) => item.areaId === topic.areaId);
    const ordered = reorderIds(
      siblings.map((item) => item.id),
      topic.id,
      delta,
    );
    if (!ordered) return;
    try {
      await applyMutation({ action: "reorderTopics", areaId: topic.areaId, topicIds: ordered });
    } catch {
      setNotice({ text: gt`Couldn’t save changes.` });
    }
  };

  const quickRenameTopic = (topic: SpaceTopicEntry) => {
    void Dialog.prompt({
      title: gt`Rename`,
      message: gt`Topic name`,
      initialValue: topic.title,
      confirmText: gt`Save`,
      onConfirm: (nextTitle: string) => {
        const trimmed = nextTitle.trim();
        if (!trimmed) return;
        void applyMutation({
          action: "upsertTopic",
          id: topic.id,
          areaId: topic.areaId,
          title: trimmed,
          description: topic.description,
          targetSpaceId: topic.targetSpaceId,
          targetPath: topic.targetPath,
          targetItemId: topic.targetItemId,
        }).catch(() => setNotice({ text: gt`Couldn’t save changes.` }));
      },
    });
  };

  const removeTopic = async (topic: SpaceTopicEntry) => {
    try {
      const updated = await applyMutation({ action: "deleteTopic", id: topic.id });
      setNotice({
        text: gt`Removed from the index. The document is still in Files.`,
        undo: updated.removed,
      });
    } catch {
      setNotice({ text: gt`Couldn’t save changes.` });
    }
  };

  const undoRemove = async (removed: SpaceTopicEntry) => {
    setNotice(null);
    try {
      await applyMutation({ action: "restoreTopic", topic: removed });
    } catch {
      setNotice({ text: gt`Couldn’t save changes.` });
    }
  };

  const openDocument = (topic: SpaceTopicEntry) => {
    navigation.navigate("TetDocument", {
      spaceId: topic.targetSpaceId,
      name: topic.targetPath,
      fromTopics: true,
    });
  };

  const activeQuery = organizing ? "" : query;
  const activeProject = organizing ? "" : projectFilter;
  const projects = data?.projects ?? [];
  const sections = data ? filterTopicSections(data, category, activeProject, activeQuery) : [];
  const hasFilters = !organizing && (activeQuery.trim().length > 0 || activeProject.length > 0);
  const selectedProjectLabel =
    activeProject === ""
      ? gt({ context: "projects in a Space" })`All projects`
      : activeProject === SPACE_ONLY_FILTER
        ? gt`Space only`
        : (projects.find((project) => project.id === activeProject)?.name ??
          gt({ context: "projects in a Space" })`All projects`);

  const projectMenuItems: AppBarMenuItem[] = [
    {
      id: "all",
      title: gt({ context: "projects in a Space" })`All projects`,
      onPress: () => setProjectFilter(""),
    },
    { id: "space", title: gt`Space only`, onPress: () => setProjectFilter(SPACE_ONLY_FILTER) },
    ...projects.map((project) => ({
      id: project.id,
      title: project.name,
      onPress: () => setProjectFilter(project.id),
    })),
  ];

  const items: PageItem[] = [];
  if (!data && read.lastError !== undefined) {
    const isOutdated = isTetCallError(read.lastError) && read.lastError.status === 403;
    items.push(
      noteItem(
        "topics/error",
        <View style={{ gap: 10 }}>
          {isOutdated ? (
            <Muted>{gt`Update Nostreka AI on the computer where Tet runs to see the topic index here.`}</Muted>
          ) : (
            <LoadFailed onRetry={() => read.reload()} />
          )}
          <Action label={gt`Open files`} onPress={onOpenFiles} />
        </View>,
      ),
    );
  } else if (!data) {
    items.push(noteItem("topics/loading", <Muted>{gt`Loading…`}</Muted>));
  } else if (showsDecisions) {
    items.push(...decisions.items);
  } else if (!organizing && data.topics.length === 0 && data.areas.length === 0) {
    items.push(
      noteItem(
        "topics/empty",
        <View style={{ gap: 10, paddingVertical: 12 }}>
          <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>
            {gt`No topics yet.`}
          </Text>
          <Muted>{gt`Add an existing document to start the topic index.`}</Muted>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Action label={gt`Assign document`} onPress={() => setSheet({ kind: "assign" })} />
            <Action label={gt`Open files`} onPress={onOpenFiles} />
          </View>
        </View>,
      ),
    );
  } else if (sections.length === 0) {
    const historyHit =
      hasFilters &&
      activeQuery.trim().length > 0 &&
      category !== "history" &&
      filterTopicSections(data, "history", activeProject, activeQuery).length > 0;
    const allProjectsHit =
      hasFilters &&
      activeProject.length > 0 &&
      filterTopicSections(data, category, "", activeQuery).length > 0;

    items.push(
      noteItem(
        "topics/none",
        <View style={{ gap: 10, paddingVertical: 12 }}>
          <Muted>
            {hasFilters ? gt`No matching topics.` : gt`No topics in this category yet.`}
          </Muted>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {hasFilters ? <Action label={gt`Clear filters`} onPress={clearFilters} /> : null}
            {historyHit ? (
              <Action label={gt`Search history`} onPress={() => setCategory("history")} />
            ) : null}
            {allProjectsHit ? (
              <Action label={gt`Show all projects`} onPress={() => setProjectFilter("")} />
            ) : null}
            <Action label={gt`Assign document`} onPress={() => setSheet({ kind: "assign" })} />
            <Action label={gt`Open files`} onPress={onOpenFiles} />
          </View>
          {organizing ? (
            <Action label={gt`Add area`} onPress={() => setSheet({ kind: "area" })} />
          ) : null}
        </View>,
      ),
    );
  } else {
    const categoryAreas = data.areas.filter((area) => area.category === category);
    for (const { area, topics } of sections) {
      const areaIndex = categoryAreas.findIndex((item) => item.id === area.id);
      const areaMenu: AppBarMenuItem[] = [
        {
          id: "edit",
          title: gt`Edit`,
          icon: "pencil",
          onPress: () => setSheet({ kind: "area", existing: area }),
        },
        {
          id: "assign",
          title: gt`Assign document`,
          icon: "doc.badge.plus",
          onPress: () => setSheet({ kind: "assign", presetAreaId: area.id }),
        },
      ];
      items.push({
        key: `area/${area.id}`,
        kind: "area",
        render: () => (
          <View style={{ paddingHorizontal: 16, paddingTop: 18, paddingBottom: 6, gap: 4 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text
                accessibilityRole="header"
                style={{ flex: 1, color: colors.text, fontSize: 16, fontWeight: "600" }}
              >
                {area.title}
              </Text>
              {organizing ? (
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Move up`}
                    disabled={areaIndex <= 0}
                    onPress={() => void moveArea(area, -1)}
                    style={{
                      width: 44,
                      height: 44,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: areaIndex <= 0 ? 0.35 : 1,
                    }}
                  >
                    <SymbolView name="chevron.up" size={15} tintColor={colors.text} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Move down`}
                    disabled={areaIndex < 0 || areaIndex >= categoryAreas.length - 1}
                    onPress={() => void moveArea(area, 1)}
                    style={{
                      width: 44,
                      height: 44,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: areaIndex < 0 || areaIndex >= categoryAreas.length - 1 ? 0.35 : 1,
                    }}
                  >
                    <SymbolView name="chevron.down" size={15} tintColor={colors.text} />
                  </Pressable>
                  <IconMenu icon="ellipsis" label={area.title} items={areaMenu} />
                </View>
              ) : null}
            </View>
            {area.description ? (
              <Text style={{ color: colors.muted, fontSize: 14, lineHeight: 20 }}>
                {area.description}
              </Text>
            ) : null}
          </View>
        ),
      });

      topics.forEach((topic, topicIndex) => {
        const source =
          !activeProject && projects.length > 0 ? (topic.targetProjectName ?? "Space") : undefined;
        const subtitleParts = [
          topic.description || undefined,
          source,
          !topic.available ? gt`Document unavailable.` : undefined,
        ].filter(Boolean);
        const topicMenu: AppBarMenuItem[] = [
          {
            id: "rename",
            title: gt`Rename`,
            icon: "pencil",
            onPress: () => quickRenameTopic(topic),
          },
          {
            id: "edit",
            title: gt`Edit`,
            icon: "square.and.pencil",
            onPress: () => setSheet({ kind: "edit-topic", topic, mode: "edit" }),
          },
          {
            id: "move",
            title: gt`Move`,
            icon: "folder",
            onPress: () => setSheet({ kind: "edit-topic", topic, mode: "move" }),
          },
          {
            id: "remove",
            title: gt`Remove from index`,
            icon: "trash",
            destructive: true,
            onPress: () => void removeTopic(topic),
          },
        ];
        items.push({
          key: `topic/${topic.id}`,
          kind: "topic",
          render: () => (
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <View style={{ flex: 1 }}>
                <PageRow
                  title={topic.title}
                  subtitle={subtitleParts.join(" · ") || undefined}
                  onPress={() => openDocument(topic)}
                />
              </View>
              {organizing ? (
                <View style={{ flexDirection: "row", alignItems: "center", paddingRight: 4 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Move up`}
                    disabled={topicIndex <= 0}
                    onPress={() => void moveTopic(topic, -1)}
                    style={{
                      width: 44,
                      height: 44,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: topicIndex <= 0 ? 0.35 : 1,
                    }}
                  >
                    <SymbolView name="chevron.up" size={15} tintColor={colors.text} />
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Move down`}
                    disabled={topicIndex >= topics.length - 1}
                    onPress={() => void moveTopic(topic, 1)}
                    style={{
                      width: 44,
                      height: 44,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: topicIndex >= topics.length - 1 ? 0.35 : 1,
                    }}
                  >
                    <SymbolView name="chevron.down" size={15} tintColor={colors.text} />
                  </Pressable>
                  <IconMenu icon="ellipsis" label={topic.title} items={topicMenu} />
                </View>
              ) : null}
            </View>
          ),
        });
      });
    }

    if (organizing) {
      items.push(
        noteItem(
          "topics/organize-actions",
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, paddingTop: 12 }}>
            <Action label={gt`Add area`} onPress={() => setSheet({ kind: "area" })} />
            <Action label={gt`Assign document`} onPress={() => setSheet({ kind: "assign" })} />
          </View>,
        ),
      );
    }
  }

  return (
    <View style={{ flex: 1 }}>
      <PageList
        items={items}
        refresh={{
          active: (read.data === undefined && !read.error) || decisions.refreshing,
          onRefresh: () => {
            if (showsDecisions) decisions.reload();
            setOverrideData(null);
            read.reload();
          },
        }}
        header={
          <View style={{ paddingHorizontal: 16, gap: 10, paddingBottom: 8 }}>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={{ gap: 6 }}
            >
              {TOPIC_CATEGORIES.flatMap((cat) => [
                <ChoiceChip
                  key={cat}
                  label={categoryLabel(cat)}
                  selected={!showsDecisions && cat === category}
                  onPress={() => {
                    setDecisionsChosen(false);
                    setCategory(cat);
                  }}
                />,
                ...(cat === "current" && hasDecisions
                  ? [
                      <ChoiceChip
                        key="decisions"
                        label={gt({ context: "what is settled and applies in a Space" })`Decisions`}
                        selected={showsDecisions}
                        onPress={() => {
                          toggleOrganize(false);
                          setDecisionsChosen(true);
                        }}
                      />,
                    ]
                  : []),
              ])}
            </ScrollView>

            {!organizing ? (
              <TextInput
                value={query}
                onChangeText={setQuery}
                placeholder={showsDecisions ? gt`Search decisions…` : gt`Search topics…`}
                placeholderTextColor={colors.muted}
                clearButtonMode="while-editing"
                style={{
                  minHeight: 42,
                  paddingHorizontal: 12,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: colors.rim,
                  backgroundColor: colors.surface,
                  color: colors.text,
                  fontSize: 15,
                }}
              />
            ) : null}

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
              }}
            >
              {!organizing && projects.length > 0 ? (
                <Menu
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={selectedProjectLabel}
                  actions={menuActionsFromAppBarItems(projectMenuItems)}
                  onPressAction={({ nativeEvent }) =>
                    findAppBarMenuItem(projectMenuItems, nativeEvent.event)?.onPress()
                  }
                >
                  <View
                    style={{
                      minHeight: 40,
                      paddingHorizontal: 12,
                      borderRadius: 10,
                      borderWidth: 1,
                      borderColor: colors.rim,
                      backgroundColor: colors.surface,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                    }}
                  >
                    <Text style={{ color: colors.text, fontSize: 14 }}>{selectedProjectLabel}</Text>
                    <SymbolView name="chevron.down" size={12} tintColor={colors.muted} />
                  </View>
                </Menu>
              ) : (
                <View />
              )}
              {data && !showsDecisions ? (
                <Action
                  label={organizing ? gt`Done` : gt`Organize`}
                  onPress={() => toggleOrganize(!organizing)}
                />
              ) : null}
            </View>
          </View>
        }
      />

      {notice ? (
        <Toast
          message={notice.text}
          action={
            notice.undo
              ? {
                  label: gt`Undo`,
                  onPress: () => {
                    if (notice.undo) void undoRemove(notice.undo);
                  },
                }
              : undefined
          }
          onDismiss={() => setNotice(null)}
        />
      ) : null}

      {sheet?.kind === "area" ? (
        <AreaSheet
          existing={sheet.existing}
          defaultCategory={category}
          categoryLabel={categoryLabel}
          onClose={() => setSheet(null)}
          onSave={async (payload) => {
            await applyMutation({ action: "upsertArea", ...payload });
            setCategory(payload.category);
            setSheet(null);
          }}
        />
      ) : null}

      {sheet?.kind === "edit-topic" && data ? (
        <EditTopicSheet
          topic={sheet.topic}
          mode={sheet.mode}
          areas={data.areas}
          categoryLabel={categoryLabel}
          onClose={() => setSheet(null)}
          onSave={async (payload) => {
            await applyMutation({ action: "upsertTopic", ...payload });
            setCategory(payload.category);
            setSheet(null);
          }}
        />
      ) : null}

      {sheet?.kind === "assign" && data ? (
        <AssignDocumentSheet
          spaceId={spaceId}
          spaceName={spaceName}
          areas={data.areas}
          defaultCategory={category}
          presetAreaId={sheet.presetAreaId}
          categoryLabel={categoryLabel}
          onClose={() => setSheet(null)}
          onSave={async ({ newAreaTitle, areaId, category: nextCat, ...rest }) => {
            let targetAreaId = areaId;
            if (!targetAreaId && newAreaTitle) {
              const created = await applyMutation({
                action: "upsertArea",
                category: nextCat,
                title: newAreaTitle,
              });
              targetAreaId = created.areaId ?? "";
            }
            await applyMutation({
              action: "upsertTopic",
              areaId: targetAreaId,
              ...rest,
            });
            setCategory(nextCat);
            setSheet(null);
          }}
        />
      ) : null}
    </View>
  );
}

function AreaSheet({
  existing,
  defaultCategory,
  categoryLabel,
  onClose,
  onSave,
}: {
  existing?: SpaceTopicArea;
  defaultCategory: TopicCategory;
  categoryLabel: (cat: TopicCategory) => string;
  onClose: () => void;
  onSave: (payload: {
    id?: string;
    category: TopicCategory;
    title: string;
    description: string;
  }) => Promise<void>;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [title, setTitle] = useState(existing?.title ?? "");
  const [description, setDescription] = useState(existing?.description ?? "");
  const [cat, setCat] = useState<TopicCategory>(existing?.category ?? defaultCategory);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!title.trim() || saving) return;
    setSaving(true);
    setError(null);
    const payload = {
      ...(existing ? { id: existing.id } : {}),
      category: cat,
      title: title.trim(),
      description: description.trim(),
    };
    try {
      await onSave(payload);
    } catch {
      setError(gt`Couldn’t save changes.`);
      setSaving(false);
    }
  };

  return (
    <Sheet title={existing ? gt`Edit` : gt`Add area`} onClose={onClose}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Area name`}</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          placeholder={gt`Area name`}
          placeholderTextColor={colors.muted}
          style={{
            minHeight: 44,
            paddingHorizontal: 12,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.rim,
            color: colors.text,
          }}
        />
        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Description (optional)`}</Text>
        <TextInput
          value={description}
          onChangeText={setDescription}
          placeholder={gt`Description (optional)`}
          placeholderTextColor={colors.muted}
          multiline
          style={{
            minHeight: 68,
            padding: 12,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.rim,
            color: colors.text,
          }}
        />
        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Category`}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {TOPIC_CATEGORIES.map((item) => (
            <ChoiceChip
              key={item}
              selected={item === cat}
              label={categoryLabel(item)}
              onPress={() => setCat(item)}
            />
          ))}
        </View>
        {error ? <Text style={{ color: "#d9534f" }}>{error}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: 8 }}>
          <Action label={gt`Cancel`} onPress={onClose} />
          <Action
            disabled={!title.trim() || saving}
            label={gt`Save`}
            onPress={() => void submit()}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}

function EditTopicSheet({
  topic,
  mode,
  areas,
  categoryLabel,
  onClose,
  onSave,
}: {
  topic: SpaceTopicEntry;
  mode: "edit" | "move";
  areas: readonly SpaceTopicArea[];
  categoryLabel: (cat: TopicCategory) => string;
  onClose: () => void;
  onSave: (payload: {
    id: string;
    areaId: string;
    category: TopicCategory;
    title: string;
    description: string;
    targetSpaceId: string;
    targetPath: string;
    targetItemId: string | null;
  }) => Promise<void>;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [title, setTitle] = useState(topic.title);
  const [description, setDescription] = useState(topic.description);
  const [cat, setCat] = useState<TopicCategory>(topic.category);
  const [areaId, setAreaId] = useState(topic.areaId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const categoryAreas = areas.filter((area) => area.category === cat);
  const effectiveAreaId = categoryAreas.some((area) => area.id === areaId)
    ? areaId
    : (categoryAreas[0]?.id ?? "");

  const submit = async () => {
    if (!effectiveAreaId || !title.trim() || saving) return;
    setSaving(true);
    setError(null);
    const payload = {
      id: topic.id,
      areaId: effectiveAreaId,
      category: cat,
      title: mode === "move" ? topic.title : title.trim(),
      description: mode === "move" ? topic.description : description.trim(),
      targetSpaceId: topic.targetSpaceId,
      targetPath: topic.targetPath,
      targetItemId: topic.targetItemId,
    };
    try {
      await onSave(payload);
    } catch {
      setError(gt`Couldn’t save changes.`);
      setSaving(false);
    }
  };

  return (
    <Sheet title={mode === "move" ? gt`Move` : gt`Edit`} onClose={onClose}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        {mode === "edit" ? (
          <>
            <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Topic name`}</Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              placeholder={gt`Topic name`}
              placeholderTextColor={colors.muted}
              style={{
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: colors.rim,
                color: colors.text,
              }}
            />
            <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Description (optional)`}</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder={gt`Description (optional)`}
              placeholderTextColor={colors.muted}
              multiline
              style={{
                minHeight: 68,
                padding: 12,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: colors.rim,
                color: colors.text,
              }}
            />
          </>
        ) : null}
        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Category`}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {TOPIC_CATEGORIES.map((item) => (
            <ChoiceChip
              key={item}
              selected={item === cat}
              label={categoryLabel(item)}
              onPress={() => setCat(item)}
            />
          ))}
        </View>
        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Area`}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {categoryAreas.map((area) => (
            <ChoiceChip
              key={area.id}
              selected={area.id === effectiveAreaId}
              label={area.title}
              onPress={() => setAreaId(area.id)}
            />
          ))}
        </View>
        {error ? <Text style={{ color: "#d9534f" }}>{error}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: 8 }}>
          <Action label={gt`Cancel`} onPress={onClose} />
          <Action
            disabled={!effectiveAreaId || !title.trim() || saving}
            label={gt`Save`}
            onPress={() => void submit()}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}

function AssignDocumentSheet({
  spaceId,
  spaceName,
  areas,
  defaultCategory,
  presetAreaId,
  categoryLabel,
  onClose,
  onSave,
}: {
  spaceId: string;
  spaceName: string;
  areas: readonly SpaceTopicArea[];
  defaultCategory: TopicCategory;
  presetAreaId?: string;
  categoryLabel: (cat: TopicCategory) => string;
  onClose: () => void;
  onSave: (payload: {
    areaId: string;
    newAreaTitle?: string;
    category: TopicCategory;
    title: string;
    description: string;
    targetSpaceId: string;
    targetPath: string;
    targetItemId: string | null;
  }) => Promise<void>;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const loadDocs = useCallback(
    (signal: AbortSignal) => readSpaceTopics(spaceId, true, signal),
    [spaceId],
  );
  const docsRead = useTetRead(loadDocs, true, spaceId);
  const docs = docsRead.last?.documents ?? [];

  const presetArea = presetAreaId ? areas.find((a) => a.id === presetAreaId) : undefined;
  const [docSearch, setDocSearch] = useState("");
  const [selectedDoc, setSelectedDoc] = useState<SpaceTopicDocument | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [description, setDescription] = useState("");
  const [cat, setCat] = useState<TopicCategory>(presetArea?.category ?? defaultCategory);
  const [areaId, setAreaId] = useState(presetAreaId ?? "");
  const [newAreaTitle, setNewAreaTitle] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = selectedDoc ?? docs[0] ?? null;
  const categoryAreas = areas.filter((area) => area.category === cat);
  const creatingArea = areaId === "__new__" || categoryAreas.length === 0;
  const effectiveAreaId = creatingArea
    ? ""
    : categoryAreas.some((area) => area.id === areaId)
      ? areaId
      : (categoryAreas[0]?.id ?? "");

  const nameCounts = new Map<string, number>();
  for (const doc of docs) nameCounts.set(doc.name, (nameCounts.get(doc.name) ?? 0) + 1);
  const foldedSearch = foldTopicText(docSearch.trim());
  const filteredDocs = foldedSearch
    ? docs.filter(
        (doc) =>
          foldTopicText(doc.name).includes(foldedSearch) ||
          foldTopicText(doc.path).includes(foldedSearch) ||
          foldTopicText(doc.projectName ?? spaceName).includes(foldedSearch),
      )
    : docs;

  const effectiveTitle = title ?? (chosen ? chosen.name.replace(/\.[^.]+$/, "") : "");

  const submit = async () => {
    if (!chosen || !effectiveTitle.trim() || saving) return;
    if (creatingArea && !newAreaTitle.trim()) return;
    setSaving(true);
    setError(null);
    const payload = {
      areaId: effectiveAreaId,
      ...(creatingArea ? { newAreaTitle: newAreaTitle.trim() } : {}),
      category: cat,
      title: effectiveTitle.trim(),
      description: description.trim(),
      targetSpaceId: chosen.spaceId,
      targetPath: chosen.path,
      targetItemId: chosen.itemId,
    };
    try {
      await onSave(payload);
    } catch {
      setError(gt`Couldn’t save changes.`);
      setSaving(false);
    }
  };

  return (
    <Sheet tall title={gt`Assign document`} onClose={onClose}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Choose document`}</Text>
        <TextInput
          value={docSearch}
          onChangeText={setDocSearch}
          placeholder={gt`Search documents…`}
          placeholderTextColor={colors.muted}
          style={{
            minHeight: 42,
            paddingHorizontal: 12,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.rim,
            color: colors.text,
          }}
        />
        <View
          style={{
            maxHeight: 180,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.rim,
            overflow: "hidden",
          }}
        >
          <ScrollView nestedScrollEnabled>
            {filteredDocs.map((doc) => {
              const dup = (nameCounts.get(doc.name) ?? 0) > 1;
              const active =
                chosen !== null && chosen.spaceId === doc.spaceId && chosen.path === doc.path;
              return (
                <Pressable
                  key={`${doc.spaceId}/${doc.path}`}
                  onPress={() => {
                    setSelectedDoc(doc);
                  }}
                  style={{
                    minHeight: 44,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                    backgroundColor: active ? colors.surface : "transparent",
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      flex: 1,
                      color: active ? colors.accent : colors.text,
                      fontWeight: active ? "600" : "400",
                    }}
                  >
                    {dup ? doc.path : doc.name}
                  </Text>
                  <Text style={{ color: colors.muted, fontSize: 12 }}>
                    {doc.projectName ?? spaceName}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Topic name`}</Text>
        <TextInput
          value={effectiveTitle}
          onChangeText={setTitle}
          placeholder={gt`Topic name`}
          placeholderTextColor={colors.muted}
          style={{
            minHeight: 44,
            paddingHorizontal: 12,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.rim,
            color: colors.text,
          }}
        />

        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Description (optional)`}</Text>
        <TextInput
          value={description}
          onChangeText={setDescription}
          placeholder={gt`Description (optional)`}
          placeholderTextColor={colors.muted}
          style={{
            minHeight: 44,
            paddingHorizontal: 12,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: colors.rim,
            color: colors.text,
          }}
        />

        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Category`}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {TOPIC_CATEGORIES.map((item) => (
            <ChoiceChip
              key={item}
              selected={item === cat}
              label={categoryLabel(item)}
              onPress={() => setCat(item)}
            />
          ))}
        </View>

        <Text style={{ color: colors.muted, fontSize: 13 }}>{gt`Area`}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {categoryAreas.map((area) => (
            <ChoiceChip
              key={area.id}
              selected={!creatingArea && area.id === effectiveAreaId}
              label={area.title}
              onPress={() => setAreaId(area.id)}
            />
          ))}
          <ChoiceChip
            selected={creatingArea}
            label={gt`Add area`}
            onPress={() => setAreaId("__new__")}
          />
        </View>
        {creatingArea ? (
          <TextInput
            value={newAreaTitle}
            onChangeText={setNewAreaTitle}
            placeholder={gt`Area name`}
            placeholderTextColor={colors.muted}
            style={{
              minHeight: 44,
              paddingHorizontal: 12,
              borderRadius: 10,
              borderWidth: 1,
              borderColor: colors.rim,
              color: colors.text,
            }}
          />
        ) : null}

        {error ? <Text style={{ color: "#d9534f" }}>{error}</Text> : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8, paddingTop: 8 }}>
          <Action label={gt`Cancel`} onPress={onClose} />
          <Action
            disabled={
              !chosen || !effectiveTitle.trim() || (creatingArea && !newAreaTitle.trim()) || saving
            }
            label={gt`Save`}
            onPress={() => void submit()}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}

function ChoiceChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={{
        minHeight: 36,
        paddingHorizontal: 12,
        borderRadius: 18,
        justifyContent: "center",
        backgroundColor: selected ? colors.accent : colors.surface,
        borderWidth: 1,
        borderColor: selected ? colors.accent : colors.rim,
      }}
    >
      <Text
        style={{
          color: selected ? "#ffffff" : colors.text,
          fontSize: 13.5,
          fontWeight: selected ? "600" : "500",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
