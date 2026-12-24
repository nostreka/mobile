import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { linkedPullRequestMenuTitle } from "@t3tools/client-runtime/thread-pull-requests";
import {
  ProjectId,
  type EnvironmentId,
  type ThreadPullRequestLink,
  type ThreadPullRequestSnapshot,
} from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { use, useEffect, useEffectEvent, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { PullRequestGlyph } from "../features/pull-requests/pullRequestGlyphs";
import { pullRequestStatus } from "../features/pull-requests/pullRequestStatus";
import { environmentPresentations } from "../state/presentation";
import { useReconciledThreadPullRequests } from "../state/pull-request-observations";
import { serverEnvironment } from "../state/server";
import { useAtomQueryRunner } from "../state/use-atom-query-runner";
import { pullRequestSummaryAtom } from "../state/use-thread-pr";
import { useLandscapeColors } from "./Landscape";
import {
  hasPullRequestConflict,
  needsAttention,
  shownPullRequests,
  worstFirst,
} from "./pullRequests";

/** Whether the computer belongs to someone else, as it says itself. */
const guestAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    const people = get(serverEnvironment.people({ environmentId, input: {} }));
    return (
      AsyncResult.isSuccess(people) &&
      people.value.selfSubject !== people.value.environmentOwnerSubject
    );
  }),
);
const notGuestAtom = Atom.make(false);

function useShownPullRequests(thread: EnvironmentThreadShell) {
  // Most threads have none, and then nobody needs to be asked.
  const guest = useAtomValue(
    thread.pullRequests?.length ? guestAtom(thread.environmentId) : notGuestAtom,
  );
  return useReconciledThreadPullRequests(thread.environmentId, shownPullRequests(thread, guest));
}

/** What the desktop writes next to a pull request: its state, a conflict and its checks. */
export function usePullRequestStatusText() {
  const gt = useGT();
  const m = useMessages();
  return (snapshot: ThreadPullRequestSnapshot | null) => {
    if (snapshot === null) return gt({ context: "pull request state" })`Unknown`;
    const checks = {
      failing: gt`CI failed`,
      passing: gt`CI passed`,
      pending: gt`CI running`,
    };
    return [
      pullRequestStatus(snapshot, m).label,
      hasPullRequestConflict(snapshot) && gt({ context: "pull request state" })`Conflict`,
      snapshot.checksState && checks[snapshot.checksState],
    ]
      .filter(Boolean)
      .join(" · ");
  };
}

/** Asks the computer for the current state. A merged one is final, so only a tap asks about it. */
export function useRefreshPullRequests(thread: EnvironmentThreadShell | null) {
  const registry = use(RegistryContext);
  const read = useAtomQueryRunner(pullRequestSummaryAtom, {
    refresh: true,
    reportFailure: false,
    reportDefect: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const refresh = async (links: ReadonlyArray<ThreadPullRequestLink>, manual: boolean) => {
    if (thread === null) return;
    const { environmentId } = thread;
    // Without a connection the query hands back its saved answer, which nobody has just read.
    const computer = registry.get(environmentPresentations.presentationAtom(environmentId));
    if (computer?.connection.phase !== "connected") return setFailed(true);
    setRefreshing(true);
    const answers = await Promise.all(
      links.map(async (link) => {
        if (!manual && link.snapshot?.state === "merged") return true;
        const { host, repository, number } = link;
        const result = await read({
          environmentId,
          input: {
            // The computer's own name for a thread without a project.
            projectId: thread.projectId ?? ProjectId.make("seszat:host-pull-requests"),
            host,
            repository,
            number,
          },
        });
        return AsyncResult.isSuccess(result);
      }),
    );
    setFailed(answers.includes(false));
    setRefreshing(false);
  };
  return { refreshing, failed, refresh };
}

/** The thread's pull requests on a header line of their own, worst first. Nothing when there are none. */
export function ThreadPullRequestsButton({
  thread,
  live,
}: {
  readonly thread: EnvironmentThreadShell;
  readonly live: boolean;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const navigation = useNavigation();
  const statusText = usePullRequestStatusText();
  const links = worstFirst(useShownPullRequests(thread));
  const { refresh } = useRefreshPullRequests(thread);
  const readOnce = useEffectEvent(() => void refresh(links, false));
  const ask = live && links.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opening a thread asks its computer for the state now
  useEffect(() => {
    if (ask) readOnce();
  }, [ask]);
  const first = links[0];
  if (!first) return null;
  const status = statusText(first.snapshot);
  const color = needsAttention(first) ? colors.danger : colors.text;
  return (
    <View
      pointerEvents="box-none"
      style={{ width: "100%", paddingHorizontal: 8, alignItems: "flex-start" }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          links.length > 1
            ? gt`Pull requests: ${{ count: links.length }}. ${{ status }}`
            : gt`Pull request ${{ number: first.number }}. ${{ status }}`
        }
        hitSlop={{ top: 6, bottom: 8 }}
        onPress={() =>
          navigation.navigate("ThreadPullRequests", {
            environmentId: thread.environmentId,
            threadId: thread.id,
          })
        }
        style={({ pressed }) => ({
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          minHeight: 30,
          maxWidth: "100%",
          paddingHorizontal: 10,
          borderRadius: 15,
          borderWidth: 1,
          borderColor: colors.rim,
          backgroundColor: pressed ? colors.surface : colors.quiet,
        })}
      >
        <SymbolView name={PullRequestGlyph.pullRequest} size={14} tintColor={color} />
        <Text
          numberOfLines={1}
          style={{ flexShrink: 1, color, fontSize: 12.5, lineHeight: 17, fontWeight: "500" }}
        >
          {links.length > 1 ? `${links.length} PR` : `#${first.number}`}
          {" · "}
          {status}
        </Text>
      </Pressable>
    </View>
  );
}

/** Marks a thread in the list, in the row's own line, only for a failed check or a conflict. */
export function PullRequestMark({ thread }: { readonly thread: EnvironmentThreadShell }) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const link = useShownPullRequests(thread).find(needsAttention);
  if (!link) return null;
  const name = linkedPullRequestMenuTitle(link);
  return (
    <>
      {" · "}
      <Text style={{ color: colors.danger, fontWeight: "500" }}>
        {hasPullRequestConflict(link.snapshot)
          ? gt`${{ name }}: conflict`
          : gt`${{ name }}: CI failed`}
      </Text>
    </>
  );
}
