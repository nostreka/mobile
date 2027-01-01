import { labeledSpaceName } from "../i18n/spaceName";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, MessageId, readFileRef, ThreadId, type FileRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useOpenFromPage } from "./useOpenFromPage";
import { useSelectWorkspaceDetail } from "../features/layout/workspace/useSelectWorkspaceDetail";
import { requestThreadMessageJump } from "../features/threads/threadMessageJump";
import { scopedThreadKey } from "../lib/scopedEntities";
import { uuidv4 } from "../lib/uuid";
import { useDebouncedValue } from "../state/queries";
import { useLandscapeColors } from "./Landscape";
import { Action } from "./TetControls";
import { TetFile } from "./TetAttachment";
import { TetPage, useTetRead } from "./TetPage";
import {
  nostrekaTetClient as tet,
  owningSpaceId,
  type TetThreadRef,
  type TetContactPage,
} from "./tetClient";
import { openSaved } from "./savedFile";
import { passageSpace } from "./shell";
import { useThreadSpaces } from "./useReading";

export type PassageRef = TetThreadRef & {
  source: string;
  messageId?: string;
  readonly fileRef?: FileRef;
};
type Hit = { ref: PassageRef; fileRef?: unknown; title?: string; text: string; createdAt?: string };
type Results = { hits: Hit[]; partial?: boolean; gaps?: string[] };
type History = {
  cursor?: { ref: PassageRef; before?: string } | null;
  messages: readonly { id: string; author: string; createdAt: string; text: string }[];
};
const sameThread = (a: TetThreadRef, b: TetThreadRef) =>
  a.environmentId === b.environmentId && a.threadId === b.threadId;

export function useOpenPassage(push = false) {
  const navigation = useNavigation();
  const replace = useSelectWorkspaceDetail();
  const open = useOpenFromPage();
  const select = push ? open : replace;
  /** `spaceId` is the passage's own Space, because Personal may not see it. */
  return (ref: PassageRef, contact = false, spaceId?: string) => {
    const { messageId, environmentId, threadId } = ref;
    if (ref.source !== "seszat") {
      navigation.navigate("TetHistory", { ref, spaceId });
      return;
    }
    if (contact || tet.getSnapshot().contactThreads.some((row) => sameThread(row, ref))) {
      select({ name: "Tet", params: messageId ? { messageId, request: uuidv4() } : undefined });
      return;
    }
    // A match in the title names no message.
    if (messageId) {
      requestThreadMessageJump(
        scopedThreadKey(EnvironmentId.make(environmentId), ThreadId.make(threadId)),
        MessageId.make(messageId),
      );
    }
    select({ name: "Thread", params: { environmentId, threadId } });
  };
}

export function TetHistoryScreen({
  route,
}: StaticScreenProps<{
  ref: PassageRef;
  spaceId?: string | undefined;
  before?: string | undefined;
}>) {
  const navigation = useNavigation();
  const { ref, spaceId = "personal", before } = route.params;
  const gt = useGT();
  const colors = useLandscapeColors();
  const read = useCallback(
    async (signal: AbortSignal) => {
      if (ref.source === "library") return openSaved(spaceId, ref.threadId, ref.messageId, signal);
      const page = await tet.call<History>("history", spaceId, { ref, before }, signal);
      if (!ref.messageId) return page;
      const { messages } = page;
      const index = messages.findIndex((m) => m.id === ref.messageId);
      if (index < 0) throw new Error("Missing message");
      return { messages: messages.slice(index, index + 6) };
    },
    [ref, spaceId, before],
  );
  const { data, status } = useTetRead(read);
  return (
    <TetPage title={gt`History`}>
      {status}
      {data &&
        ("messages" in data ? (
          <>
            {"cursor" in data && data.cursor?.before ? (
              <Action
                label={gt`Load older messages`}
                onPress={() =>
                  navigation.dispatch(StackActions.push("TetHistory", { ...data.cursor, spaceId }))
                }
              />
            ) : null}
            {data.messages.map((m, i) => (
              <View
                key={m.id}
                style={{
                  padding: 12,
                  borderRadius: 12,
                  gap: 6,
                  backgroundColor: ref.messageId && i === 0 ? colors.surface : colors.quiet,
                }}
              >
                <Text style={{ color: colors.muted }}>
                  {[m.author, new Date(m.createdAt).toLocaleString()].join(" · ")}
                </Text>
                <Text selectable style={{ color: colors.text, fontSize: 16 }}>
                  {m.text}
                </Text>
              </View>
            ))}
          </>
        ) : (
          <TetFile file={data} disabled={false} load={async () => data} />
        ))}
    </TetPage>
  );
}

