import { AuthOrchestrationReadScope, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";
import { appAtomRegistry } from "../state/atom-registry";
import { orchestrationEnvironment } from "../state/orchestration";
import { readEnvironmentScope } from "../state/session";
import { olderSettledThreads } from "../state/threads";
import { emptyPage, matchingMessages, messageFiles, type SearchPage } from "./fileSearch";

export interface SearchComputer {
  id: string;
  label: string;
  live: boolean;
  answers: boolean;
  threads: readonly string[];
  /** Whether threads that the phone has not loaded belong to the search too. */
  unloaded: boolean;
  /** Whether the archived threads of this computer could not be read. */
  archiveMissing: boolean;
}

export async function searchComputer(
  computer: SearchComputer,
  spaceId: string,
  query: string,
  confirm: (ids: string[]) => Promise<SearchPage>,
  signal: AbortSignal,
  allows: (environmentId: EnvironmentId, threadId: ThreadId) => boolean,
) {
  const environmentId = EnvironmentId.make(computer.id);
  const gap = { spaceId, source: "messages" as const, computer: computer.label };
  const missed = { ...emptyPage, incomplete: true, gaps: [gap] };
  const readable = () =>
    !signal.aborted && readEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  if (!computer.live || !readable() || query.length < 2) return missed;
  const olderThan = computer.unloaded
    ? (appAtomRegistry.get(olderSettledThreads.olderSettledAtom(environmentId))?.before ?? null)
    : null;
  const answers = computer.answers ? { includeQuestionAnswers: true } : {};
  try {
    const { threadIds, rows, cut } = await matchingMessages({
      threadIds: computer.threads.map((id) => ThreadId.make(id)),
      olderThan,
      allows: (threadId) => allows(environmentId, threadId),
      search: (input) =>
        Effect.runPromise(
          AtomRegistry.getResult(
            appAtomRegistry,
            orchestrationEnvironment.threadSearch({
              environmentId,
              input: { query, ...input, ...answers },
            }),
            { suspendOnWaiting: true },
          ),
          { signal },
        ),
    });
    return await messageFiles({
      environmentId,
      query,
      threadIds,
      rows,
      cut: cut || computer.archiveMissing,
      signal,
      confirm,
      readable,
      gap,
      read: (threadId, messageId) =>
        Effect.runPromise(
          AtomRegistry.getResult(
            appAtomRegistry,
            orchestrationEnvironment.messageContext({
              environmentId,
              input: { threadId, messageId, before: 0, after: 0, ...answers },
            }),
            { suspendOnWaiting: true },
          ),
          { signal },
        ).catch(() => null),
    });
  } catch {
    return missed;
  }
}
