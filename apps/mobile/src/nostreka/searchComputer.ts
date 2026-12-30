import { AuthOrchestrationReadScope, EnvironmentId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { AtomRegistry } from "effect/reactivity";
import { appAtomRegistry } from "../state/atom-registry";
import { orchestrationEnvironment } from "../state/orchestration";
import { readEnvironmentScope } from "../state/session";
import { messageFiles, emptyPage, type SearchPage } from "./fileSearch";

export interface SearchComputer {
  id: string;
  label: string;
  live: boolean;
  answers: boolean;
  threads: readonly string[];
}

export async function searchComputer(
  computer: SearchComputer,
  spaceId: string,
  query: string,
  confirm: (ids: string[]) => Promise<SearchPage>,
  signal: AbortSignal,
) {
  const environmentId = EnvironmentId.make(computer.id);
  const gap = { spaceId, source: "messages" as const, computer: computer.label };
  const missed = { ...emptyPage, incomplete: true, gaps: [gap] };
  const readable = () =>
    !signal.aborted && readEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  if (!computer.live || !readable() || query.length < 2) return missed;
  if (!computer.threads.length) return emptyPage;
  const answers = computer.answers ? { includeQuestionAnswers: true } : {};
  const threadIds = computer.threads.map((id) => ThreadId.make(id));
  try {
    const found = await Effect.runPromise(
      AtomRegistry.getResult(
        appAtomRegistry,
        orchestrationEnvironment.threadSearch({
          environmentId,
          input: { query, threadIds, limit: 50, ...answers },
        }),
        { suspendOnWaiting: true },
      ),
      { signal },
    );
    return await messageFiles({
      environmentId,
      query,
      threadIds,
      rows: found.matches,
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
