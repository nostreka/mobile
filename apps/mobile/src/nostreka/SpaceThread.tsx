import { IDLE_THREAD_SELECTION } from "@t3tools/client-runtime/state/thread-selection";
import { useThreadListActions } from "../features/home/useThreadListActions";
import { useNowMinuteMs } from "../lib/clock";
import { useThreadListOnScreen } from "../state/threads";
import { useDraftedThreads } from "./threadDrafts";
import { useConnectSession } from "./useConnectSession";
import { useWaiting } from "./useWaiting";
import { Keyboard } from "react-native";
import { useReading, type useThreadSpaces } from "./useReading";
import type { useOpenFromPage } from "./useOpenFromPage";
import * as Option from "effect/Option";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AsyncResult, Atom } from "effect/reactivity";
import type { ComponentProps } from "react";
import { useAtomValueWhileVisible } from "../features/home/home-route-visibility";
import type { TimelineRow } from "./shell";
import { inBackground, plainLine, type ThreadPeek } from "./spaceActivity";
import { threadPeekAtom } from "./threadPeek";
import { computerName, ThreadRow, useRowTime, type ThreadRowContext } from "./ThreadRow";

export function useSpaceThreads(
  visible: boolean,
  focused: boolean,
  open: ReturnType<typeof useOpenFromPage>,
  { spaces, archivedSpaces, spaceOf }: ReturnType<typeof useThreadSpaces>,
) {
  useThreadListOnScreen(focused);
  const now = useNowMinuteMs(visible);
  const { hosts, state, shownState } = useReading();
  const session = useConnectSession();
  const rowTime = useRowTime(now);
  const context: ThreadRowContext = {
    hosts,
    live: (id) => state(id) === "live",
    shownState,
    connected:
      session.phase === "connected" || hosts.some((host) => state(host.environmentId) === "live"),
    spaces,
    archivedSpaces,
    spaceOf,
    actions: useThreadListActions(),
    drafted: useDraftedThreads(),
    selectedKey: null,
    now,
    selection: IDLE_THREAD_SELECTION,
  };
  const waitingFor = useWaiting(visible);
  const openThread = (thread: EnvironmentThreadShell) => {
    Keyboard.dismiss();
    const { environmentId, id: threadId } = thread;
    open({ name: "Thread", params: { environmentId, threadId } });
  };
  return { context, waitingFor, rowTime, openThread };
}

interface SpaceThreadProps {
  readonly row: TimelineRow;
  readonly time: string;
  readonly context: ThreadRowContext;
  /** Whether the page is on screen. A page under another one reads no threads. */
  readonly visible: boolean;
  /** The Space's name, on a page that shows several. */
  readonly space?: string | undefined;
  readonly onOpen: (thread: EnvironmentThreadShell) => void;
}

const UNREAD = Atom.make(AsyncResult.initial<ThreadPeek>());

export function useThreadPeek({
  row,
  context,
  visible,
}: Pick<SpaceThreadProps, "row" | "visible"> & {
  readonly context: Pick<ThreadRowContext, "live">;
}) {
  const { environmentId, id: threadId } = row.thread;
  const readable = !row.masked && row.value !== "pending" && context.live(environmentId);
  const result = useAtomValueWhileVisible(
    readable ? threadPeekAtom({ environmentId, input: { threadId } }) : UNREAD,
    visible,
  );
  return {
    peek: readable ? Option.getOrNull(AsyncResult.value(result)) : null,
    loading: readable && AsyncResult.isInitial(result),
  };
}

/** A thread at work or finished, with a line about what it is doing or how it ended. */
export function SpaceThread(props: SpaceThreadProps & { readonly onSettle?: () => void }) {
  const { row, time, context, space, onOpen, onSettle } = props;
  const { thread, masked } = row;
  const line = useThreadPeek(props).peek?.line;
  const background = inBackground(thread)
    ? thread.pendingBackgroundTasks.find((task) => task.kind !== "command" && task.description)
        ?.description
    : undefined;
  const failure =
    row.value === "failed" || row.value === "limited" ? thread.runtime?.lastError : undefined;
  return (
    <ThreadRow
      {...context}
      row={row}
      time={time}
      first
      last
      detail={[space, (!masked && (background || line || failure)) || computerName(row, context)]
        .filter(Boolean)
        .join(" · ")}
      onSettle={onSettle}
      onPress={onOpen}
    />
  );
}

/** The same in the list of all threads, where the computer stands beside the line. */
export function ListedThread(
  props: ComponentProps<typeof ThreadRow> & { readonly visible: boolean },
) {
  const { visible, ...rowProps } = props;
  const { peek } = useThreadPeek({ row: props.row, context: props, visible });
  const question = peek?.requests.find((request) => request.kind === "question");
  const line =
    (props.row.questions && plainLine(question?.question.questions[0]?.question ?? "")) ||
    peek?.line;
  return <ThreadRow {...rowProps} said={line || undefined} />;
}