export type SearchScope = "threads" | "tet" | "history";
export function SearchTabs({
  scope,
  onChange,
}: {
  scope: SearchScope;
  onChange: (scope: SearchScope) => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const labels = { threads: gt`Threads`, tet: "Tet", history: gt`History` };
  return (
    <View style={{ flexDirection: "row", marginHorizontal: 15 }}>
      {(["threads", "tet", "history"] as const).map((key) => (
        <Pressable
          key={key}
          accessibilityRole="tab"
          accessibilityState={{ selected: scope === key }}
          onPress={() => onChange(key)}
          style={{
            flex: 1,
            minHeight: 44,
            alignItems: "center",
            justifyContent: "center",
            borderBottomColor: colors.accent,
            borderBottomWidth: key === scope ? 2 : 0,
          }}
        >
          <Text style={{ fontWeight: "600", color: key === scope ? colors.accent : colors.muted }}>
            {labels[key]}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

// contactSearch omits timestamps. A single contact page can date multiple matches.
async function dateHits(hits: Hit[], signal: AbortSignal, update: (hits: Hit[]) => void) {
  let dated = hits;
  const cached = tet.getSnapshot().contact.page;
  for (const { ref } of hits) {
    if (signal.aborted) return;
    if (!ref.messageId || dated.some((hit) => hit.ref === ref && hit.createdAt)) continue;
    const live = ref.source === "seszat";
    const page = live
      ? cached?.messages.some((m) => m.id === ref.messageId)
        ? cached
        : await tet.call<TetContactPage>("contact", "personal", { through: ref.messageId }, signal)
      : await tet.call<History>("history", "personal", { ref }, signal);
    if (signal.aborted) return;
    const dates = new Map(page.messages.map((m) => [m.id, m.createdAt]));
    dated = dated.map((hit) =>
      hit.ref.source === ref.source && sameThread(hit.ref, ref)
        ? { ...hit, createdAt: dates.get(hit.ref.messageId ?? "") ?? hit.createdAt }
        : hit,
    );
    update(dated);
  }
}

export function HistorySearch({
  scope,
  query,
  spaceIds,
  onSearchAll,
}: {
  scope: "tet" | "history";
  query: string;
  /** Limits history to these Spaces; empty means all. Tet's conversation belongs to none. */
  spaceIds: readonly string[];
  onSearchAll: () => void;
}) {
  const gt = useGT();
  const colors = useLandscapeColors();
  const open = useOpenPassage();
  const { grant, catalog } = useSyncExternalStore(tet.subscribe, tet.getSnapshot);
  const { spaceOf, isPrivate } = useThreadSpaces();
  const [version, retry] = useState(0);
  const sent = useDebouncedValue(query, 300);
  const key = JSON.stringify([scope, query, version, grant]);
  const [responseState, setResponseState] = useState<{ key: string; value: Results | null }>();
  const result = responseState?.key === key ? responseState.value : undefined;
  const tetName = "Tet";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel remote searches and date lookups when the query changes
  useEffect(() => {
    const setResult = (value: Results | null) => setResponseState({ key, value });
    if (grant !== "online" || !sent || sent !== query) return;
    const controller = new AbortController();
    const { signal } = controller;
    void tet
      .call<Results>(
        scope === "tet" ? "contactSearch" : "search",
        "personal",
        // The person's own search covers every Space. Agents still search by the switches.
        { query: sent, ...(scope === "history" ? { everywhere: true } : {}) },
        signal,
      )
      .then(
        (response) => {
          if (signal.aborted) return;
          const hits = response.hits.map((hit) => {
            const fileRef = readFileRef(hit.fileRef);
            return fileRef && hit.ref.source === "library"
              ? { ...hit, ref: { ...hit.ref, fileRef } }
              : hit;
          });
          setResult({ ...response, hits });
          if (scope === "tet")
            void dateHits(hits, signal, (hits) => setResult({ ...response, hits })).catch(() => {
              if (!signal.aborted)
                setResponseState((old) =>
                  old?.value ? { key, value: { ...old.value, partial: true } } : old,
                );
            });
        },
        () => {
          if (!signal.aborted) setResult(null);
        },
      );
    return () => controller.abort();
  }, [scope, grant, sent, query, key]);
  const spaceOfHit = (ref: PassageRef) =>
    scope === "tet"
      ? catalog?.spaces.find((space) => space.id === "personal")
      : passageSpace(catalog, ref, spaceOf);
  const filtered = scope === "history" && spaceIds.length > 0;
  const hits = (result?.hits ?? []).filter(({ ref }) => {
    if (!filtered) return true;
    const space = spaceOfHit(ref);
    return space !== undefined && spaceIds.includes(owningSpaceId(space));
  });
  const message =
    grant !== "online"
      ? grant === "none"
        ? gt`Access denied`
        : gt`Offline`
      : !query
        ? gt`Find a passage or file`
        : result === undefined
          ? gt`Searching…`
          : result === null
            ? gt`Could not load data.`
            : !hits.length
              ? gt`No results`
              : null;
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={{ padding: 16, paddingBottom: 110, gap: 10 }}
    >
      {message && <Text style={{ color: colors.muted }}>{message}</Text>}
      {result === null && <Action label={gt`Try again`} onPress={() => retry(version + 1)} />}
      {grant === "online" && result && filtered && !hits.length ? (
        <Action label={gt`Search all Spaces`} onPress={onSearchAll} />
      ) : null}
      {grant === "online" && result && (
        <>
          {result.partial && (
            <Text style={{ color: colors.question }}>{gt`Some results may be missing.`}</Text>
          )}
          {result.gaps?.map((gap) => (
            <Text key={gap} style={{ color: colors.question }}>
              {gap}
            </Text>
          ))}
          {hits.map(({ ref, title, text, createdAt }) => {
            const space = spaceOfHit(ref);
            const masked = !space || isPrivate(ref.environmentId, ref.threadId);
            return (
              <Pressable
                key={JSON.stringify(ref)}
                accessibilityRole="button"
                onPress={() => open(ref, scope === "tet", space?.id)}
                style={{
                  minHeight: 44,
                  paddingVertical: 10,
                  gap: 5,
                  borderBottomWidth: 1,
                  borderColor: colors.line,
                }}
              >
                <Text style={{ color: colors.muted, fontSize: 13 }}>
                  {[
                    masked ? null : labeledSpaceName(space, gt),
                    createdAt ? new Date(createdAt).toLocaleDateString() : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Text>
                <Text style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>
                  {masked ? gt`Private thread` : title || tetName}
                </Text>
                {!masked && (
                  <Text numberOfLines={4} style={{ color: colors.text }}>
                    {text}
                  </Text>
                )}
              </Pressable>
            );
          })}
        </>
      )}
    </ScrollView>
  );
}
