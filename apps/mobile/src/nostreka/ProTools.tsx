import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import {
  AuthFilesystemReadScope,
  AuthTerminalOperateScope,
  AuthTerminalReadScope,
  CommandId,
  type ConversationLocationManagedReference,
  type EnvironmentId,
  LocationId,
  ThreadId,
} from "@t3tools/contracts";
import { part, plural, useGT } from "gt-react-native";
import { use, useState } from "react";
import { Modal, Pressable, ScrollView, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { AppBarMenuItem } from "../components/ui/AppBar.types";
import { useRelativeTime } from "../components/RelativeTime";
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
import { preferredPrepareSource, proWorkspace } from "./shell";
import { useDevLinks } from "./useDevLinks";
import { useThreadResourceAccess } from "./useConnectSession";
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

function ManagedReference({ reference }: { reference: ConversationLocationManagedReference }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const time = useRelativeTime(reference.checkedAt);
  return (
    <>
      <Text style={{ color: colors.muted }}>
        {[
          reference.commitSha.slice(0, 8),
          gt`Checked ${{ time }} ago`,
          reference.offline ? gt`Offline` : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      {reference.incomplete && !reference.expired ? (
        <Text style={{ color: colors.question }}>{gt`Submodules or LFS files are missing.`}</Text>
      ) : null}
      {reference.extraFiles && !reference.expired ? (
        <Text style={{ color: colors.question }}>
          {gt`Contains files that aren’t in this commit.`}
        </Text>
      ) : null}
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
  const expired =
    locations.data?.attachments.filter(
      (item) => item.attachment.detachedAt !== null && item.attachment.role === "working",
    ) ?? [];
  const selected =
    selection && selection.environmentId === environmentId && selection.threadId === threadId
      ? selection.id
      : null;
  return {
    locations,
    attachments,
    expired,
    setSelected: (id: string) => select({ environmentId, threadId, id }),
    ...proWorkspace(attachments, selected, defaultCwd),
  };
}

// The permission depends only on `sourceLocationId` being there. An empty ID throws as the app loads.
const PREPARE_LOCATION_PERMISSION_INPUT = {
  change: { type: "prepare", sourceLocationId: LocationId.make("any") },
} as const;

export function ProTools({
  environmentId,
  threadId: rawId,
  workspace,
  items,
  canPublish,
}: {
  environmentId: EnvironmentId;
  threadId: string;
  workspace: ReturnType<typeof useProLocations>;
  items: readonly AppBarMenuItem[];
  /** Whether this thread may have public links; an archived one may not. */
  canPublish: boolean;
}) {
  const threadId = ThreadId.make(rawId);
  const target = { environmentId, threadId };
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const [choosing, setChoosing] = useState(false);
  const { locations, attachments, expired, active, cwd, setSelected } = workspace;
  const change = useAtomCommand(api.change);
  const canPrepare = useAtomValue(
    api.change.permissionAtom(environmentId, PREPARE_LOCATION_PERMISSION_INPUT),
  );
  const retry = useAtomCommand(api.retry);
  const allowed = useAtomValue(api.retry.permissionAtom(environmentId));
  const read = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const threadResources = useThreadResourceAccess(environmentId);
  const canOpenThreadViews = read || threadResources.isConnectHost;
  const terminalRead = useEnvironmentScope(environmentId, AuthTerminalReadScope);
  const terminalOperate = useEnvironmentScope(environmentId, AuthTerminalOperateScope);
  const devLinks = useDevLinks(environmentId, canPublish ? threadId : null);
  const targeting = !active && (locations.isPending || !!locations.error);
  const operations = locations.data?.operations.filter((item) => item.status !== "ready") ?? [];
  const locationWarning = operations.length > 0 || expired.length > 0 || !!locations.error;
  const more: AppBarMenuItem[] = [];
  if (locations.data || locations.error) {
    more.push({
      id: "locations",
      title: gt`Locations`,
      icon: locationWarning ? "exclamationmark.triangle" : "folder",
      subtitle: [
        active?.repository?.displayName ?? active?.location.cwd,
        active?.attachment.managedReference?.branch ?? active?.branch,
      ]
        .filter(Boolean)
        .join(" · "),
      onPress: () => {
        locations.refresh();
        setChoosing(true);
      },
    });
  }
  // The Changes button opens the same review.
  more.push(...items.filter((item) => item.id !== "git-review"));
  if (devLinks) {
    const count = devLinks.links.length;
    more.push({
      id: "dev-links",
      title: gt`Public links`,
      icon: "link",
      subtitle: count
        ? gt`${plural({ count }, { one: part`${{ count }} active`, other: part`${{ count }} active` })}`
        : undefined,
      onPress: () => navigation.navigate("ThreadDevLinks", target),
    });
  }
  const close = () => setChoosing(false);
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
          <Action
            icon="file.diff"
            label={gt`Changes`}
            disabled={
              targeting ||
              !canOpenThreadViews ||
              (!threadResources.isConnectHost && !cwd && !locations.data)
            }
            onPress={() =>
              navigation.navigate("ThreadReview", { ...target, ...(cwd ? { cwd } : {}) })
            }
          />
          <Action
            icon="folder"
            label={gt`Files`}
            disabled={targeting || !canOpenThreadViews || (!threadResources.isConnectHost && !cwd)}
            onPress={() => {
              if (cwd || threadResources.isConnectHost) {
                navigation.navigate("ThreadFiles", { ...target, ...(cwd ? { cwd } : {}) });
              }
            }}
          />
          {terminalRead ? (
            <Action
              icon="terminal"
              label={gt`Terminal`}
              disabled={
                targeting ||
                !cwd ||
                (!!active && (!terminalOperate || active.attachment.role === "reference"))
              }
              onPress={openTerminal}
            />
          ) : null}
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
      {choosing ? (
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
                {gt`Locations`}
              </Text>
              <Action label={gt`Close`} onPress={close} />
            </View>
            <ScrollView contentContainerStyle={{ gap: 16, paddingVertical: 16 }}>
              <Action label={gt`Refresh`} onPress={locations.refresh} />
              {locations.error ? (
                <Text style={{ color: colors.question }}>{locations.error}</Text>
              ) : null}
              {attachments.map((item) => {
                const managed = item.attachment.managedReference;
                const gone = managed?.expired === true;
                return (
                  <Pressable
                    key={item.attachment.id}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: item === active, disabled: gone }}
                    disabled={gone}
                    onPress={() => {
                      setSelected(item.location.id);
                      close();
                    }}
                    style={{ gap: 6, paddingVertical: 8 }}
                  >
                    <Text
                      style={{
                        color: gone ? colors.muted : item === active ? colors.accent : colors.text,
                        fontWeight: "600",
                      }}
                    >
                      {[
                        item.repository?.displayName ?? item.location.cwd.split("/").pop(),
                        managed?.branch ?? item.branch,
                        gone
                          ? gt({ context: "expired workspace location" })`Expired`
                          : item.attachment.role === "working"
                            ? gt({ context: "editable repository location" })`Working`
                            : gt`Reference`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    {managed ? <ManagedReference reference={managed} /> : null}
                    <Text style={{ color: colors.muted }}>{item.location.cwd}</Text>
                  </Pressable>
                );
              })}
              {expired.map((item) => {
                const sourceLocationId = LocationId.make(preferredPrepareSource(item, attachments));
                const preparing = operations.some(
                  (op) =>
                    op.status !== "ready" &&
                    op.status !== "failed" &&
                    "sourceLocationId" in op.change &&
                    op.change.sourceLocationId === sourceLocationId,
                );
                return (
                  <View key={item.attachment.id} style={{ gap: 6, paddingVertical: 8 }}>
                    <Text style={{ color: colors.text, fontWeight: "600" }}>
                      {[
                        item.repository?.displayName ?? item.location.cwd.split("/").pop(),
                        item.branch,
                        gt({ context: "expired workspace location" })`Expired`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </Text>
                    <Text style={{ color: colors.muted }}>{item.location.cwd}</Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      <Action
                        label={preparing ? gt`Preparing…` : gt`Prepare fresh workspace`}
                        disabled={!canPrepare || preparing}
                        onPress={() =>
                          void change({
                            environmentId,
                            input: {
                              commandId: CommandId.make(uuidv4()),
                              threadId,
                              change: { type: "prepare", sourceLocationId },
                            },
                          })
                        }
                      />
                      <Action
                        label={gt`Source history`}
                        disabled={!canOpenThreadViews}
                        onPress={() => {
                          close();
                          navigation.navigate("ThreadReview", target);
                        }}
                      />
                    </View>
                  </View>
                );
              })}
              {!attachments.length && !expired.length && !operations.length && !locations.error ? (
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
            </ScrollView>
          </SafeAreaView>
        </Modal>
      ) : null}
    </>
  );
}
