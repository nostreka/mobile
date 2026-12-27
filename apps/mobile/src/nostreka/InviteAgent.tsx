import { useAtomValue } from "@effect/atom-react";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { ScrollView, Text, TextInput, View } from "react-native";
import { Sheet } from "../components/ui/Sheet";
import { labeledSpaceName } from "../i18n/spaceName";
import { environmentServerConfigsAtom } from "../state/server";
import { steadyNavigationThreadShellsAtom } from "../state/threads";
import type { InvitedThread } from "./connect/browser-page.mjs";
import { useLandscapeColors } from "./Landscape";
import { invitedThread } from "./pageInvites";
import { styles } from "./TetControls";
import { Row } from "./TetPage";
import { useReading, useThreadListFilter, useThreadSpaces } from "./useReading";

const MAX_SHOWN = 40;

/** Chooses the one thread whose agent may see a personal page. */
export function InviteAgent({
  onInvite,
  onNewThread,
  onClose,
}: {
  onInvite: (target: InvitedThread) => void;
  onNewThread: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const [search, setSearch] = useState("");
  const configs = useAtomValue(environmentServerConfigsAtom);
  const filter = useThreadListFilter();
  const { hosts, state } = useReading();
  const { spaces, spaceOf } = useThreadSpaces();
  const query = search.trim().toLocaleLowerCase();
  const choices = filter(useAtomValue(steadyNavigationThreadShellsAtom), true)
    .flatMap((thread) => {
      const { environmentId } = thread;
      const target = invitedThread(environmentId, thread.id);
      const usable =
        !thread.archivedAt &&
        thread.lineage.relationshipToParent !== "subagent" &&
        state(environmentId) === "live" &&
        configs.get(environmentId)?.environment.capabilities.serverBrowser === true;
      if (!target || !usable) return [];
      const space = spaceOf(environmentId, thread.id);
      const place = [
        spaces.length > 1 || space?.archived ? labeledSpaceName(space, gt) : null,
        hosts.length > 1
          ? hosts.find((host) => host.environmentId === environmentId)?.environmentLabel
          : null,
      ];
      const where = place.filter(Boolean).join(" · ");
      const found = `${thread.title} ${where}`.toLocaleLowerCase().includes(query);
      return found ? [{ thread, target, where }] : [];
    })
    .sort((a, b) => Date.parse(b.thread.updatedAt) - Date.parse(a.thread.updatedAt))
    .slice(0, MAX_SHOWN);
  return (
    <Sheet title={gt`Invite agent`} onClose={onClose}>
      <ScrollView
        // On iOS a sheet reports each touch twice. With "handled", the second one takes the tap away
        // from the button while the keyboard is open.
        keyboardShouldPersistTaps="always"
        keyboardDismissMode="interactive"
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: colors.paper }}
        contentContainerStyle={{ padding: 16, gap: 8 }}
      >
        <Text style={{ color: colors.muted }}>
          {gt`The agent in the thread you choose sees this page until you stop sharing it. It can use the page after you release control. It gets none of your other tabs.`}
        </Text>
        <TextInput
          accessibilityLabel={gt`Search threads`}
          placeholder={gt`Search threads`}
          placeholderTextColor={colors.muted}
          autoCorrect={false}
          value={search}
          onChangeText={setSearch}
          style={[styles.input, { color: colors.text, backgroundColor: colors.quiet }]}
        />
        <View>
          {query ? null : <Row title={gt`New thread`} onPress={onNewThread} />}
          {choices.map(({ thread, target, where }) => (
            <Row
              key={JSON.stringify([thread.environmentId, thread.id])}
              title={thread.title}
              subtitle={where || undefined}
              onPress={() => onInvite(target)}
            />
          ))}
        </View>
        {choices.length ? null : (
          <Text accessibilityLiveRegion="polite" style={{ color: colors.muted }}>
            {query
              ? gt`No results`
              : gt`No thread is on an online computer that can use remote tabs.`}
          </Text>
        )}
      </ScrollView>
    </Sheet>
  );
}
