import { useAtomValue } from "@effect/atom-react";
import { AuthOrchestrationReadScope, EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useEffect, useState, useSyncExternalStore } from "react";
import { scopedThreadKey } from "../lib/scopedEntities";
import { useServerConfigs } from "../state/entities";
import { useEnvironmentsWithScope } from "../state/session";
import { searchThreadShellsAtom } from "../state/threads";
import {
  confirmedHits,
  emptyPage,
  joinPages,
  scopeParams,
  unseenSpaces,
  type FileScope,
  type SearchPage,
} from "./fileSearch";
import { searchComputer, type SearchComputer } from "./searchComputer";
import { nostrekaTetClient as tet } from "./tetClient";
import { tetFiles } from "./tetFiles";
import { threadFilesAtom } from "./threadFiles";
import { useHiddenTetThreads, useReading, useThreadSpaces } from "./useReading";

function useSources(root: string, scope: FileScope, query: string) {
  const { contact, catalog } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const { hosts, state } = useReading();
  const allowed = useEnvironmentsWithScope(hosts, AuthOrchestrationReadScope);
  const configs = useServerConfigs();
  const { spaceOf, catalog: spaces } = useThreadSpaces();
  const unseen = unseenSpaces(root, scope, spaces);
  const threads = useAtomValue(searchThreadShellsAtom);
  const hidden = useHiddenTetThreads();
  const thread = scope.kind === "thread" ? scope.thread : undefined;
  const fromTet =
    thread &&
    catalog?.contact?.threadId === thread.threadId &&
    catalog.contact.environmentId === thread.environmentId;
  const loaded = useAtomValue(
    threadFilesAtom(
      thread
        ? scopedThreadKey(EnvironmentId.make(thread.environmentId), ThreadId.make(thread.threadId))
        : "",
    ),
  );
  const computers: SearchComputer[] = [];
  if (query && scope.kind !== "folder" && !fromTet) {
    for (const { environmentId: id, environmentLabel: label } of hosts) {
      if (thread && thread.environmentId !== id) continue;
      const caps = configs.get(id)?.environment.capabilities;
      const live = state(id) === "live" && allowed.has(id) && !!caps?.scopedThreadSearch;
      const ids = thread
        ? [thread.threadId]
        : threads.flatMap((row) => {
            if (
              row.environmentId !== id ||
              !hidden ||
              hidden.some((r) => r.environmentId === id && r.threadId === row.id)
            )
              return [];
            const space = spaceOf(id, row.id);
            if (
              !space ||
              (scope.kind === "everywhere" &&
                (space.archived || unseen.includes(space.parentId ?? space.id))) ||
              (scope.kind === "project"
                ? space.id !== scope.id
                : scope.kind !== "everywhere" && (space.parentId ?? space.id) !== root)
            )
              return [];
            return [row.id];
          });
      computers.push({
        id,
        label,
        live,
        answers: !!caps?.questionAnswerSearch,
        threads: ids.sort(),
      });
    }
  }
  const readable =
    thread &&
    (fromTet ||
      (allowed.has(EnvironmentId.make(thread.environmentId)) &&
        state(thread.environmentId) === "live"));
  const files = !readable ? [] : fromTet ? tetFiles(contact).files : loaded.files;
  const ids = [
    ...new Set(
      files.flatMap(({ fileRef }) =>
        fileRef?.delivery === "confirmed" ? [fileRef.revisionId] : [],
      ),
    ),
  ];
  const partial =
    !!thread && (!readable || (fromTet ? contact.page?.hasOlder !== false : loaded.partial));
  return { computers, ids, partial, earlier: !!readable && partial, fromTet, unseen };
}

type SearchState = { key: string; offset: number; page: SearchPage; busy: boolean };
async function loadPage(
  key: string,
  offset: number,
  page: SearchPage,
  signal: AbortSignal,
  set: (value: SearchState) => void,
) {
  const { root, scope, query, sources } = JSON.parse(key) as {
    root: string;
    scope: FileScope;
    query: string;
    sources: ReturnType<typeof useSources>;
  };
  const params = scopeParams(root, scope);
  const read = (args: Record<string, unknown>) =>
    tet.call<SearchPage>("fileSearch", root, { ...params, ...args }, signal);
  const confirm = (revisionIds: string[]) => read({ revisionIds, limit: 100 });

  const conversation = scope.kind === "thread";
  const names =
    conversation && offset
      ? Promise.resolve(emptyPage)
      : conversation
        ? confirmedHits(
            sources.ids,
            (revisionIds) => read({ revisionIds, query, limit: 100 }),
            signal,
          )
        : read({ query, offset });
  let retained = page;
  try {
    const result = await names;
    if (signal.aborted) return;
    const scoped =
      scope.kind === "folder"
        ? {
            ...result,
            items: result.items.filter((item) => item.spaceId === scope.id),
            gaps: result.gaps.filter((gap) => gap.spaceId === scope.id),
          }
        : result;
    const first = offset === 0 ? scoped : joinPages(page, scoped);
    const extra = (offset === 0 && sources.computers.length > 0) || (sources.fromTet && !!query);
    const own = sources.partial
      ? {
          ...first,
          incomplete: true,
          gaps: [
            ...first.gaps,
            { spaceId: root, source: "messages" as const, earlier: sources.earlier },
          ],
        }
      : first;
    retained = own;
    set({ key, offset, page: own, busy: !!extra });
    if (!extra) return;
    const more = await Promise.all(
      sources.computers.map((computer) => searchComputer(computer, root, query, confirm, signal)),
    );
    if (sources.fromTet && scope.kind === "thread") {
      const inThread = await read({ query, limit: 100, offset });
      more.push({
        ...inThread,
        items: inThread.items.filter(
          ({ match: { ref } }) =>
            ref?.source === "seszat" &&
            ref.threadId === scope.thread.threadId &&
            ref.environmentId === scope.thread.environmentId,
        ),
      });
    }
    if (signal.aborted) return;
    set({
      key,
      offset,
      page: {
        ...more.reduce(joinPages, own),
        nextOffset: sources.fromTet ? (more.at(-1)?.nextOffset ?? null) : own.nextOffset,
      },
      busy: false,
    });
  } catch {
    if (signal.aborted) return;
    set({ key, offset, page: { ...retained, incomplete: true, nextOffset: null }, busy: false });
  }
}

export function useFileSearch(root: string, scope: FileScope, query: string, active: boolean) {
  const { catalog, grant } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const sources = useSources(root, scope, active ? query : "");
  const [attempt, retry] = useState(0);
  const key = JSON.stringify({
    root,
    scope,
    query,
    sources,
    attempt,
    grant,
    home: catalog?.homeEnvironmentId,
  });
  const [state, set] = useState<SearchState>();
  const current = state?.key === key ? state : undefined;
  const offset = current?.offset ?? 0;
  const page = current?.page ?? emptyPage;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Each request belongs to a query, scope and set of live grants.
  useEffect(() => {
    if (!active || grant !== "online") return;
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(
      () => void loadPage(key, offset, page, signal, set),
      offset || !query ? 0 : 250,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A new page is the answer to this request. Only its offset starts the next request.
  }, [active, grant, key, offset]);
  const busy = grant === "online" && (!current || current.busy);
  const retryable = grant !== "online" || page.incomplete;
  return {
    page,
    busy,
    unseen: sources.unseen,
    incomplete: retryable || sources.unseen.length > 0,
    retry: retryable ? () => retry((n) => n + 1) : undefined,
    more:
      page.nextOffset === null || busy
        ? undefined
        : () => set({ key, offset: page.nextOffset!, page, busy: true }),
  };
}
