import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AuthFilesystemReadScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  type ConversationRangeDiffInput,
  type EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { use, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { SymbolView, type AppSymbolName } from "../components/ui/AppSymbol";
import { Menu } from "../components/ui/Menu";
import { menuActionsFromAppBarItems, findAppBarMenuItem } from "../components/ui/menuActionItems";
import { stagePendingTerminalLaunch } from "../features/terminal/terminalLaunchContext";
import { uuidv4 } from "../lib/uuid";
import { useEnvironmentQuery } from "../state/query";
import { conversationLocationEnvironment as api } from "../state/review";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { ConversationContext } from "./conversationContext";
import { proWorkspace } from "./shell";
import { useLandscapeColors } from "./Landscape";

function Action({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon?: AppSymbolName;
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const colors = useLandscapeColors();
  return (
    <Pressable
      disabled={disabled}
      accessibilityRole="button"
      onPress={onPress}
      style={{
        paddingHorizontal: 6,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        minWidth: 44,
        flexShrink: 1,
        minHeight: 44,
        justifyContent: "center",
        opacity: disabled ? 0.45 : 1,
      }}
    >
      {icon ? <SymbolView name={icon} size={16} tintColor={colors.muted} /> : null}
      <Text
        numberOfLines={1}
        style={{
          color: icon ? colors.muted : colors.accent,
          fontSize: icon ? 13 : 14,
          fontWeight: "500",
          maxWidth: 215,
          flexShrink: 1,
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function Changes({
  environmentId,
  threadId,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [range, setRange] = useState<ConversationRangeDiffInput | null>(null);
  const changes = useEnvironmentQuery(api.changes({ environmentId, input: { threadId } }));
  const patch = useEnvironmentQuery(range ? api.rangeDiff({ environmentId, input: range }) : null);
  if (range)
    return (
      <>
        <Action label={gt`Back to changes`} onPress={() => setRange(null)} />
        {patch.data?.truncated ? (
          <Text style={{ color: colors.question }}>{gt`Partial diff`}</Text>
        ) : null}
        <Text selectable style={{ color: colors.text, fontSize: 13 }}>
          {patch.error ??
            patch.data?.diff ??
            (patch.isSuccess ? gt`Diff unavailable` : gt`Loading…`)}
        </Text>
      </>
    );
  return (
    <>
      <Action label={gt`Refresh`} onPress={changes.refresh} />
      {changes.error || !changes.data?.repositories.length ? (
        <Text style={{ color: colors.muted }}>
          {changes.error ?? (changes.isSuccess ? gt`No changes` : gt`Loading…`)}
        </Text>
      ) : null}
      {changes.data?.limits.map((limit) => (
        <Text key={limit} style={{ color: colors.question }}>
          {limit}
        </Text>
      ))}
      {changes.data?.repositories.map((repo) => (
        <View key={repo.id} style={{ gap: 8 }}>
          <Text style={{ fontWeight: "600", fontSize: 18, color: colors.text }}>{repo.name}</Text>
          {repo.locations.map((location) => (
            <View key={location.threadId + location.locationId}>
              <Text selectable style={{ color: colors.muted }}>
                {[location.branch, location.cwd, location.availability].filter(Boolean).join(" · ")}
              </Text>
              {location.coverage.hasCoverageGaps || location.coverage.error ? (
                <Text style={{ color: colors.question }}>
                  {location.coverage.error ?? gt`Incomplete history`}
                </Text>
              ) : null}
              {location.ranges.map((item) => (
                <Action
                  key={item.id}
                  label={item.title}
                  onPress={() =>
                    setRange({
                      threadId,
                      locationId: location.locationId,
                      fromCommit: item.fromCommit,
                      toCommit: item.toCommit,
                    })
                  }
                />
              ))}
            </View>
          ))}
        </View>
      ))}
    </>
  );
}

export function useProLocations(
  environmentId: EnvironmentId | null,
  threadId: string | null,
  live: boolean,
  defaultCwd: string | null,
) {
  const conversation = use(ConversationContext);
  const [selection, select] = useState<{
    environmentId: EnvironmentId | null;
    threadId: string | null;
    id: string;
  } | null>(null);
  const locations = useEnvironmentQuery(
    live && conversation?.pro && environmentId && threadId
      ? api.locations({ environmentId, input: { threadId: ThreadId.make(threadId) } })
      : null,
  );
  const attachments =
    locations.data?.attachments.filter((item) => item.attachment.detachedAt === null) ?? [];
  const selected =
    selection && selection.environmentId === environmentId && selection.threadId === threadId
      ? selection.id
      : null;
  return {
    locations,
    attachments,
    setSelected: (id: string) => select({ environmentId, threadId, id }),
    ...proWorkspace(attachments, selected, defaultCwd),
  };
}

export function ProTools({
  environmentId,
  threadId: rawId,
  workspace,
  items,
}: {
  environmentId: EnvironmentId;
  threadId: string;
  workspace: ReturnType<typeof useProLocations>;
  items: readonly AppBarMenuItem[];
}) {
  const threadId = ThreadId.make(rawId);
  const target = { environmentId, threadId };
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const [panel, setPanel] = useState<"locations" | "changes" | null>(null);
  const { locations, attachments, active, cwd, setSelected } = workspace;
  const retry = useAtomCommand(api.retry);
  const allowed = useAtomValue(api.retry.permissionAtom(environmentId));
  const read = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const terminalRead = useEnvironmentScope(environmentId, AuthTerminalReadScope);
  const terminalOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const targeting = !active && (locations.isPending || !!locations.error);
  const operations = locations.data?.operations.filter((item) => item.status !== "ready") ?? [];
  const locationWarning = operations.length > 0 || !!locations.error;
  const more: AppBarMenuItem[] = [];
  if (locations.data || locations.error) {
    more.push({
      id: "locations",
      title: gt`Locations`,
      icon: locationWarning ? "exclamationmark.triangle" : "folder",
      subtitle: [active?.repository?.displayName ?? active?.location.cwd, active?.branch]
        .filter(Boolean)
        .join(" · "),
      onPress: () => {
        locations.refresh();
        setPanel("locations");
      },
    });
  }
  const review = findAppBarMenuItem(items, "git-review");
  if (review && !review.disabled) {
    more.push(review);
  } else {
    more.push({
      id: "git-review",
      title: gt`Review`,
      icon: "doc.text",
      disabled: targeting || !read || !cwd,
      onPress: () =>
        navigation.navigate("ThreadReview", {
          ...target,
          ...(active ? { cwd: active.location.cwd } : {}),
        }),
    });
  }
  more.push(...items.filter((item) => item.id !== "git-review"));
  const close = () => setPanel(null);
  const openTerminal = () => {
    if (!cwd) return;
    if (!active) {
      navigation.navigate("ThreadTerminal", target);
      return;
    }
    const launchTarget = { ...target, terminalId: uuidv4() };
    stagePendingTerminalLaunch({
      target: launchTarget,
      launch: { cwd, worktreePath: active.attachment.worktreePath },
    });
    navigation.navigate("ThreadTerminal", launchTarget);
  };
  return (
    <>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          borderBottomWidth: 1,
          borderColor: colors.line,
          backgroundColor: colors.paper,
        }}
      >
        <View
          style={{
            flex: 1,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 9,
          }}
        >
          {locations.data ? (
            <Action
              icon="file.diff"
              label={gt`Changes`}
              disabled={!read}
              onPress={() => setPanel("changes")}
            />
          ) : null}
          <Action
            icon="folder"
            label={gt`Files`}
            disabled={targeting || !read || !cwd}
            onPress={() => {
              if (cwd) navigation.navigate("ThreadFiles", { ...target, cwd });
            }}
          />
          <Action
            icon="terminal"
            label={gt`Terminal`}
            disabled={
              targeting ||
              !terminalRead ||
              !cwd ||
              (!!active && (!terminalOperate || active.attachment.role === "reference"))
            }
            onPress={openTerminal}
          />
        </View>
        <Menu
          accessible
          accessibilityRole="button"
          accessibilityLabel={gt`More`}
          actions={menuActionsFromAppBarItems(more)}
          onPressAction={({ nativeEvent }) =>
            findAppBarMenuItem(more, nativeEvent.event)?.onPress()
          }
        >
          <View style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}>
            <SymbolView name="ellipsis" size={20} tintColor={colors.accent} weight="semibold" />
            {locationWarning ? (
              <View
                style={{
                  position: "absolute",
                  top: 8,
                  right: 6,
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  backgroundColor: colors.question,
                }}
              />
            ) : null}
          </View>
        </Menu>
      </View>
      {panel ? (
        <Modal onRequestClose={close} animationType="none">
          <SafeAreaView style={{ flex: 1, paddingHorizontal: 16, backgroundColor: colors.paper }}>
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <Text style={{ fontSize: 20, fontWeight: "600", color: colors.text }}>
                {panel === "locations" ? gt`Locations` : gt`Changes`}
              </Text>
              <Action label={gt`Close`} onPress={close} />
            </View>
            <ScrollView contentContainerStyle={{ gap: 16, paddingVertical: 16 }}>
              {panel === "changes" ? (
                <Changes {...target} />
              ) : (
                <>
                  <Action label={gt`Refresh`} onPress={locations.refresh} />
                  {locations.error ? (
                    <Text style={{ color: colors.question }}>{locations.error}</Text>
                  ) : null}
                  {attachments.map((item) => (
                    <Pressable
                      key={item.attachment.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: item === active }}
                      onPress={() => {
                        setSelected(item.location.id);
                        close();
                      }}
                      style={{ gap: 6, paddingVertical: 8 }}
                    >
                      <Text
                        style={{
                          color: item === active ? colors.accent : colors.text,
                          fontWeight: "600",
                        }}
                      >
                        {[
                          item.repository?.displayName ?? item.location.cwd.split("/").pop(),
                          item.branch,
                          item.attachment.role === "working"
                            ? gt({ context: "editable repository location" })`Working`
                            : gt`Reference`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </Text>
                      <Text style={{ color: colors.muted }}>{item.location.cwd}</Text>
                    </Pressable>
                  ))}
                  {!attachments.length && !operations.length && !locations.error ? (
                    <Text style={{ color: colors.muted }}>{gt`No attached locations`}</Text>
                  ) : null}
                  {operations.map((item) => (
                    <View key={item.commandId}>
                      <Text style={{ color: colors.text }}>{item.error ?? item.status}</Text>
                      {item.status === "failed" ? (
                        <Action
                          label={gt`Retry`}
                          disabled={!allowed}
                          onPress={() =>
                            void retry({
                              environmentId,
                              input: { threadId, commandId: item.commandId },
                            })
                          }
                        />
                      ) : null}
                    </View>
                  ))}
                </>
              )}
            </ScrollView>
          </SafeAreaView>
        </Modal>
      ) : null}
    </>
  );
}
